// Raid logic with no Discord or database in it, so it can be tested: settings, the form's choices, the roster post.
import { DateTime } from "luxon";

export type Role = "tank" | "heal" | "melee" | "ranged";
export const ROLES: Record<Role, string> = { tank: "Tank", heal: "Healer", melee: "Melee", ranged: "Ranged" };
export const ROLE_ICON: Record<Role, string> = { tank: "🛡️", heal: "💚", melee: "🗡️", ranged: "🏹" };
/** Specs people sign up as. `key` names the bot's emoji (rb_<key>, uploaded by `npm run emojis` from `icon`). */
export type Spec = { key: string; label: string; role: Role; icon: string };
const spec = (role: Role, key: string, label: string, icon: string): Spec => ({ key, label, role, icon });
export const SPECS: Spec[] = [
  spec("tank", "prot_warrior", "Protection Warrior", "ability_warrior_defensivestance"),
  spec("tank", "bear_druid", "Feral (Bear) Druid", "ability_racial_bearform"),
  spec("tank", "prot_paladin", "Protection Paladin", "spell_holy_devotionaura"),
  spec("heal", "holy_priest", "Holy Priest", "spell_holy_guardianspirit"),
  spec("heal", "disc_priest", "Discipline Priest", "spell_holy_powerwordshield"),
  spec("heal", "resto_druid", "Restoration Druid", "spell_nature_healingtouch"),
  spec("heal", "holy_paladin", "Holy Paladin", "spell_holy_holybolt"),
  spec("heal", "resto_shaman", "Restoration Shaman", "spell_nature_magicimmunity"),
  spec("melee", "arms_warrior", "Arms Warrior", "ability_warrior_savageblow"),
  spec("melee", "fury_warrior", "Fury Warrior", "ability_warrior_innerrage"),
  spec("melee", "assa_rogue", "Assassination Rogue", "ability_rogue_eviscerate"),
  spec("melee", "combat_rogue", "Combat Rogue", "ability_backstab"),
  spec("melee", "sub_rogue", "Subtlety Rogue", "ability_stealth"),
  spec("ranged", "bm_hunter", "Beast Mastery Hunter", "ability_hunter_beasttaming"),
  spec("ranged", "mm_hunter", "Marksmanship Hunter", "ability_marksmanship"),
  spec("ranged", "surv_hunter", "Survival Hunter", "ability_hunter_swiftstrike"),
  spec("ranged", "arcane_mage", "Arcane Mage", "spell_holy_magicalsentry"),
  spec("ranged", "fire_mage", "Fire Mage", "spell_fire_firebolt02"),
  spec("ranged", "frost_mage", "Frost Mage", "spell_frost_frostbolt02"),
  spec("ranged", "aff_lock", "Affliction Warlock", "spell_shadow_deathcoil"),
  spec("ranged", "demo_lock", "Demonology Warlock", "spell_shadow_metamorphosis"),
  spec("ranged", "destro_lock", "Destruction Warlock", "spell_shadow_rainoffire"),
  spec("ranged", "shadow_priest", "Shadow Priest", "spell_shadow_shadowform"),
  spec("melee", "cat_druid", "Feral (Cat) Druid", "ability_druid_catform"),
  spec("ranged", "balance_druid", "Balance Druid", "spell_nature_starfall"),
  spec("melee", "ret_paladin", "Retribution Paladin", "spell_holy_auraoflight"),
  spec("ranged", "ele_shaman", "Elemental Shaman", "spell_nature_lightning"),
  spec("melee", "enh_shaman", "Enhancement Shaman", "spell_nature_lightningshield"),
];
export const specsFor = (role: Role) => SPECS.filter((s) => s.role === role);
export const specByLabel = (label: string | null) => SPECS.find((s) => s.label === label);
/** The bot's uploaded emojis, name -> id ("rb_shadow_priest" -> "123..."); empty if none uploaded. */
export type Icons = Record<string, string>;
export const emojiName = (s: Spec) => `rb_${s.key}`;
/** "<:rb_shadow_priest:123>" for a signed-up spec, "" if there's no icon (older sign-ups stored just a class). */
export function specIcon(label: string | null, icons: Icons) {
  const s = specByLabel(label);
  const id = s && icons[emojiName(s)];
  return id ? `<:${emojiName(s)}:${id}>` : "";
}
export const isRole = (r: unknown): r is Role => typeof r === "string" && r in ROLES;

