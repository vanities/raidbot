// Raid logic with no Discord or database in it, so it can be tested: settings, the form's choices, the roster post.
import { DateTime } from "luxon";

export type Role = "tank" | "heal" | "dps";
export const ROLES: Record<Role, string> = { tank: "Tank", heal: "Healer", dps: "DPS" };
export const ROLE_ICON: Record<Role, string> = { tank: "🛡️", heal: "💚", dps: "⚔️" };
export const CLASSES: Record<Role, string[]> = {
  tank: ["Warrior", "Druid", "Paladin"],
  heal: ["Priest", "Druid", "Paladin", "Shaman"],
  dps: ["Warrior", "Rogue", "Hunter", "Mage", "Warlock", "Priest", "Druid", "Paladin", "Shaman"],
};
export const isRole = (r: unknown): r is Role => typeof r === "string" && r in ROLES;

// ---------------------------------------------------------------- settings (per Discord server, edited on the website)

export type Settings = {
  tz: string;              // the form's day/time choices are in this zone; Discord shows everyone their own
  leadMin: number;         // voice opens and sign-ups get pinged this long before the start
  keepChoices: number[];   // "delete the raid's channels N hours after the start" dropdown
  keepHours: number;       // which of those is pre-picked
  defaultTime: string;     // the form's pre-picked start time, "HH:MM" 24h, server time
  daysAhead: number;       // how many days the "which day?" menu offers (each has an AM and a PM half; max 12)
  defaultSize: number | null;  // raid size; sign-ups past it go to the bench (null = no cap)
  officerRoles: string[];  // role ids that may create and manage raids (Admin / Manage Server always can)
  allowManageEvents: boolean;  // also anyone with the Manage Events permission
  categoryId: string;      // raid channels go in this category (picked on the website)
  category: string;        // ...or, if none is picked or it's gone, the category with this name (made if missing)
};

export const DEFAULTS: Settings = {
  tz: "America/Chicago",      // WoW Forever server time
  leadMin: 15,
  keepChoices: [2, 3, 4, 5, 6, 12],
  keepHours: 4,
  defaultTime: "20:00",
  daysAhead: 12,
  defaultSize: null,
  officerRoles: [],
  allowManageEvents: true,
  categoryId: "",
  category: "Raids",
};

export const validTz = (tz: unknown): tz is string =>
  typeof tz === "string" && tz.length > 0 && DateTime.now().setZone(tz).isValid;

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);

