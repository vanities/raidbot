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
  row(btn(`rb:${id}:tank`, "Tank", 1, "🛡️"), btn(`rb:${id}:heal`, "Healer", 3, "💚"), btn(`rb:${id}:dps`, "DPS", 4, "⚔️"),
      btn(`rb:${id}:tent`, "Tentative", 2, "❔"), btn(`rb:${id}:absent`, "Absent", 2, "✖️")),
  row(btn(`rb:${id}:manage`, "Officers", 2, "⚙️")),
];

export const classSelect = (id: number, role: C.Role, current: string | null) => [row({
  type: 3, custom_id: `rb:${id}:cls:${role}`, placeholder: "Pick your class",
  options: C.CLASSES[role].map((c) => ({ label: c, value: c, default: c === current })),
})];

export const manageComponents = (r: Raid) => [row(
  btn(`rb:${r.id}:edit`, "Edit", 2, "✏️"),
  ...(r.state === "open" ? [btn(`rb:${r.id}:opennow`, "Open voice now", 2, "🔊")] : []),
  btn(`rb:${r.id}:end`, "End raid now (delete channels)", 4, "🏁"),
)];

const label = (text: string, component: object, description?: string) =>
  ({ type: 18, label: text, ...(description ? { description: description.slice(0, 100) } : {}), component });

const zoneLine = (tz: string, own: boolean, nowMs: number) => own
  ? `Your time: ${C.zoneHint(tz, nowMs)}`
  : `Server time: ${C.zoneHint(tz, nowMs)}. Log in to the website once to use your own time zone.`;

/** Step 1: which day, AM or PM. `tz` is the officer's own zone when known (`own`), else the server's. */
export function halfDayPicker(s: Settings, nowMs: number, tz: string, own: boolean, r?: Raid) {
  const cur = r ? C.localParts(r.startTs, tz) : undefined;
  const pick = cur ? `${cur.day}|${Number(cur.time.slice(0, 2)) >= 12 ? "PM" : "AM"}` : undefined;
  return {
    content: `📅 **${r ? `Edit ${r.title}` : "Create raid"}** - which day?\n-# ${zoneLine(tz, own, nowMs)}`,
    components: [row({ type: 3, custom_id: r ? `rb:${r.id}:editday` : "rb:newday", placeholder: "Pick the day",
                       options: C.halfDayOptions(s, nowMs, tz, pick) })],
  };
}

/** Step 2: the form. Its start-time dropdown has only the chosen half-day's times that are still ahead. */
export function raidModal(s: Settings, nowMs: number, day: string, half: C.Half, tz: string, own: boolean, r?: Raid) {
  const cur = r ? C.localParts(r.startTs, tz) : undefined;
  const title = `${r ? "Edit raid" : "Create raid"} · ${DateTime.fromISO(day).toFormat("ccc LLL d")} ${half}`;
  return {
    custom_id: r ? `rbm:${r.id}:${day}:${half}` : `rbm:new:${day}:${half}`,
    title: title.slice(0, 45),
    components: [
      label("Raid name", { type: 4, custom_id: "title", style: 1, max_length: 80, placeholder: "Hyjal Summit",
                           ...(r ? { value: r.title } : {}) },
            `"Hyjal Summit" → #hyjal-summit-${DateTime.fromISO(day).toFormat("LLL-d").toLowerCase()} `
              + "(lowercase, spaces → dashes) + 🔊 Hyjal Summit"),
      label("Start time", { type: 3, custom_id: "time",
                            options: C.startOptions(s, day, half, tz, nowMs, cur?.day === day ? cur.time : undefined) },
            `${own ? "Your time" : "Server time"}: ${C.zoneHint(tz, nowMs)}`),   // labels max 100 characters
      label("Delete the raid's channels", { type: 3, custom_id: "keep", options: C.keepOptions(s, r?.keepHours) },
            "The raid's chat channel and voice channel"),
      label("Note (optional)", { type: 4, custom_id: "note", style: 2, max_length: 400, required: false,
                                 ...(r?.note ? { value: r.note } : {}) }, "Shown on the sign-up"),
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

export async function createRaid(d: Deps, guildId: string, creatorId: string, input: RaidInput) {
  const s = await d.store.settings(guildId);
  const id = await d.store.create({ guildId, creatorId, size: s.defaultSize, ...input });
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
    const msg = await d.discord.send(chatId, { embeds: [C.signupEmbed(r, s)], components: signupComponents(id) });
    await d.store.update(id, { messageId: msg.id });
    await d.discord.pin(chatId, msg.id).catch(() => undefined);   // nice to have, not required
    await bookJobs(d, r, s);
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
  if (timeChanged && fresh.chatId) {
    await d.discord.send(fresh.chatId, { content: `⏰ **Time changed:** now ${C.showTime(fresh.startTs, s)}` })
      .catch(() => undefined);
  }
  return fresh;
}

export async function openVoice(d: Deps, raidId: number) {
  const r = await d.store.get(raidId);
  if (!r || !(await d.store.transition(raidId, "open", "live"))) return false;   // someone else already opened it
  const s = await d.store.settings(r.guildId);
  try {
    const cat = await category(d, r.guildId, s);
    const voice = await d.discord.createChannel(r.guildId, { name: `🔊 ${r.title}`.slice(0, 100), type: 2, parent_id: cat.id });
    await d.store.update(raidId, { voiceId: voice.id });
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
  await refreshPanel(d, r.guildId);
  return true;
}

export async function refreshSignup(d: Deps, raidId: number) {
  const r = await d.store.get(raidId);
  if (!r?.chatId || !r.messageId || r.state === "done") return;
  const s = await d.store.settings(r.guildId);
  await d.discord.edit(r.chatId, r.messageId, { embeds: [C.signupEmbed(r, s)] }).catch((e) => { if (!gone(e)) throw e; });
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