// ---------------------------------------------------------------- settings (per Discord server, edited on the website)

export type Settings = {
  tz: string;              // the form's day/time choices are in this zone; Discord shows everyone their own
  leadMin: number;         // voice opens and sign-ups get pinged this long before the start
  keepChoices: number[];   // (old) choices for how long to keep a raid's channels
  keepHours: number;       // a new raid's channels are deleted this many hours after its start
  instances: string[];     // the form's Instance dropdown (max 25)
  defaultTime: string;     // the form's pre-picked start time, "HH:MM" 24h, server time
  daysAhead: number;       // how many days the form's Day dropdown offers (max 25)
  defaultSize: number | null;  // raid size; sign-ups past it go to the bench (null = no cap)
  officerRoles: string[];  // role ids that may create raids (and edit/end the ones they made)
  quotas: Quotas;          // a new raid's max per role
  managerRoles: string[];  // role ids that may edit/end anyone's raid and change settings (Admin / Manage Server always can)
  allowManageEvents: boolean;  // also anyone with the Manage Events permission
  confirm: boolean;        // after Create/Edit, show the officer a "✅ Created" message (off: the form just closes)
  categoryId: string;      // raid channels go in this category (picked on the website)
  category: string;        // ...or, if none is picked or it's gone, the category with this name (made if missing)
};

export const DEFAULTS: Settings = {
  tz: "America/Chicago",      // WoW Forever server time
  leadMin: 15,
  keepChoices: [1, 2, 3, 4, 5, 6, 8, 10, 12, 24],
  keepHours: 8,
  instances: [                // WoW Forever: raids, the three extras (PvP premades are allowed), then level 50+ dungeons (new ones first)
    "Hyjal Summit", "Barrow Deeps", "Onyxia's Lair", "Weekly dungeon run", "World tour", "PvP premade",
    "Shaper's Terrace", "Blackmaw Hold", "Alcaz Prison",
    "Upper Blackrock Spire", "Lower Blackrock Spire", "Blackrock Depths", "Stratholme (Live)", "Stratholme (Undead)",
    "Scholomance", "Dire Maul East", "Dire Maul West", "Dire Maul North", "Sunken Temple",
  ],
  defaultTime: "20:00",
  daysAhead: 14,
  defaultSize: null,
  officerRoles: [],
  managerRoles: [],
  quotas: {},
  allowManageEvents: true,
  confirm: false,
  categoryId: "",
  category: "Raids",
};

export const validTz = (tz: unknown): tz is string =>
  typeof tz === "string" && tz.length > 0 && DateTime.now().setZone(tz).isValid;

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);

/** Anything (stored JSON, a website form) -> valid settings. Bad values fall back to the defaults. */
export function normalize(raw: Partial<Record<keyof Settings | "officerRole", unknown>> | null | undefined): Settings {
  const r = raw ?? {};
  const s: Settings = { ...DEFAULTS, keepChoices: [...DEFAULTS.keepChoices], instances: [...DEFAULTS.instances],
                        officerRoles: [], managerRoles: [] };
  if (validTz(r.tz)) s.tz = r.tz;
  const lead = num(r.leadMin);
  if (Number.isInteger(lead) && lead >= 0 && lead <= 120) s.leadMin = lead;
  if (Array.isArray(r.keepChoices)) {
    const k = [...new Set(r.keepChoices.map(num).filter((h) => h >= 0.5 && h <= 24))].sort((a, b) => a - b).slice(0, 25);
    if (k.length) s.keepChoices = k;
  }
  const keep = num(r.keepHours);
  s.keepHours = keep >= 0.5 && keep <= 24 ? keep : DEFAULTS.keepHours;
  if (Array.isArray(r.instances)) {
    const seen = new Set<string>();
    const list = r.instances.map((x) => String(x).trim().slice(0, 80))
      .filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 25);
    if (list.length) s.instances = list;
  }
  const dflt = clock(r.defaultTime);
  if (dflt && /:(00|30)$/.test(dflt)) s.defaultTime = dflt;
  const days = num(r.daysAhead);
  if (Number.isInteger(days) && days >= 1) s.daysAhead = Math.min(days, 25);   // Discord dropdowns: 25 choices
  const size = num(r.defaultSize);
  s.defaultSize = Number.isInteger(size) && size >= 1 && size <= 80 ? size : null;
  const roles = Array.isArray(r.officerRoles) ? r.officerRoles : r.officerRole ? [r.officerRole] : [];   // old: one role
  const ids = (xs: unknown[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && /^\d{1,25}$/.test(x)))].slice(0, 25);
  s.officerRoles = ids(roles);
  // saved before managers were separate: the creator roles were the managers too
  s.quotas = cleanQuotas(r.quotas);
  s.managerRoles = Array.isArray(r.managerRoles) ? ids(r.managerRoles) : [...s.officerRoles];
  if (typeof r.allowManageEvents === "boolean") s.allowManageEvents = r.allowManageEvents;
  if (typeof r.confirm === "boolean") s.confirm = r.confirm;
  if (typeof r.category === "string" && r.category.trim()) s.category = r.category.trim().slice(0, 100);
  if (typeof r.categoryId === "string" && /^\d{0,25}$/.test(r.categoryId)) s.categoryId = r.categoryId;
  return s;
}