/** Anything (stored JSON, a website form) -> valid settings. Bad values fall back to the defaults. */
export function normalize(raw: Partial<Record<keyof Settings | "officerRole", unknown>> | null | undefined): Settings {
  const r = raw ?? {};
  const s: Settings = { ...DEFAULTS, keepChoices: [...DEFAULTS.keepChoices],
                        officerRoles: [] };
  if (validTz(r.tz)) s.tz = r.tz;
  const lead = num(r.leadMin);
  if (Number.isInteger(lead) && lead >= 0 && lead <= 120) s.leadMin = lead;
  if (Array.isArray(r.keepChoices)) {
    const k = [...new Set(r.keepChoices.map(num).filter((h) => h >= 0.5 && h <= 24))].sort((a, b) => a - b).slice(0, 25);
    if (k.length) s.keepChoices = k;
  }
  const keep = num(r.keepHours);
  s.keepHours = s.keepChoices.includes(keep) ? keep : s.keepChoices.includes(4) ? 4 : s.keepChoices[0];
  const dflt = clock(r.defaultTime);
  if (dflt && /:(00|30)$/.test(dflt)) s.defaultTime = dflt;
  const days = num(r.daysAhead);
  if (Number.isInteger(days) && days >= 1) s.daysAhead = Math.min(days, 12);   // 2 halves a day, 25-choice menu
  const size = num(r.defaultSize);
  s.defaultSize = Number.isInteger(size) && size >= 1 && size <= 80 ? size : null;
  const roles = Array.isArray(r.officerRoles) ? r.officerRoles : r.officerRole ? [r.officerRole] : [];   // old: one role
  s.officerRoles = [...new Set(roles.filter((x): x is string => typeof x === "string" && /^\d{1,25}$/.test(x)))].slice(0, 25);
  if (typeof r.allowManageEvents === "boolean") s.allowManageEvents = r.allowManageEvents;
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

// Picking a start takes two steps, because a Discord form can't change one dropdown based on another:
//   1. a menu of half-days ("Today · PM", "Tomorrow · AM", …) - halves that are already over aren't offered;
//   2. the form, whose start-time dropdown has only that half-day's half hours that are still ahead (at most 24).

export type Half = "AM" | "PM";
export const isHalf = (h: unknown): h is Half => h === "AM" || h === "PM";

/** The half-hours of one half-day in `tz` that haven't started yet -> [{ value "HH:MM", label "8:00 PM" }]. */
export function timesFor(day: string, half: Half, tz: string, nowMs: number) {
  const out: { value: string; label: string }[] = [];
  for (let i = 0; i < 24; i++) {
    const h = Math.floor(i / 2) + (half === "PM" ? 12 : 0);
    const hhmm = `${String(h).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
    const t = DateTime.fromISO(`${day}T${hhmm}`, { zone: tz });
    if (t.isValid && t.toMillis() > nowMs) out.push({ value: hhmm, label: t.toFormat("h:mm a") });
  }
  return out;
}

const halfOf = (hhmm: string): Half => (Number(hhmm.slice(0, 2)) >= 12 ? "PM" : "AM");

/** Step 1's menu. `pick` = "YYYY-MM-DD|PM" to pre-select (editing); otherwise the first half-day holding the default start. */
export function halfDayOptions(s: Settings, nowMs: number, tz: string, pick?: string): Option[] {
  const today = DateTime.fromMillis(nowMs).setZone(tz).startOf("day");
  const out: Option[] = [];
  for (let i = 0; i < s.daysAhead && out.length < 25; i++) {
    const d = today.plus({ days: i });
    const day = d.toISODate()!;
    const name = i === 0 ? `Today, ${d.toFormat("ccc LLL d")}` : i === 1 ? `Tomorrow, ${d.toFormat("ccc LLL d")}`
      : d.toFormat("cccc LLL d");
    for (const half of ["AM", "PM"] as Half[]) {
      if (out.length >= 25 || !timesFor(day, half, tz, nowMs).length) continue;   // that half is already over
      out.push({ value: `${day}|${half}`, label: `${name} · ${half}`,
                 description: half === "PM" ? "12:00 PM - 11:30 PM (afternoon / evening)" : "12:00 AM - 11:30 AM (night / morning)" });
    }
  }
  const want = pick && out.some((o) => o.value === pick) ? pick
    : out.find((o) => o.value.endsWith(`|${halfOf(defaultStart(s, tz, nowMs))}`))?.value ?? out[0]?.value;
  return mark(out, want);
}

/** Step 2's start-time dropdown for the chosen half-day; pre-picks `pick` ("HH:MM") or the default start. */
export function startOptions(s: Settings, day: string, half: Half, tz: string, nowMs: number, pick?: string): Option[] {
  const times = timesFor(day, half, tz, nowMs);
  const want = pick ?? defaultStart(s, tz, nowMs);
  return mark(times, times.some((t) => t.value === want) ? want : times[0]?.value);
}

export function keepOptions(s: Settings, pick?: number): Option[] {
  const hours = [...new Set([...s.keepChoices, ...(pick ? [pick] : [])])].sort((a, b) => a - b).slice(0, 25);
  return mark(hours.map((h) => ({ value: fmtHours(h), label: `${fmtHours(h)} hours after the start` })),
              fmtHours(pick ?? s.keepHours));
}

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

export type Status = "in" | "tentative" | "absent";
export type Signup = { userId: string; name: string; role: Role | null; cls: string | null; status: Status; ts: number };
export type RaidState = "open" | "live" | "done";
export type Raid = {
  id: number; guildId: string; title: string; startTs: number; size: number | null; note: string;
  chatId: string | null; messageId: string | null; voiceId: string | null; creatorId: string;
  state: RaidState; keepHours: number; schedV: number; signups: Signup[];
};

export const endTs = (r: Pick<Raid, "startTs" | "keepHours">) => Math.round(r.startTs + r.keepHours * 3600);

export function split(signups: Signup[], size: number | null) {
  const ins = signups.filter((s) => s.status === "in").sort((a, b) => a.ts - b.ts);
  const main = size ? ins.slice(0, size) : ins;
  const byTs = (st: Status) => signups.filter((s) => s.status === st).sort((a, b) => a.ts - b.ts);
  return {
    tank: main.filter((s) => s.role === "tank"), heal: main.filter((s) => s.role === "heal"),
    dps: main.filter((s) => s.role === "dps"), bench: size ? ins.slice(size) : [],
    tentative: byTs("tentative"), absent: byTs("absent"),
  };
}

const line = (s: Signup, withRole = false) =>
  `<@${s.userId}>` + [withRole && s.role ? ROLE_ICON[s.role] : "", s.cls ?? ""].filter(Boolean).map((x) => " " + x).join("");

/** Embed field values max out at 1024 characters: spill into "(cont.)" fields. */
export function fieldsFor(name: string, lines: string[]) {
  const out: { name: string; value: string; inline: false }[] = [];
  let cur = "";
  const push = () => out.push({ name: out.length ? `${name} (cont.)` : name, value: cur || "-", inline: false });
  for (const ln of lines) {
    if (cur && cur.length + 1 + ln.length > 1024) { push(); cur = ln; } else cur = cur ? `${cur}\n${ln}` : ln;
  }
  push();
  return out;
}

export function signupEmbed(r: Raid, s: Settings) {
  const g = split(r.signups, r.size);
  const n = g.tank.length + g.heal.length + g.dps.length;
  const desc = [
    `**When:** ${showTime(r.startTs, s)}`,
    r.size ? `**Signed up:** ${n}/${r.size}` : `**Signed up:** ${n}`,
    (Object.keys(ROLES) as Role[]).map((k) => `${ROLE_ICON[k]} ${g[k].length}`).join(" · "),
  ];
  if (r.note) desc.push("", r.note);
  desc.push("");
  if (r.state === "live" && r.voiceId) desc.push(`🔊 **Voice is open:** <#${r.voiceId}>`);
  else desc.push(`-# Voice opens ${s.leadMin} min before the start and pings everyone signed up.`);
  desc.push(`-# This channel and the voice channel are deleted <t:${endTs(r)}:R>.`);
  let fields = (Object.keys(ROLES) as Role[]).flatMap((k) =>
    fieldsFor(`${ROLE_ICON[k]} ${ROLES[k]} (${g[k].length})`, g[k].map((x) => line(x))));
  if (g.bench.length) fields = fields.concat(fieldsFor(`Bench (${g.bench.length})`, g.bench.map((x) => line(x, true))));
  if (g.tentative.length) fields = fields.concat(fieldsFor(`❔ Tentative (${g.tentative.length})`, g.tentative.map((x) => line(x, true))));
  if (g.absent.length) fields = fields.concat(fieldsFor(`✖️ Absent (${g.absent.length})`, g.absent.map((x) => `<@${x.userId}>`)));
  return { title: r.title.slice(0, 256), description: desc.join("\n").slice(0, 4096), fields: fields.slice(0, 25),
           color: r.state === "live" ? 0x57f287 : 0xfee75c };
}

/** Who gets pinged when voice opens: everyone in (bench too) and tentative, sign-up order. */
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
