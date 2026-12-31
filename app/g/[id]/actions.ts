"use server";
// Website buttons. Every one re-checks that the logged-in officer may manage this server.
import { revalidatePath } from "next/cache";
import { cleanQuotas, isIn, isRepeat, normalize, QUOTA_KEYS, specByLabel, who } from "@/lib/core";
import { findMember, gone, memberName, type Member } from "@/lib/discord";
import { deps } from "@/lib/env";
import { addSignup, editRaid, endRaid, postPanel, refreshPanel, removeSignup, setBench, setRepeat } from "@/lib/raids";
import { requireGuild } from "@/lib/session";

const all = (f: FormData, k: string) => f.getAll(k).map(String);
const quotasFrom = (f: FormData) => cleanQuotas(Object.fromEntries(
  QUOTA_KEYS.map((k) => [k, String(f.get(`q_${k}`) ?? "").trim() || null])));

export async function saveSettings(guildId: string, f: FormData) {
  await requireGuild(guildId, true);
  const d = deps();
  await d.store.saveSettings(guildId, normalize({
    tz: f.get("tz"), leadMin: f.get("leadMin"), keepHours: f.get("keepHours"),
    instances: String(f.get("instances") ?? "").split("\n"),
    quotas: quotasFrom(f),
    defaultTime: f.get("defaultTime"), daysAhead: f.get("daysAhead"), defaultSize: f.get("defaultSize"),
    officerRoles: all(f, "roles"), managerRoles: all(f, "managers"), allowManageEvents: f.get("allowManageEvents") === "on",
    confirm: f.get("confirm") === "on",
    categoryId: f.get("categoryId"), category: f.get("category"),
  }));
  await refreshPanel(d, guildId).catch(() => undefined);
  revalidatePath(`/g/${guildId}`);
}

export async function postPanelAction(guildId: string, f: FormData) {
  await requireGuild(guildId, true);
  const channel = String(f.get("channel") ?? "");
  if (!/^\d+$/.test(channel)) return;
  const d = deps();
  const ok = (await d.discord.channels(guildId)).some((c) => c.id === channel && c.type === 0);
  if (ok) await postPanel(d, guildId, channel);
  revalidatePath(`/g/${guildId}`);
}

/** The raid, if this person may change it: managers any raid, others only ones they created. */
async function ownRaid(guildId: string, raidId: number) {
  const { session, guild } = await requireGuild(guildId);
  const d = deps();
  const r = await d.store.get(raidId);
  if (!r || r.guildId !== guildId || r.state === "done") return null;
  return guild.manager || r.creatorId === session.uid ? { d, r } : null;
}

export async function endRaidAction(guildId: string, raidId: number) {
  const x = await ownRaid(guildId, raidId);
  if (x) await endRaid(x.d, raidId);
  revalidatePath(`/g/${guildId}`);
}

export async function updateRaidAction(guildId: string, raidId: number, f: FormData) {
  const x = await ownRaid(guildId, raidId);
  if (!x) return;
  const n = Number(f.get("size"));
  const size = Number.isInteger(n) && n >= 1 && n <= 80 ? n : null;
  const note = String(f.get("note") ?? "").trim().slice(0, 400);
  const k = Number(f.get("keepHours"));
  const keepHours = k >= 0.5 && k <= 24 ? k : x.r.keepHours;
  await x.d.store.update(x.r.id, { quotas: quotasFrom(f) });
  const fresh = await editRaid(x.d, x.r, { title: x.r.title, startTs: x.r.startTs, keepHours, note, size });
  const repeat = f.get("repeat");
  await setRepeat(x.d, fresh, isRepeat(repeat) ? repeat : "none", f.get("skipNext") === "on");
  revalidatePath(`/g/${guildId}`);
}

/** Put someone signed up on the bench, or back in line. */
export async function benchAction(guildId: string, raidId: number, userId: string, bench: boolean) {
  const x = await ownRaid(guildId, raidId);
  const su = x?.r.signups.find((s) => s.userId === userId);
  if (x && su && isIn(su.status)) await setBench(x.d, x.r, userId, bench);
  revalidatePath(`/g/${guildId}`);
}

/** Take someone off the raid altogether. */
export async function removeSignupAction(guildId: string, raidId: number, userId: string) {
  const x = await ownRaid(guildId, raidId);
  if (x?.r.signups.some((s) => s.userId === userId)) await removeSignup(x.d, x.r, userId);
  revalidatePath(`/g/${guildId}`);
}

/** Sign someone up by their Discord name (or user ID). Returns what to show next to the form. */
export async function addSignupAction(guildId: string, raidId: number, _prev: string, f: FormData): Promise<string> {
  const x = await ownRaid(guildId, raidId);
  if (!x) return "This raid is over, or isn't yours to change.";
  const typed = String(f.get("who") ?? "").trim().replace(/^@/, "").slice(0, 40), sp = specByLabel(String(f.get("spec") ?? ""));
  if (!typed) return "Type their Discord username or server nickname.";
  if (!sp) return "Pick a spec.";
  let m: Member;
  try {
    if (/^\d{15,21}$/.test(typed)) m = await x.d.discord.member(guildId, typed);
    else {
      const found = findMember(await x.d.discord.searchMembers(guildId, typed), typed);
      if ("error" in found) return found.error;
      m = found.member;
    }
  } catch (e) {
    if (gone(e)) return "Nobody in the server has that ID.";
    console.error(e);
    return "Couldn't look that up in Discord - try again in a minute.";
  }
  if (m.user.bot) return "That's a bot.";
  // one of their saved characters has this spec: sign them up as it, like they would themselves
  const ch = (await x.d.store.chars(guildId, m.user.id)).find((c) => c.spec === sp.label);
  const fresh = await addSignup(x.d, x.r, { userId: m.user.id, name: memberName(m), cls: sp.label, char: ch?.name });
  revalidatePath(`/g/${guildId}`);
  return `✅ ${who(fresh.signups.find((s) => s.userId === m.user.id)!)} is signed up as ${sp.label}.`;
}
