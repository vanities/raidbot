// What the bot does to a raid: create it (channel + sign-up post + timed jobs), edit it, open voice, end it,
// and keep the sign-up post and the panel up to date. Shared by the Discord buttons, the timer and the website.
import { DateTime } from "luxon";
import * as C from "./core";
import { type Raid, type Settings, UserError } from "./core";
import { Discord, DiscordError, gone, type Channel } from "./discord";
import type { Job, Scheduler } from "./schedule";
import type { Store } from "./store";

export type Deps = { store: Store; discord: Discord; scheduler: Scheduler; nowS: () => number };

// ---------------------------------------------------------------- components

const btn = (custom_id: string, label: string, style: number, emoji?: string) =>
  ({ type: 2, custom_id, label, style, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components: object[]) => ({ type: 1, components });

export const panelComponents = () => [row(btn("rb:new", "Create raid", 3, "📅"))];

export const signupComponents = (id: number) => [
  row(btn(`rb:${id}:tank`, "Tank", 1, "🛡️"), btn(`rb:${id}:heal`, "Healer", 3, "💚"),
      btn(`rb:${id}:melee`, "Melee", 4, "🗡️"), btn(`rb:${id}:ranged`, "Ranged", 4, "🏹"), btn(`rb:${id}:pick`, "Select char", 1, "👤")),
  row(btn(`rb:${id}:late`, "Late", 2, "⏰"), btn(`rb:${id}:tent`, "Bench", 2, "🪑"),
      btn(`rb:${id}:absent`, "Absent", 2, "✖️"),
      btn(`rb:${id}:manage`, "Settings", 2, "⚙️")),
];

const specEmoji = (spec: string, icons: C.Icons) => {
  const sp = C.specByLabel(spec);
  const eid = sp && icons[C.emojiName(sp)];
  return eid ? { emoji: { id: eid, name: C.emojiName(sp!) } } : {};
};

/** The role's specs, with the person's saved characters of that role first ("c:<name>"). */
export const specSelect = (id: number, role: C.Role, current: { cls: string | null; char: string | null },
                           icons: C.Icons, chars: C.Char[] = []) => {
  const mine = chars.filter((c) => C.specByLabel(c.spec)?.role === role).slice(0, 25 - C.specsFor(role).length);
  return [row({
    type: 3, custom_id: `rb:${id}:cls:${role}`, placeholder: mine.length ? "Pick a character or a spec" : "Pick your spec",
    options: [
      ...mine.map((c) => ({ label: `${c.main ? "⭐ " : ""}${c.name} - ${c.spec}`.slice(0, 100), value: `c:${c.name}`,
                            default: current.char === c.name, ...specEmoji(c.spec, icons) })),
      ...C.specsFor(role).map((sp) => ({ label: sp.label, value: sp.label, default: !current.char && sp.label === current.cls,
                                         ...specEmoji(sp.label, icons) })),
    ],
  })];
};

/** "👤 My characters" (on your sign-up confirmation): your saved characters, add (pick a spec, then name it), make main, remove. */
export function charsPanel(chars: C.Char[], icons: C.Icons) {
  const list = chars.length
    ? chars.map((c) => `${C.specIcon(c.spec, icons) || "•"} ${c.main ? "⭐ " : ""}**${c.name}** - ${c.spec}`).join("\n")
    : "No characters saved yet.";
  const add = (custom_id: string, placeholder: string, roles: C.Role[]) => row({
    type: 3, custom_id, placeholder,
    options: C.SPECS.filter((sp) => roles.includes(sp.role)).map((sp) => ({ label: sp.label, value: sp.label, ...specEmoji(sp.label, icons) })),
  });
  const pick = (custom_id: string, placeholder: string) => row({
    type: 3, custom_id, placeholder, options: chars.map((c) => ({ label: `${c.name} - ${c.spec}`.slice(0, 100), value: c.name })),
  });
  return {
    content: `👤 **Your characters** (this server)\n${list}\n-# 👤 Select char on a raid signs you up as any of these. `
      + `Your characters also show at the top of Tank / Healer / Melee / Ranged.`,
    components: [
      ...(chars.length < C.MAX_CHARS ? [add("rbc:add:1", "➕ Add a tank or healer...", ["tank", "heal"]),
                                        add("rbc:add:2", "➕ Add a melee or ranged...", ["melee", "ranged"])] : []),
      ...(chars.length > 1 ? [pick("rbc:main", "⭐ Make main...")] : []),
      ...(chars.length ? [pick("rbc:del", "🗑️ Remove...")] : []),
    ],
  };
}

/** Name a new character. With `raidId`: it came from a sign-up, which then switches to this character. */
export const charNameModal = (spec: string, raidId?: number, guess?: string) => ({
  custom_id: `rbcm:${spec}${raidId ? `:${raidId}` : ""}`, title: `New ${spec}`.slice(0, 45),
  components: [label("Character name", { type: 4, custom_id: "name", style: 1, min_length: 2, max_length: 24,
                                         placeholder: "Minister", ...(guess ? { value: guess } : {}) },
                     "The same name again updates that character's spec")],
});

/** "Select char": every saved character (main first), pick one to sign up as it. */
export const charPicker = (raidId: number, chars: C.Char[], current: string | null, icons: C.Icons) => [
  row({ type: 3, custom_id: `rb:${raidId}:pickc`, placeholder: "Sign up as...",
        options: [...chars].sort((a, b) => Number(b.main) - Number(a.main)).slice(0, 25).map((c) => {
          const sp = C.specByLabel(c.spec);
          return { label: `${c.main ? "⭐ " : ""}${c.name}`.slice(0, 100), value: c.name,
                   description: `${c.spec}${sp ? ` - ${C.ROLES[sp.role]}` : ""}`.slice(0, 100),
                   default: c.name === current, ...specEmoji(c.spec, icons) };
        }) }),
  row(btn(`rb:${raidId}:chars`, "Add / remove characters", 2, "✏️")),
];

/** Under "You're signed up as <spec>": save it as a character, to pick it (👤 Select char) next time. */
export const saveCharRow = (raidId: number, spec: string | null) =>
  [row(...(spec ? [btn(`rbs:${raidId}:${spec}`.slice(0, 100), "Save as a character", 3, "💾")] : []),
       btn(`rb:${raidId}:chars`, "My characters", 2, "👤"))];

// The bot's spec emojis, looked up once per 10 minutes per server instance. A missing list just means no icons.
let iconCache: { at: number; icons: C.Icons } | null = null;
export async function icons(d: Deps): Promise<C.Icons> {
  const now = Date.now();
  if (iconCache && now - iconCache.at < 600_000) return iconCache.icons;
  const list = await d.discord.appEmojis?.().catch(() => null);
  const out = Object.fromEntries((list ?? []).filter((e) => e.name.startsWith("rb_")).map((e) => [e.name, e.id]));
  if (list) iconCache = { at: now, icons: out };
  return out;
}
export const resetIconCache = () => { iconCache = null; };

/** Officers: put someone signed up on the bench, or back in line. Benched people first (Discord: 25 choices). */
const benchSelect = (r: Raid) => {
  const ins = r.signups.filter((x) => C.isIn(x.status)).sort((a, b) => Number(!!b.bench) - Number(!!a.bench) || a.ts - b.ts).slice(0, 25);
  if (!ins.length) return [];
  const auto = new Set(C.split(r.signups, r.size, r.quotas).bench.map((x) => x.userId));
  return [row({ type: 3, custom_id: `rb:${r.id}:bench`, placeholder: "🪑 Bench someone / put them back...",
    options: ins.map((x) => ({
      value: x.userId, label: `${x.bench ? "↩️ Put back" : "🪑 Bench"}: ${C.who(x)}`.slice(0, 100),
      description: [x.cls ?? (x.role ? C.ROLES[x.role] : ""), x.bench ? "benched by an officer"
        : auto.has(x.userId) ? "on the bench (full)" : ""].filter(Boolean).join(" - ").slice(0, 100) || undefined,
    })) })];
};

/** Officers: sign someone else up, or take someone off the raid. Discord allows 25 choices a menu, so the
 *  remove list is split into up to three menus (75 people), by name. */
export const peopleComponents = (r: Raid) => {
  const all = [...r.signups].sort((a, b) => C.who(a).localeCompare(C.who(b))).slice(0, 75);
  const parts = [0, 25, 50].map((n) => all.slice(n, n + 25)).filter((l) => l.length);
  const state = (x: C.Signup) => x.status === "absent" ? "absent" : x.status === "tentative" ? "on the bench (own choice)"
    : x.bench ? "benched by an officer" : x.status === "late" ? "late" : "";
  return [
    row({ type: 5, custom_id: `rb:${r.id}:addu`, placeholder: "➕ Add someone (or change their spec)..." }),
    ...parts.map((l, n) => row({
      type: 3, custom_id: `rb:${r.id}:kick:${n}`,
      placeholder: parts.length > 1 ? `🗑️ Remove someone (${C.who(l[0])} - ${C.who(l[l.length - 1])})...`.slice(0, 150)
        : "🗑️ Remove someone...",
      options: l.map((x) => ({
        value: x.userId, label: C.who(x).slice(0, 100),
        description: [x.cls ?? (x.role ? C.ROLES[x.role] : ""), state(x)].filter(Boolean).join(" - ").slice(0, 100) || undefined,
      })) })),
    row(btn(`rb:${r.id}:back`, "Back", 2, "⬅️")),
  ];
};

/** After an officer picked who to add: which of that person's saved characters, or which spec. */
export const addAsComponents = (r: Raid, userId: string, chars: C.Char[], icons: C.Icons) => {
  const specs = (n: number, placeholder: string, roles: C.Role[]) => row({
    type: 3, custom_id: `rb:${r.id}:addas:${userId}:${n}`, placeholder,
    options: C.SPECS.filter((sp) => roles.includes(sp.role)).map((sp) => ({ label: sp.label, value: sp.label, ...specEmoji(sp.label, icons) })),
  });
  return [
    ...(chars.length ? [row({
      type: 3, custom_id: `rb:${r.id}:addas:${userId}:c`, placeholder: "As one of their saved characters...",
      options: chars.slice(0, 25).map((c) => ({ label: `${c.main ? "⭐ " : ""}${c.name} - ${c.spec}`.slice(0, 100),
                                                 value: `c:${c.name}`, ...specEmoji(c.spec, icons) })),
    })] : []),
    specs(1, "As a tank or healer...", ["tank", "heal"]),
    specs(2, "As a melee or ranged...", ["melee", "ranged"]),
    row(btn(`rb:${r.id}:people`, "Back", 2, "⬅️")),
  ];
};

export const manageComponents = (r: Raid) => [
  row({ type: 3, custom_id: `rb:${r.id}:repeat`, options: (Object.keys(C.REPEAT_LABEL) as C.Repeat[]).map((k) => ({
    value: k, label: `${k === "none" ? "" : "🔁 "}${C.REPEAT_LABEL[k]}`, default: k === r.repeat,
    description: k === "fresh" ? "When this one ends, next week's is posted; everyone signs up again"
      : k === "carry" ? "When this one ends, next week's is posted with these sign-ups (not Absent)" : undefined,
  })) }),
  ...(r.repeat !== "none" ? [row(btn(`rb:${r.id}:skip`, r.skipNext ? "Don't skip next week" : "Skip next week", 2,
                                     r.skipNext ? "↩️" : "⏭️"))] : []),
  ...benchSelect(r),
  row(
  btn(`rb:${r.id}:edit`, "Edit", 2, "✏️"),
  btn(`rb:${r.id}:people`, "Add / remove people", 2, "👥"),
  ...(r.state === "open" ? [btn(`rb:${r.id}:opennow`, "Open voice now", 2, "🔊")] : []),
  btn(`rb:${r.id}:extend`, "Keep channels 2h longer", 2, "⏳"),
  btn(`rb:${r.id}:end`, "End raid now (delete channels)", 4, "🏁"),
),
];

const label = (text: string, component: object, description?: string) =>
  ({ type: 18, label: text, ...(description ? { description: description.slice(0, 100) } : {}), component });

/** The Create / Edit raid form - one form, all dropdowns but the name. `tz` is the officer's own time zone when known
 *  (`own`: they've logged in to the website), else the server's. Hints are at most 100 characters (Discord's limit). */
export function raidModal(s: Settings, nowMs: number, tz: string, own: boolean, r?: Raid) {
  const cur = r ? C.localParts(r.startTs, tz) : undefined;
  const start = cur && /:(00|30)$/.test(cur.time) ? cur.time : C.defaultStart(s, tz, nowMs);
  const named = !!r && s.instances.includes(r.title);     // editing a raid named after an instance: pick it
  return {
    custom_id: r ? `rbm:${r.id}` : "rbm:new",
    title: r ? "Edit raid" : "Create raid",
    components: [
      label("Instance", { type: 3, custom_id: "inst", required: false, placeholder: "Pick one, or type a name below",
                          options: C.instanceOptions(s, named ? r!.title : undefined) }),
      label("Name (optional)", { type: 4, custom_id: "title", style: 1, max_length: 80, required: false,
                                 placeholder: "Blank = the instance's name", ...(r && !named ? { value: r.title } : {}) },
            `"Hyjal Summit" → #hyjal-summit-dec-19 (lowercase, spaces → dashes) + 🔊 Hyjal Summit`),
      label("Day", { type: 3, custom_id: "day", options: C.dayOptions(s, nowMs, tz, cur?.day) },
            `${own ? "Your time" : "Server time"}: ${C.zoneHint(tz, nowMs)}`),
      label("Start time", { type: 3, custom_id: "time", options: C.clockOptions(start) },
            own ? "In your own time zone (from the website)"
                : "Server time. Log in to the website once to pick in your own time zone."),
      label("AM or PM", { type: 3, custom_id: "ampm", options: C.ampmOptions(start) },
            `Channels are deleted ${C.fmtHours(r?.keepHours ?? s.keepHours)}h after the start. Post notes in the raid's channel.`),
    ],
  };
}

// ---------------------------------------------------------------- raids

async function category(d: Deps, guildId: string, s: Settings, channels?: Channel[]) {
  const all = channels ?? await d.discord.channels(guildId);
  const found = all.find((c) => c.type === 4 && c.id === s.categoryId)
    ?? all.find((c) => c.type === 4 && c.name.toLowerCase() === s.category.toLowerCase());
  return found ?? d.discord.createChannel(guildId, { name: s.category, type: 4 });
}

function noPerms(e: unknown): never {
  if (e instanceof DiscordError && (e.status === 403 || e.status === 50013)) {
    throw new UserError("I'm missing permissions in this server - I need **Manage Channels**, **Send Messages**, "
      + "**Embed Links** and **Pin Messages**. Re-invite me with the link on the website.");
  }
  throw e;
}

export async function bookJobs(d: Deps, r: Raid, s: Settings) {
  const jobs: Job[] = [];
  if (r.state === "open") jobs.push({ raidId: r.id, action: "open", at: C.openAt(r, s), v: r.schedV });
  jobs.push({ raidId: r.id, action: "end", at: C.endTs(r), v: r.schedV });
  for (const j of jobs) await d.scheduler.book(j);
}

export type RaidInput = { title: string; startTs: number; keepHours: number; note: string };
/** For next week's copy of a repeating raid. */
type Rollover = { size: number | null; repeat: C.Repeat; carry: C.Signup[]; quotas: C.Quotas };

export async function createRaid(d: Deps, guildId: string, creatorId: string, input: RaidInput & { creatorName?: string }, roll?: Rollover) {
  const s = await d.store.settings(guildId);
  const id = await d.store.create({ guildId, creatorId, size: roll ? roll.size : s.defaultSize, ...input,
                                    repeat: roll?.repeat ?? "none", quotas: roll ? roll.quotas : s.quotas });
  for (const su of roll?.carry ?? []) {            // carried over in the same order as last week
    await d.store.setSignup(id, { userId: su.userId, name: su.name, role: su.role, cls: su.cls, status: su.status,
                                  char: su.char ?? null }, su.ts);
  }
  let chatId: string | null = null;
  try {
    const cat = await category(d, guildId, s);
    const chan = await d.discord.createChannel(guildId, {
      name: C.channelName(input.title, input.startTs, s), type: 0, parent_id: cat.id,
      topic: `${input.title} - sign up with the buttons in the pinned post. `
        + `This channel is deleted ${C.fmtHours(input.keepHours)}h after the start.`,
    });
    chatId = chan.id;
    await d.store.update(id, { chatId });
    const r = (await d.store.get(id))!;
    const msg = await d.discord.send(chatId, { embeds: [C.signupEmbed(r, s, await icons(d))], components: signupComponents(id) });
    await d.store.update(id, { messageId: msg.id });
    await d.discord.pin(chatId, msg.id).catch(() => undefined);   // nice to have, not required
    await bookJobs(d, r, s);
    await syncEvent(d, (await d.store.get(id))!, s);
  } catch (e) {
    await d.store.remove(id);
    if (chatId) await d.discord.deleteChannel(chatId).catch(() => undefined);
    noPerms(e);
  }
  await refreshPanel(d, guildId);
  return (await d.store.get(id))!;
}

export async function editRaid(d: Deps, r: Raid, input: RaidInput & { size?: number | null }) {
  const s = await d.store.settings(r.guildId);
  const timeChanged = input.startTs !== r.startTs;
  if (timeChanged && r.state !== "open") throw new UserError("Voice is already open, so the start time can't change now.");
  const reschedule = timeChanged || input.keepHours !== r.keepHours;
  await d.store.update(r.id, { title: input.title, startTs: input.startTs, keepHours: input.keepHours, note: input.note,
                               ...(input.size !== undefined ? { size: input.size } : {}),
                               ...(reschedule ? { schedV: r.schedV + 1 } : {}) });
  const fresh = (await d.store.get(r.id))!;
  if (reschedule) await bookJobs(d, fresh, s);
  // a new name or day renames the channels (Discord allows 2 renames per channel per 10 minutes; skip if refused)
  const chatName = C.channelName(fresh.title, fresh.startTs, s);
  if (fresh.chatId && chatName !== C.channelName(r.title, r.startTs, s)) {
    await d.discord.renameChannel(fresh.chatId, chatName).catch(() => undefined);
  }
  if (fresh.voiceId && fresh.title !== r.title) {
    await d.discord.renameChannel(fresh.voiceId, `🔊 ${fresh.title}`.slice(0, 100)).catch(() => undefined);
  }
  await refreshSignup(d, r.id);
  await refreshPanel(d, r.guildId);
  await syncEvent(d, fresh, s);
  if (timeChanged && fresh.chatId) {
    await d.discord.send(fresh.chatId, { content: `⏰ **Time changed:** now ${C.showTime(fresh.startTs, s)}` })
      .catch(() => undefined);
  }
  return fresh;
}

/** Keep the raid's Discord Scheduled Event in step (made if missing). Optional: the bot may lack Create Events. */
export async function syncEvent(d: Deps, r: Raid, s: C.Settings) {
  if (r.state === "done") return;
  const iso = (t: number) => new Date(t * 1000).toISOString();
  const chan = r.chatId ? `https://discord.com/channels/${r.guildId}/${r.chatId}` : "";
  const body = {
    name: r.title.slice(0, 100), privacy_level: 2, entity_type: 3,
    entity_metadata: { location: `Sign up: #${C.channelName(r.title, r.startTs, s)}`.slice(0, 100) },
    scheduled_start_time: iso(Math.max(r.startTs, d.nowS() + 60)), scheduled_end_time: iso(C.endTs(r)),
    description: [`Sign up with the buttons in the raid's channel: ${chan}`,
                  r.repeat !== "none" ? "🔁 Weekly" : "", r.note].filter(Boolean).join("\n\n").slice(0, 1000),
  };
  try {
    if (r.eventId) {
      const { privacy_level: _p, entity_type: _e, ...patch } = body;
      if (r.state === "live") delete (patch as Partial<typeof patch>).scheduled_start_time;   // can't move a live event's start
      await d.discord.editEvent(r.guildId, r.eventId, patch);
    } else {
      const ev = await d.discord.createEvent(r.guildId, body);
      await d.store.update(r.id, { eventId: ev.id });
    }
  } catch (e) {
    if (!(e instanceof DiscordError)) throw e;
    if (r.eventId && e.status === 404) await d.store.update(r.id, { eventId: null });   // deleted by hand
    else console.warn(`raid ${r.id}: scheduled event skipped (${e.status})`);
  }
}

/** Keep the channels `hours` longer. */
export async function extendRaid(d: Deps, r: Raid, hours: number) {
  return editRaid(d, r, { title: r.title, startTs: r.startTs, keepHours: Math.min(r.keepHours + hours, 72), note: r.note });
}

export async function openVoice(d: Deps, raidId: number) {
  const r = await d.store.get(raidId);
  if (!r || !(await d.store.transition(raidId, "open", "live"))) return false;   // someone else already opened it
  const s = await d.store.settings(r.guildId);
  try {
    const cat = await category(d, r.guildId, s);
    const voice = await d.discord.createChannel(r.guildId, { name: `🔊 ${r.title}`.slice(0, 100), type: 2, parent_id: cat.id });
    await d.store.update(raidId, { voiceId: voice.id });
    if (r.eventId) await d.discord.editEvent(r.guildId, r.eventId, { status: 2 }).catch(() => undefined);   // "Live now"
    await refreshSignup(d, raidId);
    await refreshPanel(d, r.guildId);
    if (r.chatId) {
      const prefix = `🔊 **${r.title}** starts <t:${r.startTs}:t> (<t:${r.startTs}:R>, server ${C.serverClock(r.startTs, s)
        .replace(/^.*, /, "")}) - voice is open: <#${voice.id}>\n`;
      for (const content of C.chunks(prefix, C.pingIds(r))) await d.discord.send(r.chatId, { content });
    }
  } catch (e) {
    await d.store.transition(raidId, "live", "open");
    noPerms(e);
  }
  return true;
}

export async function endRaid(d: Deps, raidId: number) {
  const r = await d.store.get(raidId);
  if (!r || r.state === "done" || !(await d.store.transition(raidId, r.state, "done"))) return false;
  for (const id of [r.voiceId, r.chatId]) {
    if (id) await d.discord.deleteChannel(id).catch((e) => { if (!gone(e)) throw e; });
  }
  if (r.eventId) await d.discord.deleteEvent(r.guildId, r.eventId).catch(() => undefined);
  if (r.repeat !== "none") {
    // weekly: post next week's now. Only the call that moved the raid to "done" gets here, so it's posted once.
    const s = await d.store.settings(r.guildId);
    const carry = r.repeat === "carry" ? r.signups.filter((x) => x.status !== "absent") : [];
    await createRaid(d, r.guildId, r.creatorId,
      { title: r.title, startTs: C.nextStart(r, s, d.nowS()), keepHours: r.keepHours, note: r.note, creatorName: r.creatorName },
      { size: r.size, repeat: r.repeat, carry, quotas: r.quotas })
      .catch((e) => console.error(`raid ${r.id}: couldn't post next week's`, e));
  }
  await refreshPanel(d, r.guildId);
  return true;
}

/** An officer benches someone signed up (or puts them back in line); the next in line takes the spot. */
export async function setBench(d: Deps, r: Raid, userId: string, bench: boolean) {
  await d.store.setBench(r.id, userId, bench);
  await refreshSignup(d, r.id);
  return (await d.store.get(r.id))!;
}

/** An officer signs someone up as a spec (or changes the sign-up they have, which keeps its place in line). */
export async function addSignup(d: Deps, r: Raid, p: { userId: string; name: string; cls: string; char?: string | null }) {
  const sp = C.specByLabel(p.cls);
  if (!sp) throw new UserError("Pick a spec from the list.");
  const prev = r.signups.find((x) => x.userId === p.userId);
  await d.store.setSignup(r.id, { userId: p.userId, name: p.name, role: sp.role, cls: sp.label, char: p.char ?? null,
                                  status: prev?.status === "late" ? "late" : "in" }, d.nowS());
  await refreshSignup(d, r.id);
  return (await d.store.get(r.id))!;
}

/** An officer takes someone off the raid altogether (they can sign up again themselves). */
export async function removeSignup(d: Deps, r: Raid, userId: string) {
  await d.store.removeSignup(r.id, userId);
  await refreshSignup(d, r.id);
  return (await d.store.get(r.id))!;
}

/** Turn the weekly repeat on/off or change it; "skip next week" is a one-time toggle. */
export async function setRepeat(d: Deps, r: Raid, repeat: C.Repeat, skipNext = r.skipNext) {
  await d.store.update(r.id, { repeat, skipNext: repeat === "none" ? false : skipNext });
  await refreshSignup(d, r.id);
  return (await d.store.get(r.id))!;
}

export async function refreshSignup(d: Deps, raidId: number) {
  const r = await d.store.get(raidId);
  if (!r?.chatId || !r.messageId || r.state === "done") return;
  const s = await d.store.settings(r.guildId);
  // the buttons too, so posts made before an update get the new ones
  await d.discord.edit(r.chatId, r.messageId, { embeds: [C.signupEmbed(r, s, await icons(d))], components: signupComponents(r.id) }).catch((e) => { if (!gone(e)) throw e; });
}

// ---------------------------------------------------------------- the panel

export function panelEmbed(raids: Raid[], s: Settings, nowMs: number) {
  return {
    title: "📅 Raid planner", color: 0x5865f2,
    description: "Click **Create raid**, pick the day, time and how long to keep the channels. The bot makes a "
      + "channel with the sign-up in it, opens a voice channel and pings everyone signed up "
      + `${s.leadMin} min before the start, and deletes both channels when the time's up.\n\n${C.panelText(raids, s)}`,
    footer: { text: `Server time is ${C.zoneName(s.tz, nowMs)}. Raid times above show in your own time zone.` },
  };
}

export async function postPanel(d: Deps, guildId: string, channelId: string) {
  const old = await d.store.panel(guildId);
  if (old) await d.discord.deleteMessage(old.channelId, old.messageId).catch(() => undefined);
  const s = await d.store.settings(guildId);
  const msg = await d.discord.send(channelId, { embeds: [panelEmbed(await d.store.active(guildId), s, d.nowS() * 1000)],
                                               components: panelComponents() }).catch(noPerms);
  await d.store.setPanel(guildId, { channelId, messageId: msg.id });
}

export async function refreshPanel(d: Deps, guildId: string) {
  const p = await d.store.panel(guildId);
  if (!p) return;
  const s = await d.store.settings(guildId);
  await d.discord.edit(p.channelId, p.messageId, { embeds: [panelEmbed(await d.store.active(guildId), s, d.nowS() * 1000)] })
    .catch((e) => { if (!gone(e)) throw e; });
}

// ---------------------------------------------------------------- the timer

/** A timed job arrived. Stale ones (raid edited since) are dropped; early ones (long delays) re-book themselves. */
export async function runJob(d: Deps, job: Job) {
  const r = await d.store.get(job.raidId);
  if (!r || r.state === "done" || r.schedV !== job.v) return "stale";
  if (d.nowS() < job.at - 30) { await d.scheduler.book(job); return "rebooked"; }
  if (job.action === "end" || C.shouldEnd(r, d.nowS())) return (await endRaid(d, r.id)) ? "ended" : "noop";
  return (await openVoice(d, r.id)) ? "opened" : "noop";
}

/** Backup for the timer (runs daily, and whenever officers load the website): catch up on anything overdue. */
export async function sweep(d: Deps, guildId?: string) {
  const done: string[] = [];
  for (const r of await d.store.active(guildId)) {
    const s = await d.store.settings(r.guildId);
    try {
      if (C.shouldEnd(r, d.nowS())) { if (await endRaid(d, r.id)) done.push(`ended ${r.id}`); }
      else if (C.shouldOpen(r, s, d.nowS())) { if (await openVoice(d, r.id)) done.push(`opened ${r.id}`); }
    } catch (e) {
      done.push(`failed ${r.id}: ${(e as Error).message}`);
    }
  }
  return done;
}
