// Storage: raids, sign-ups, per-server settings and where each server's panel lives.
// PgStore runs on Neon (Postgres); MemStore is the same thing in memory, for tests.
import { neon } from "@neondatabase/serverless";
import { cleanQuotas, isIn, isRepeat, normalize, type Raid, type RaidState, type Role, type Settings, type Signup, type Status, type Char } from "./core";

export type RaidPatch = Partial<Pick<Raid, "title" | "startTs" | "size" | "note" | "chatId" | "messageId" | "voiceId" |
  "state" | "keepHours" | "schedV" | "repeat" | "skipNext" | "quotas" | "eventId">>;
export type NewRaid = Pick<Raid, "guildId" | "title" | "startTs" | "size" | "note" | "creatorId" | "keepHours">
  & Partial<Pick<Raid, "repeat" | "quotas" | "creatorName">>;
export type Panel = { channelId: string; messageId: string };

export interface Store {
  settings(guildId: string): Promise<Settings>;
  saveSettings(guildId: string, s: Settings): Promise<void>;
  create(r: NewRaid): Promise<number>;
  get(id: number): Promise<Raid | null>;
  update(id: number, patch: RaidPatch): Promise<void>;
  remove(id: number): Promise<void>;
  /** Move a raid from one state to another only if it's still in `from` - true if this call made the change. */
  transition(id: number, from: RaidState, to: RaidState): Promise<boolean>;
  active(guildId?: string): Promise<Raid[]>;
  recent(guildId: string, limit: number): Promise<Raid[]>;
  signup(raidId: number, userId: string): Promise<Signup | null>;
  /** Never changes `bench`: only setBench does. */
  setSignup(raidId: number, s: Omit<Signup, "ts">, nowS: number): Promise<void>;
  /** An officer puts someone on the bench, or back in line. */
  setBench(raidId: number, userId: string, bench: boolean): Promise<void>;
  /** An officer takes someone off the raid altogether. */
  removeSignup(raidId: number, userId: string): Promise<void>;
  panel(guildId: string): Promise<Panel | null>;
  /** An officer's own time zone, remembered from their browser when they use the website. */
  userTz(userId: string): Promise<string | null>;
  setUserTz(userId: string, tz: string): Promise<void>;
  /** Saved characters, main first. */
  chars(guildId: string, userId: string): Promise<Char[]>;
  /** Add or update (same name = same character). The first one saved becomes the main. */
  saveChar(guildId: string, userId: string, name: string, spec: string): Promise<void>;
  deleteChar(guildId: string, userId: string, name: string): Promise<void>;
  setMain(guildId: string, userId: string, name: string): Promise<void>;
  setPanel(guildId: string, p: Panel): Promise<void>;
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings(guild_id TEXT PRIMARY KEY, data JSONB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS raids(id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, title TEXT NOT NULL,
     start_ts BIGINT NOT NULL, size INT, note TEXT NOT NULL DEFAULT '', chat_id TEXT, message_id TEXT, voice_id TEXT,
     creator_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', keep_hours REAL NOT NULL,
     sched_v INT NOT NULL DEFAULT 0, created TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS raids_guild ON raids(guild_id, state)`,
  `CREATE TABLE IF NOT EXISTS signups(raid_id INT NOT NULL REFERENCES raids(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
     name TEXT NOT NULL DEFAULT '', role TEXT, cls TEXT, status TEXT NOT NULL, ts DOUBLE PRECISION NOT NULL,
     PRIMARY KEY(raid_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS panels(guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, message_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS user_tz(user_id TEXT PRIMARY KEY, tz TEXT NOT NULL)`,
  `ALTER TABLE raids ADD COLUMN IF NOT EXISTS repeat TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE raids ADD COLUMN IF NOT EXISTS skip_next BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE raids ADD COLUMN IF NOT EXISTS quotas JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE raids ADD COLUMN IF NOT EXISTS event_id TEXT`,
  `ALTER TABLE signups ADD COLUMN IF NOT EXISTS char TEXT`,
  `ALTER TABLE raids ADD COLUMN IF NOT EXISTS creator_name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE signups ADD COLUMN IF NOT EXISTS bench BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS chars(guild_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, spec TEXT NOT NULL,
     main BOOLEAN NOT NULL DEFAULT false, created TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(guild_id, user_id, name))`,
];

const COLS: Record<keyof RaidPatch, string> = {
  title: "title", startTs: "start_ts", size: "size", note: "note", chatId: "chat_id", messageId: "message_id",
  voiceId: "voice_id", state: "state", keepHours: "keep_hours", schedV: "sched_v", repeat: "repeat", skipNext: "skip_next", quotas: "quotas", eventId: "event_id",
};

type Row = Record<string, unknown>;
const toRaid = (r: Row, signups: Signup[]): Raid => ({
  id: Number(r.id), guildId: String(r.guild_id), title: String(r.title), startTs: Number(r.start_ts),
  size: r.size == null ? null : Number(r.size), note: String(r.note ?? ""), chatId: (r.chat_id as string) ?? null,
  messageId: (r.message_id as string) ?? null, voiceId: (r.voice_id as string) ?? null, creatorId: String(r.creator_id), creatorName: String(r.creator_name ?? ""),
  state: r.state as RaidState, keepHours: Number(r.keep_hours), schedV: Number(r.sched_v), signups,
  repeat: isRepeat(r.repeat) ? r.repeat : "none", skipNext: r.skip_next === true,
  quotas: cleanQuotas(r.quotas), eventId: (r.event_id as string) ?? null,
});
const toSignup = (r: Row): Signup => ({
  userId: String(r.user_id), name: String(r.name ?? ""), role: (r.role as Role) ?? null, cls: (r.cls as string) ?? null,
  status: r.status as Status, ts: Number(r.ts), char: (r.char as string) ?? null, bench: r.bench === true,
});

export class PgStore implements Store {
  private sql;
  private ready: Promise<void> | null = null;
  constructor(url: string) { this.sql = neon(url); }

  private async q(text: string, params: unknown[] = []): Promise<Row[]> {
    this.ready ??= (async () => { for (const s of SCHEMA) await this.sql.query(s); })();
    await this.ready;
    return (await this.sql.query(text, params)) as Row[];
  }

  async settings(guildId: string) {
    const rows = await this.q("SELECT data FROM settings WHERE guild_id=$1", [guildId]);
    return normalize(rows[0]?.data as Partial<Settings> | undefined);
  }
  async saveSettings(guildId: string, s: Settings) {
    await this.q(`INSERT INTO settings VALUES($1,$2) ON CONFLICT(guild_id) DO UPDATE SET data=excluded.data`,
                 [guildId, JSON.stringify(normalize(s))]);
  }
  async create(r: NewRaid) {
    const rows = await this.q(`INSERT INTO raids(guild_id,title,start_ts,size,note,creator_id,keep_hours,repeat,quotas,creator_name)
                               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
                              [r.guildId, r.title, r.startTs, r.size, r.note, r.creatorId, r.keepHours, r.repeat ?? "none",
                               JSON.stringify(r.quotas ?? {}), r.creatorName ?? ""]);
    return Number(rows[0].id);
  }
  private async withSignups(rows: Row[]) {
    if (!rows.length) return [];
    const ids = rows.map((r) => Number(r.id));
    const su = await this.q("SELECT * FROM signups WHERE raid_id = ANY($1::int[]) ORDER BY ts", [ids]);
    return rows.map((r) => toRaid(r, su.filter((s) => Number(s.raid_id) === Number(r.id)).map(toSignup)));
  }
  async get(id: number) {
    return (await this.withSignups(await this.q("SELECT * FROM raids WHERE id=$1", [id])))[0] ?? null;
  }
  async update(id: number, patch: RaidPatch) {
    const keys = Object.keys(patch) as (keyof RaidPatch)[];
    if (!keys.length) return;
    const set = keys.map((k, i) => `${COLS[k]}=$${i + 2}`).join(", ");   // column names come from COLS only
    await this.q(`UPDATE raids SET ${set} WHERE id=$1`,
                 [id, ...keys.map((k) => (k === "quotas" ? JSON.stringify(patch[k]) : patch[k]))]);
  }
  async remove(id: number) { await this.q("DELETE FROM raids WHERE id=$1", [id]); }
  async transition(id: number, from: RaidState, to: RaidState) {
    return (await this.q("UPDATE raids SET state=$3 WHERE id=$1 AND state=$2 RETURNING id", [id, from, to])).length > 0;
  }
  async active(guildId?: string) {
    return this.withSignups(guildId
      ? await this.q("SELECT * FROM raids WHERE state<>'done' AND guild_id=$1 ORDER BY start_ts", [guildId])
      : await this.q("SELECT * FROM raids WHERE state<>'done' ORDER BY start_ts"));
  }
  async recent(guildId: string, limit: number) {
    return this.withSignups(await this.q(
      "SELECT * FROM raids WHERE state='done' AND guild_id=$1 ORDER BY start_ts DESC LIMIT $2", [guildId, limit]));
  }
  async signup(raidId: number, userId: string) {
    const rows = await this.q("SELECT * FROM signups WHERE raid_id=$1 AND user_id=$2", [raidId, userId]);
    return rows[0] ? toSignup(rows[0]) : null;
  }
  // changing spec, role or late keeps your place in line; coming back from tentative/absent goes to the back
  async setSignup(raidId: number, s: Omit<Signup, "ts">, nowS: number) {
    await this.q(`INSERT INTO signups(raid_id,user_id,name,role,cls,status,ts,char) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(raid_id, user_id) DO UPDATE SET name=excluded.name, role=excluded.role, cls=excluded.cls, char=excluded.char,
      status=excluded.status, ts=CASE WHEN signups.status=excluded.status
        OR (signups.status IN ('in','late') AND excluded.status IN ('in','late')) THEN signups.ts ELSE excluded.ts END`,
      [raidId, s.userId, s.name, s.role, s.cls, s.status, nowS, s.char ?? null]);
  }
  async setBench(raidId: number, userId: string, bench: boolean) {
    await this.q("UPDATE signups SET bench=$3 WHERE raid_id=$1 AND user_id=$2", [raidId, userId, bench]);
  }
  async removeSignup(raidId: number, userId: string) {
    await this.q("DELETE FROM signups WHERE raid_id=$1 AND user_id=$2", [raidId, userId]);
  }
  async panel(guildId: string) {
    const rows = await this.q("SELECT channel_id, message_id FROM panels WHERE guild_id=$1", [guildId]);
    return rows[0] ? { channelId: String(rows[0].channel_id), messageId: String(rows[0].message_id) } : null;
  }
  async userTz(userId: string) {
    const rows = await this.q("SELECT tz FROM user_tz WHERE user_id=$1", [userId]);
    return rows[0] ? String(rows[0].tz) : null;
  }
  async setUserTz(userId: string, tz: string) {
    await this.q("INSERT INTO user_tz VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET tz=excluded.tz", [userId, tz]);
  }
  async chars(guildId: string, userId: string) {
    return (await this.q("SELECT name, spec, main FROM chars WHERE guild_id=$1 AND user_id=$2 ORDER BY main DESC, created",
                         [guildId, userId])).map((r) => ({ name: String(r.name), spec: String(r.spec), main: r.main === true }));
  }
  async saveChar(guildId: string, userId: string, name: string, spec: string) {
    await this.q(`INSERT INTO chars(guild_id,user_id,name,spec,main) VALUES($1,$2,$3,$4,
                    NOT EXISTS(SELECT 1 FROM chars WHERE guild_id=$1 AND user_id=$2 AND main))
                  ON CONFLICT(guild_id,user_id,name) DO UPDATE SET spec=excluded.spec`, [guildId, userId, name, spec]);
  }
  async deleteChar(guildId: string, userId: string, name: string) {
    await this.q("DELETE FROM chars WHERE guild_id=$1 AND user_id=$2 AND name=$3", [guildId, userId, name]);
    // removed the main: the oldest left takes over
    await this.q(`UPDATE chars SET main=true WHERE guild_id=$1 AND user_id=$2 AND NOT EXISTS
                  (SELECT 1 FROM chars WHERE guild_id=$1 AND user_id=$2 AND main)
                  AND created=(SELECT min(created) FROM chars WHERE guild_id=$1 AND user_id=$2)`, [guildId, userId]);
  }
  async setMain(guildId: string, userId: string, name: string) {
    await this.q("UPDATE chars SET main=(name=$3) WHERE guild_id=$1 AND user_id=$2", [guildId, userId, name]);
  }
  async setPanel(guildId: string, p: Panel) {
    await this.q(`INSERT INTO panels VALUES($1,$2,$3) ON CONFLICT(guild_id) DO UPDATE
                  SET channel_id=excluded.channel_id, message_id=excluded.message_id`, [guildId, p.channelId, p.messageId]);
  }
}

export class MemStore implements Store {
  raids = new Map<number, Omit<Raid, "signups">>();
  signups = new Map<number, Map<string, Signup>>();
  settingsMap = new Map<string, Settings>();
  panels = new Map<string, Panel>();
  private next = 1;

  async settings(g: string) { return normalize(this.settingsMap.get(g)); }
  async saveSettings(g: string, s: Settings) { this.settingsMap.set(g, normalize(s)); }
  async create(r: NewRaid) {
    const id = this.next++;
    this.raids.set(id, { repeat: "none", quotas: {}, ...r, id, chatId: null, messageId: null, voiceId: null, state: "open",
                         schedV: 0, skipNext: false, eventId: null });
    return id;
  }
  async get(id: number) {
    const r = this.raids.get(id);
    return r ? { ...r, signups: [...(this.signups.get(id)?.values() ?? [])].sort((a, b) => a.ts - b.ts) } : null;
  }
  async update(id: number, patch: RaidPatch) { const r = this.raids.get(id); if (r) Object.assign(r, patch); }
  async remove(id: number) { this.raids.delete(id); this.signups.delete(id); }
  async transition(id: number, from: RaidState, to: RaidState) {
    const r = this.raids.get(id);
    if (!r || r.state !== from) return false;
    r.state = to;
    return true;
  }
  async active(g?: string) {
    const ids = [...this.raids.values()].filter((r) => r.state !== "done" && (!g || r.guildId === g))
      .sort((a, b) => a.startTs - b.startTs).map((r) => r.id);
    return Promise.all(ids.map((i) => this.get(i) as Promise<Raid>));
  }
  async recent(g: string, limit: number) {
    const ids = [...this.raids.values()].filter((r) => r.state === "done" && r.guildId === g)
      .sort((a, b) => b.startTs - a.startTs).slice(0, limit).map((r) => r.id);
    return Promise.all(ids.map((i) => this.get(i) as Promise<Raid>));
  }
  async signup(raidId: number, userId: string) { return this.signups.get(raidId)?.get(userId) ?? null; }
  async setSignup(raidId: number, s: Omit<Signup, "ts">, nowS: number) {
    const m = this.signups.get(raidId) ?? new Map<string, Signup>();
    this.signups.set(raidId, m);
    const prev = m.get(s.userId);
    const same = prev && (prev.status === s.status || (isIn(prev.status) && isIn(s.status)));
    m.set(s.userId, { ...s, ts: same ? prev.ts : nowS, bench: prev?.bench ?? false });
  }
  async setBench(raidId: number, userId: string, bench: boolean) {
    const su = this.signups.get(raidId)?.get(userId);
    if (su) su.bench = bench;
  }
  async removeSignup(raidId: number, userId: string) { this.signups.get(raidId)?.delete(userId); }
  async panel(g: string) { return this.panels.get(g) ?? null; }
  tzs = new Map<string, string>();
  async userTz(u: string) { return this.tzs.get(u) ?? null; }
  async setUserTz(u: string, tz: string) { this.tzs.set(u, tz); }
  charMap = new Map<string, Char[]>();
  async chars(g: string, u: string) {
    return [...(this.charMap.get(`${g}/${u}`) ?? [])].sort((a, b) => Number(b.main) - Number(a.main));
  }
  async saveChar(g: string, u: string, name: string, spec: string) {
    const l = this.charMap.get(`${g}/${u}`) ?? [];
    const c = l.find((x) => x.name === name);
    if (c) c.spec = spec; else l.push({ name, spec, main: !l.some((x) => x.main) });
    this.charMap.set(`${g}/${u}`, l);
  }
  async deleteChar(g: string, u: string, name: string) {
    const l = (this.charMap.get(`${g}/${u}`) ?? []).filter((x) => x.name !== name);
    if (l.length && !l.some((x) => x.main)) l[0].main = true;
    this.charMap.set(`${g}/${u}`, l);
  }
  async setMain(g: string, u: string, name: string) {
    for (const x of this.charMap.get(`${g}/${u}`) ?? []) x.main = x.name === name;
  }
  async setPanel(g: string, p: Panel) { this.panels.set(g, p); }
}