/** "8pm" / "20:00" / "8:30 PM" -> "20:00", or null. */
export function clock(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = v.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m || (m[2] === undefined && !m[3])) return null;
  let h = Number(m[1]);
  const mi = Number(m[2] ?? 0);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === "pm" ? 12 : 0);
  }
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- the Create raid form's choices

export type Option = { value: string; label: string; description?: string; default?: boolean };

export const fmtHours = (h: number) => String(Number(h.toFixed(2)));
export const time12 = (hhmm: string) => DateTime.fromFormat(hhmm, "HH:mm").toFormat("h:mm a");

// The form is shown in a time zone `tz`: the officer's own when we know it (they logged in to the website once),
// otherwise the server's. Start-time choices are set on the website in server time and converted for display.

/** "Central Standard Time (CST)" - the long name plus the short one people actually say. */
export function zoneName(tz: string, nowMs: number) {
  const d = DateTime.fromMillis(nowMs).setZone(tz);
  const long = d.offsetNameLong ?? tz;
  const short = d.offsetNameShort;
  return short && !/^(GMT|UTC)[+-]/.test(short) && short !== long ? `${long} (${short})` : long;
}

/** Zone name + the time it is there now, for the form hints ("Central Standard Time (CST) - it's 3:42 PM Fri"). */
export function zoneHint(tz: string, nowMs: number) {
  return `${zoneName(tz, nowMs)} - it's ${DateTime.fromMillis(nowMs).setZone(tz).toFormat("h:mm a ccc")}`;
}

/** A server-time "HH:MM" as the same moment in `tz` (on today's date, which is what matters for DST). */
export function convertClock(hhmm: string, s: Settings, tz: string, nowMs: number) {
  if (tz === s.tz) return hhmm;
  const day = DateTime.fromMillis(nowMs).setZone(s.tz).toISODate();
  return DateTime.fromISO(`${day}T${hhmm}`, { zone: s.tz }).setZone(tz).toFormat("HH:mm");
}

/** The pre-picked start: the server's default time, in the form's zone, rounded to the half hour. */
export function defaultStart(s: Settings, tz: string, nowMs: number) {
  const [h, m] = convertClock(s.defaultTime, s, tz, nowMs).split(":").map(Number);
  const mins = Math.round((h * 60 + m) / 30) * 30 % 1440;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

// The start is picked in one form: Day + Start time (every half hour, 12:00-11:30) + AM/PM, all dropdowns, in the
// form's zone. Discord can't make one dropdown depend on another, so a time that has already passed is refused on
// submit (startFrom) rather than hidden.

export const HALF_HOURS = Array.from({ length: 24 }, (_, i) => `${i < 2 ? 12 : Math.floor(i / 2)}:${i % 2 ? "30" : "00"}`);

/** "20:00" -> { clock: "8:00", ampm: "PM" } */
export function split12(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return { clock: `${h % 12 || 12}:${String(m).padStart(2, "0")}`, ampm: h >= 12 ? "PM" : "AM" };
}

/** "8:00" + "PM" -> "20:00" (null if not one of the choices) */
export function join12(clock12: string, ampm: string) {
  if (!HALF_HOURS.includes(clock12) || !["AM", "PM"].includes(ampm)) return null;
  const [h, m] = clock12.split(":").map(Number);
  return `${String((h % 12) + (ampm === "PM" ? 12 : 0)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Days to pick from, in `tz`. Today is left out once its last half hour (11:30 PM) has passed. Pre-picks `pick`, else
 *  today if the default start is still ahead today, else tomorrow. */
export function dayOptions(s: Settings, nowMs: number, tz: string, pick?: string): Option[] {
  const now = DateTime.fromMillis(nowMs).setZone(tz);
  const today = now.startOf("day");
  const out: Option[] = [];
  for (let i = 0; i < s.daysAhead + 1 && out.length < Math.min(s.daysAhead, 25); i++) {
    const d = today.plus({ days: i });
    if (i === 0 && d.set({ hour: 23, minute: 30 }) <= now) continue;
    out.push({ value: d.toISODate()!, label: i === 0 ? `Today, ${d.toFormat("ccc LLL d")}`
      : i === 1 ? `Tomorrow, ${d.toFormat("ccc LLL d")}` : d.toFormat("cccc LLL d") });
  }
  if (pick && !out.some((o) => o.value === pick)) {   // editing a raid whose day isn't in the list
    const d = DateTime.fromISO(pick, { zone: tz });
    if (d.isValid) out.unshift({ value: pick, label: d.toFormat("cccc LLL d"), description: "current" });
  }
  const [h, m] = defaultStart(s, tz, nowMs).split(":").map(Number);
  const todayOk = today.set({ hour: h, minute: m }) > now;
  return mark(out.slice(0, 25), pick ?? (todayOk ? today.toISODate()! : today.plus({ days: 1 }).toISODate()!));
}

export const clockOptions = (pick: string): Option[] =>
  mark(HALF_HOURS.map((c) => ({ value: c, label: c })), split12(pick).clock);

export const ampmOptions = (pick: string): Option[] =>
  mark([{ value: "PM", label: "PM", description: "noon to midnight - afternoon / evening" },
        { value: "AM", label: "AM", description: "midnight to noon - night / morning" }], split12(pick).ampm);

/** The Instance dropdown; `pick` pre-selects one (editing a raid named after it). */
export const instanceOptions = (s: Settings, pick?: string): Option[] =>
  mark(s.instances.map((x) => ({ value: x, label: x })), pick ?? "");

const mark = (opts: Option[], pick?: string) => opts.map((o) => (o.value === pick ? { ...o, default: true } : o));

/** The day + time picked in the form -> unix seconds, read in `tz`. Throws a message for people. */
export function startFrom(day: string, time: string, tz: string, nowMs: number): number {
  const dt = DateTime.fromISO(`${day}T${time}`, { zone: tz });
  if (!dt.isValid || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !clock(time)) throw new UserError("Pick a day and a time.");
  const ts = Math.floor(dt.toSeconds());
  if (ts * 1000 <= nowMs) throw new UserError(`<t:${ts}:F> has already passed - pick a later day or time.`);
  return ts;
}

export const localParts = (ts: number, tz: string) => {
  const d = DateTime.fromSeconds(ts).setZone(tz);
  return { day: d.toISODate()!, time: d.toFormat("HH:mm") };
};

export class UserError extends Error {}

// ---------------------------------------------------------------- showing a time to everyone
// <t:…:F> and <t:…:R> are Discord timestamps: each person sees them in their own time zone, with a live countdown.

/** "Sat Dec 19, 8:00 PM CST" - the time in the server's zone, spelled out. */
export const serverClock = (ts: number, s: Settings) =>
  DateTime.fromSeconds(ts).setZone(s.tz).toFormat("ccc LLL d, h:mm a ZZZZ");

/** "<your time> (in 3 hours) · Server: Sat Dec 19, 8:00 PM CST" */
export const showTime = (ts: number, s: Settings) =>
  `<t:${ts}:F> (<t:${ts}:R>) · Server: ${serverClock(ts, s)}`;

// ---------------------------------------------------------------- raids and the sign-up post

// late = in, arriving late. "tentative" is the 🪑 Bench button: on the bench by choice (it used to be a Tentative list)
export type Status = "in" | "late" | "tentative" | "absent";
export const isIn = (st: Status) => st === "in" || st === "late";
/** Max sign-ups per role (missing = no limit); past it, people go to the bench. `dps` caps Melee + Ranged together. */
export type QuotaKey = Role | "dps";
export const QUOTA_KEYS: QuotaKey[] = ["tank", "heal", "melee", "ranged", "dps"];
export const QUOTA_ICON: Record<QuotaKey, string> = { ...ROLE_ICON, dps: "⚔️" };
export const QUOTA_LABEL: Record<QuotaKey, string> = { ...ROLES, dps: "DPS (melee + ranged)" };
export type Quotas = Partial<Record<QuotaKey, number>>;
const isDps = (r: Role | null) => r === "melee" || r === "ranged";
export function cleanQuotas(q: unknown): Quotas {
  const out: Quotas = {};
  if (q && typeof q === "object") for (const k of QUOTA_KEYS) {
    const n = Number((q as Record<string, unknown>)[k]);
    if (Number.isInteger(n) && n >= 0 && n <= 80 && (q as Record<string, unknown>)[k] !== "" && (q as Record<string, unknown>)[k] != null) out[k] = n;
  }
  return out;
}
export type Signup = { userId: string; name: string; role: Role | null; cls: string | null; status: Status; ts: number;
                       char?: string | null;        // the saved character they signed up as (cls = its spec)
                       bench?: boolean };           // an officer put them on the bench (stays until an officer puts them back)
/** A saved character: name + spec. One per person may be their main. */
export type Char = { name: string; spec: string; main: boolean };
export const MAX_CHARS = 10;
/** WoW-style names: letters (accents too), 2-24 long; spaces, - and ' allowed inside. Null if not a name. */
export function charName(raw: string) {
  const n = raw.trim().replace(/\s+/g, " ");
  return /^\p{L}[\p{L}' -]{0,22}\p{L}$/u.test(n) ? n.charAt(0).toUpperCase() + n.slice(1) : null;
}
export type RaidState = "open" | "live" | "done";
/** Weekly repeat: when a raid ends, next week's is posted - with fresh sign-ups, or with this week's carried over. */
export type Repeat = "none" | "fresh" | "carry";
export const isRepeat = (x: unknown): x is Repeat => x === "none" || x === "fresh" || x === "carry";
export const REPEAT_LABEL: Record<Repeat, string> = {
  none: "Don't repeat", fresh: "Repeat weekly - fresh sign-ups", carry: "Repeat weekly - carry sign-ups over",
};
export type Raid = {
  id: number; guildId: string; title: string; startTs: number; size: number | null; note: string;
  chatId: string | null; messageId: string | null; voiceId: string | null; creatorId: string; creatorName?: string;
  state: RaidState; keepHours: number; schedV: number; signups: Signup[];
  repeat: Repeat; skipNext: boolean;     // weekly repeat, and "skip next week" (one time)
  quotas: Quotas;
  eventId: string | null;                // the Discord Scheduled Event shown in the server's Events list
};

/** Next week's start at the same server wall-clock time (8pm stays 8pm across DST), skipping a week if asked,
 *  and never in the past (e.g. if the raid ended late). */
export function nextStart(r: Pick<Raid, "startTs" | "skipNext">, s: Settings, nowS: number) {
  let t = DateTime.fromSeconds(r.startTs).setZone(s.tz).plus({ weeks: r.skipNext ? 2 : 1 });
  while (t.toSeconds() < nowS + 3600) t = t.plus({ weeks: 1 });
  return Math.round(t.toSeconds());
}

export const endTs = (r: Pick<Raid, "startTs" | "keepHours">) => Math.round(r.startTs + r.keepHours * 3600);

/** Roster: first come, first served - in sign-up order, someone makes it unless the raid or their role is full,
 *  or an officer benched them (they take no spot, so the next in line moves up). */
export function split(all: Signup[], size: number | null, quotas: Quotas = {}) {
  const signups = all.map((s) => (s.role as string) === "dps"     // from before Melee/Ranged: place by spec
    ? { ...s, role: specByLabel(s.cls)?.role ?? "ranged" } : s);
  const ins = signups.filter((s) => isIn(s.status)).sort((a, b) => a.ts - b.ts);
  const main: Signup[] = [], bench: Signup[] = [];
  const per: Partial<Record<Role, number>> = {};
  for (const s of ins) {
    const cap = s.role ? quotas[s.role] : undefined;
    const roleFull = s.role != null && cap !== undefined && (per[s.role] ?? 0) >= cap;
    const dpsFull = isDps(s.role) && quotas.dps !== undefined && (per.melee ?? 0) + (per.ranged ?? 0) >= quotas.dps;
    if (s.bench || roleFull || dpsFull || (size && main.length >= size)) { bench.push(s); continue; }
    main.push(s);
    if (s.role) per[s.role] = (per[s.role] ?? 0) + 1;
  }
  const byTs = (st: Status) => signups.filter((s) => s.status === st).sort((a, b) => a.ts - b.ts);
  bench.push(...byTs("tentative"));                // pressed 🪑 Bench themselves
  bench.sort((a, b) => a.ts - b.ts);
  return {
    tank: main.filter((s) => s.role === "tank"), heal: main.filter((s) => s.role === "heal"),
    melee: main.filter((s) => s.role === "melee"), ranged: main.filter((s) => s.role === "ranged"),
    bench, absent: byTs("absent"),
  };
}

/** Why someone signed up as in is on the bench, for telling them - or null if they made the roster (or aren't in). */
export function benchReason(r: Pick<Raid, "signups" | "size" | "quotas">, userId: string) {
  const g = split(r.signups, r.size, r.quotas);
  const me = g.bench.find((x) => x.userId === userId);
  if (!me || !isIn(me.status)) return null;
  if (me.bench) return "an officer put you on the bench";
  const q = r.quotas, n = (k: Role) => g[k].length;
  if (me.role && q[me.role] !== undefined && n(me.role) >= q[me.role]!) return `${ROLES[me.role]} spots are full (${q[me.role]})`;
  if (isDps(me.role) && q.dps !== undefined && n("melee") + n("ranged") >= q.dps) return `DPS spots are full (${q.dps})`;
  return `the raid is full (${r.size})`;
}

const clean = (t: string) => t.replace(/[*_~`|\\<>@#:]/g, "").trim();
/** A name with nothing Discord would read as formatting or a mention. */
export const plain = clean;
/** The name on the roster: the character they signed up as, else their server name. */
export const who = (s: Signup) => clean(s.char || s.name || "") || "someone";

/** Roster line in a role column: spec icon, sign-up order, name. Short, so three columns fit side by side. */
const line = (s: Signup, n: number | undefined, icons: Icons, withRole = false) =>
  [specIcon(s.cls, icons) || (withRole && s.role ? ROLE_ICON[s.role] : ""), n ? `\`${n}\`` : "", `**${who(s)}**`,
   withRole ? (s.cls ?? "") : "", s.status === "late" ? "⏰" : ""].filter(Boolean).join(" ");

/** Embed field values max out at 1024 characters: spill into "(cont.)" fields. */
export function fieldsFor(name: string, lines: string[], inline = false) {
  const out: { name: string; value: string; inline: boolean }[] = [];
  let cur = "";
  const push = () => out.push({ name: out.length ? `${name} (cont.)` : name, value: cur || "\u200b", inline });
  for (const ln of lines) {
    if (cur && cur.length + 1 + ln.length > 1024) { push(); cur = ln; } else cur = cur ? `${cur}\n${ln}` : ln;
  }
  push();
  return out;
}

/** The raid's name in letter tiles (the bot's rb_l_* emojis), or null if a tile is missing or it's too long to fit. */
export function banner(title: string, icons: Icons, max = 24) {
  const words = title.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length || words.join("").length > max) return null;
  const tile = (c: string) => icons[`rb_l_${c}`] ? `<:rb_l_${c}:${icons[`rb_l_${c}`]}>` : null;
  const out = words.map((w) => [...w].map(tile));
  return out.some((w) => w.includes(null)) ? null : out.map((w) => w.join("")).join("\u2003");
}

/** Roles laid out like a raid sheet: Tank | Melee | Ranged on one row, Healer under Tank. */
const COLUMNS: Role[] = ["tank", "melee", "ranged", "heal"];

export function signupEmbed(r: Raid, s: Settings, icons: Icons = {}) {
  const g = split(r.signups, r.size, r.quotas);
  const n = g.tank.length + g.heal.length + g.melee.length + g.ranged.length;
  const order = new Map([...r.signups].filter((x) => x.status !== "absent").sort((a, b) => a.ts - b.ts)
    .map((x, i) => [x.userId, i + 1] as const));
  const tiles = banner(r.title, icons);
  const by = clean(r.creatorName ?? "") ? `**${clean(r.creatorName!)}**` : `<@${r.creatorId}>`;
  const extra = g.bench.length;                               // shown as (+N)
  const sp = "\u2003";
  const desc = [
    ...(tiles ? [tiles, ""] : []),
    [`🚩 ${by}`, `👥 **${n}${r.size ? `/${r.size}` : ""}**${extra ? ` (+${extra})` : ""}`,
     ...(r.quotas.dps !== undefined ? [`⚔️ **${g.melee.length + g.ranged.length}/${r.quotas.dps}** DPS`] : []),
     ...(r.repeat !== "none" ? [r.skipNext ? "🔁 ~~next week~~" : "🔁"] : [])].join(sp),
    [`📅 <t:${r.startTs}:D>`, `🕘 <t:${r.startTs}:t>`, `⏳ <t:${r.startTs}:R>`].join(sp),
    `🏰 ${DateTime.fromSeconds(r.startTs).setZone(s.tz).toFormat("ccc LLL d, h:mm a")} server time`,
  ];
  if (r.note) desc.push("", r.note);
  if (r.state === "live" && r.voiceId) desc.push("", `🔊 <#${r.voiceId}>`);
  const head = (k: Role) => `${ROLE_ICON[k]} ${ROLES[k]} (${g[k].length}${r.quotas[k] !== undefined ? `/${r.quotas[k]}` : ""})`;
  let fields = COLUMNS.flatMap((k) => fieldsFor(head(k), g[k].map((x) => line(x, order.get(x.userId), icons)), true));
  const list = (xs: Signup[]) => xs.map((x) => `${x.role ? ROLE_ICON[x.role] + " " : ""}${who(x)}`).join(", ");
  if (g.bench.length) fields = fields.concat(fieldsFor(`🪑 Bench (${g.bench.length})`, g.bench.map((x) => line(x, order.get(x.userId), icons, true))));
  if (g.absent.length) fields = fields.concat(fieldsFor(`✖️ Absent (${g.absent.length})`, [list(g.absent)]));
  return { ...(tiles ? {} : { title: r.title.slice(0, 256) }), description: desc.join("\n").slice(0, 4096), fields: fields.slice(0, 25),
           color: r.state === "live" ? 0x57f287 : 0xfee75c };
}

/** Who gets pinged when voice opens: everyone in and on the bench, sign-up order. */
export const pingIds = (r: Raid) =>
  [...r.signups].sort((a, b) => a.ts - b.ts).filter((s) => s.status !== "absent").map((s) => s.userId);

/** The ping, split so no message passes Discord's 2000-character limit. */
export function chunks(prefix: string, ids: string[], limit = 2000) {
  const out: string[] = [];
  let cur = prefix;
  for (const id of ids) {
    const m = ` <@${id}>`;
    if (cur.length + m.length > limit) { out.push(cur); cur = m.trim(); } else cur += m;
  }
  out.push(cur);
  return out;
}

export function channelName(title: string, startTs: number, s: Settings) {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "raid";
  const d = DateTime.fromSeconds(startTs).setZone(s.tz);
  return `${base}-${d.toFormat("LLL").toLowerCase()}-${d.day}`;
}

export function panelText(raids: Raid[], s: Settings) {
  const lines = raids.filter((r) => r.chatId && r.state !== "done")
    .map((r) => `• <#${r.chatId}> ${showTime(r.startTs, s)}${r.state === "live" ? " 🔊 live" : ""}`);
  return lines.length ? `**Upcoming raids**\n${lines.join("\n")}` : "No raids planned yet.";
}

// ---------------------------------------------------------------- timing

export const openAt = (r: Raid, s: Settings) => r.startTs - s.leadMin * 60;
export const shouldEnd = (r: Raid, nowS: number) => r.state !== "done" && nowS >= endTs(r);
export const shouldOpen = (r: Raid, s: Settings, nowS: number) =>
  r.state === "open" && nowS >= openAt(r, s) && !shouldEnd(r, nowS);
