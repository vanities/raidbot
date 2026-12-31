// Every button press, dropdown pick and form submit Discord sends us. Returns the immediate reply (Discord wants one
// within 3 seconds) and, for slow work like making channels, a job to finish after replying.
import * as C from "./core";
import { UserError } from "./core";
import { canCreate, canManage, gone, memberName } from "./discord";
import * as R from "./raids";

const EPH = 64;   // only the person who clicked sees the reply
export const T = { PING: 1, COMPONENT: 3, MODAL: 5 } as const;
const reply = (content: string, extra: object = {}) => ({ type: 4, data: { content, flags: EPH, ...extra } });
const update = (content: string, components: object[] = []) => ({ type: 7, data: { content, components } });

export type Interaction = {
  type: number; token: string; guild_id?: string;
  member?: { permissions?: string; roles?: string[]; nick?: string | null;
             user: { id: string; username: string; global_name?: string | null } };
  data?: { custom_id?: string; values?: string[]; components?: unknown[];
           // who a "pick a member" menu's values are
           resolved?: { users?: Record<string, { username: string; global_name?: string | null; bot?: boolean }>;
                        members?: Record<string, { nick?: string | null }> } };
};
export type Result = { body: object; after?: () => Promise<void> };

const name = (i: Interaction) => i.member?.nick || i.member?.user.global_name || i.member?.user.username || "someone";

/** Without `creatorId`: may create raids. With it: may manage that raid (its creator, or a manager). */
export function isOfficer(i: Interaction, s: C.Settings, creatorId?: string) {
  const perms = BigInt(i.member?.permissions ?? "0"), roles = i.member?.roles ?? [];
  if (creatorId === undefined) return canCreate(perms, roles, s);
  return i.member?.user.id === creatorId || canManage(perms, roles, s);
}

/** A submitted form -> {custom_id: value}. Text boxes give a value, dropdowns give values[0]. */
export function formValues(components: unknown[] = []) {
  const out: Record<string, string> = {};
  const walk = (c: unknown) => {
    if (!c || typeof c !== "object") return;
    const o = c as { custom_id?: string; value?: string; values?: string[]; component?: unknown; components?: unknown[] };
    if (o.custom_id) out[o.custom_id] = o.values ? (o.values[0] ?? "") : (o.value ?? "");
    if (o.component) walk(o.component);
    o.components?.forEach(walk);
  };
  components.forEach(walk);
  return out;
}

function readForm(i: Interaction, keepHours: number, tz: string, nowMs: number): R.RaidInput {
  const v = formValues(i.data?.components);
  const title = ((v.title ?? "").trim() || (v.inst ?? "").trim()).slice(0, 80);
  if (!title) throw new UserError("Pick an instance or type a name.");
  const time = C.join12(v.time ?? "", v.ampm ?? "");
  if (!time) throw new UserError("Pick a start time and AM or PM.");
  return { title, startTs: C.startFrom(v.day ?? "", time, tz, nowMs), keepHours, note: "" };
}

/** The officer's own time zone if they've used the website, else the server's. */
async function formTz(d: R.Deps, uid: string, s: C.Settings) {
  const own = await d.store.userTz(uid).catch(() => null);
  return own && C.validTz(own) ? { tz: own, own: true } : { tz: s.tz, own: false };
}

const fmt = (ts: number, tz: string) => new Date(ts * 1000).toLocaleString("en-US", { timeZone: tz, weekday: "short",
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
/** The start shown every way, so a time-zone mix-up is obvious: Discord's own (each viewer's clock), and spelled out. */
const when = (ts: number, s: C.Settings, tz: string) =>
  `${C.showTime(ts, s)}\n-# You picked **${fmt(ts, tz)}**${tz !== s.tz ? ` (your time zone)` : ""}. `
  + "Everyone sees the time above in their own time zone."

/** Added to "you're signed up" when they landed on the bench, so nobody finds out at raid time. */
async function benchNote(d: R.Deps, raidId: number, uid: string) {
  const r = await d.store.get(raidId);
  const why = r && C.benchReason(r, uid);
  return why ? `\n🪑 **You're on the bench for now** - ${why}. You move up if a spot opens.` : "";
}

export async function handle(i: Interaction, d: R.Deps): Promise<Result> {
  if (i.type === T.PING) return { body: { type: 1 } };
  if (!i.guild_id || !i.member) return { body: reply("This only works inside a server.") };
  const guildId = i.guild_id;
  const cid = i.data?.custom_id ?? "";
  const s = await d.store.settings(guildId);
  const nowMs = d.nowS() * 1000;
  // slow work: reply "working on it" now, then edit that reply when done (errors included)
  const later = (body: object, work: () => Promise<string>): Result => ({
    body,
    after: async () => {
      let content: string;
      try { content = await work(); } catch (e) {
        content = e instanceof UserError ? e.message : "Something went wrong - try again in a minute.";
        if (!(e instanceof UserError)) console.error(e);
      }
      // the reply can be gone already (e.g. "End raid" deletes the channel it was in)
      await d.discord.followup(i.token, { content, components: [] }).catch(() => undefined);
    },
  });
  // like `later`, but with confirmations off the form just closes: nothing is shown unless something went wrong
  const formDone = (work: () => Promise<string>): Result => s.confirm ? later({ type: 5, data: { flags: EPH } }, work) : {
    body: { type: 6 },
    after: async () => {
      try { await work(); } catch (e) {
        if (!(e instanceof UserError)) console.error(e);
        await d.discord.whisper(i.token, e instanceof UserError ? e.message : "Something went wrong - try again in a minute.")
          .catch(() => undefined);
      }
    },
  };

  try {
    if (i.type === T.MODAL && cid.startsWith("rbcm:")) {
      const [spec, raidStr] = cid.slice(5).split(":");
      if (!C.specByLabel(spec)) return { body: reply("Pick a spec from the list.") };
      const nm = C.charName(formValues(i.data?.components).name ?? "");
      if (!nm) return { body: reply("That doesn't look like a character name (letters only, 2-24 long).") };
      const uid = i.member.user.id;
      const have = await d.store.chars(guildId, uid);
      if (have.length >= C.MAX_CHARS && !have.some((c) => c.name === nm)) return { body: reply(`Up to ${C.MAX_CHARS} characters.`) };
      await d.store.saveChar(guildId, uid, nm, spec);
      const chars = await d.store.chars(guildId, uid);
      if (raidStr) {                                   // saved from a sign-up: that sign-up is now this character
        const raid = await d.store.get(Number(raidStr));
        const su = raid && raid.guildId === guildId && raid.state !== "done" ? await d.store.signup(raid.id, uid) : null;
        const ic = C.specIcon(spec, await R.icons(d));
        const isMain = chars.find((c) => c.name === nm)?.main;
        const msg = `💾 Saved ${ic ? ic + " " : ""}**${nm}** (${spec})${isMain ? " as your ⭐ main" : ""}. `
          + "Next time just press **👤 Select char**.";
        if (su && su.cls === spec) {
          await d.store.setSignup(raid!.id, { ...su, char: nm }, su.ts);
          return { body: update(msg), after: () => R.refreshSignup(d, raid!.id) };
        }
        return { body: update(msg) };
      }
      return { body: { type: 7, data: R.charsPanel(chars, await R.icons(d)) } };
    }
    if (i.type === T.MODAL) {
      const [, which] = cid.split(":");
      if (which === "new") {
        if (!isOfficer(i, s)) return { body: reply("Only officers can create raids.") };
        const { tz } = await formTz(d, i.member.user.id, s);
        const input = readForm(i, s.keepHours, tz, nowMs);
        return formDone(async () => {
          const r = await R.createRaid(d, guildId, i.member!.user.id, { ...input, creatorName: name(i) });
          return `✅ Created <#${r.chatId}>.\n**Starts:** ${when(r.startTs, s, tz)}\n`
            + `Voice opens ${s.leadMin} min before and pings everyone signed up. Both channels are deleted <t:${C.endTs(r)}:F>.`;
        });
      }
      const r = /^\d+$/.test(which) ? await d.store.get(Number(which)) : null;
      if (!r || r.state === "done") return { body: reply("This raid is over.") };
      if (!isOfficer(i, s, r.creatorId)) return { body: reply("Only officers (or whoever made the raid) can edit it.") };
      const { tz } = await formTz(d, i.member.user.id, s);
      const input = readForm(i, r.keepHours, tz, nowMs);
      return formDone(async () => {
        const f = await R.editRaid(d, r, { ...input, note: r.note });   // the note is edited on the website
        return `✅ Saved.\n**Starts:** ${when(f.startTs, s, tz)}\nChannels are deleted <t:${C.endTs(f)}:F>.`;
      });
    }

    if (i.type === T.COMPONENT && cid.startsWith("rbc:")) {
      const uid = i.member.user.id, v = i.data?.values?.[0] ?? "";
      if (cid.startsWith("rbc:add:")) {
        return C.specByLabel(v) ? { body: { type: 9, data: R.charNameModal(v) } } : { body: reply("Pick a spec from the list.") };
      }
      if (cid === "rbc:main") await d.store.setMain(guildId, uid, v);
      else if (cid === "rbc:del") await d.store.deleteChar(guildId, uid, v);
      return { body: { type: 7, data: R.charsPanel(await d.store.chars(guildId, uid), await R.icons(d)) } };
    }
    if (i.type === T.COMPONENT && cid.startsWith("rbs:")) {
      const [, raidStr, ...rest] = cid.split(":");
      const spec = rest.join(":");
      if (!C.specByLabel(spec)) return { body: reply("Pick a spec from the list.") };
      return { body: { type: 9, data: R.charNameModal(spec, Number(raidStr), C.charName(name(i)) ?? undefined) } };
    }
    if (i.type !== T.COMPONENT || !cid.startsWith("rb:")) return { body: reply("I don't know that button.") };
    if (cid === "rb:new") {
      if (!isOfficer(i, s)) return { body: reply("Only officers can create raids.") };
      const { tz, own } = await formTz(d, i.member.user.id, s);
      return { body: { type: 9, data: R.raidModal(s, nowMs, tz, own) } };
    }
    const [, idStr, action, arg] = cid.split(":");
    const r = await d.store.get(Number(idStr));
    if (!r || r.state === "done" || r.guildId !== guildId) return { body: reply("This raid is over.") };
    const uid = i.member.user.id;
    const prev = await d.store.signup(r.id, uid);

    if (C.isRole(action)) {
      const cls = C.specsFor(action).some((sp) => sp.label === prev?.cls) ? prev!.cls : null;
      const chars = await d.store.chars(guildId, uid);
      return { body: reply(`${C.ROLE_ICON[action]} **${C.ROLES[action]}** for **${r.title}** - which ${
        chars.some((c) => C.specByLabel(c.spec)?.role === action) ? "character or spec" : "spec"}?`,
        { components: R.specSelect(r.id, action, { cls, char: cls ? prev?.char ?? null : null }, await R.icons(d), chars) }) };
    }
    if (action === "chars") {
      return { body: reply("", R.charsPanel(await d.store.chars(guildId, uid), await R.icons(d))) };
    }
    if (action === "pick" || action === "main") {             // "main": the button's old name, on posts not yet redrawn
      const chars = await d.store.chars(guildId, uid);
      if (!chars.length) {
        const p = R.charsPanel(chars, await R.icons(d));
        return { body: reply(`👤 **No characters saved yet.** Add one below, then press **👤 Select char** again.\n\n${p.content}`,
                             { components: p.components }) };
      }
      return { body: reply(`👤 Which character for **${r.title}**?`,
                           { components: R.charPicker(r.id, chars, prev?.char ?? null, await R.icons(d)) }) };
    }
    if (action === "pickc") {
      const ch = (await d.store.chars(guildId, uid)).find((c) => c.name === i.data?.values?.[0]);
      const sp = ch && C.specByLabel(ch.spec);
      if (!ch || !sp) return { body: reply("That character isn't saved any more - press 👤 Select char again.") };
      await d.store.setSignup(r.id, { userId: uid, name: name(i), role: sp.role, cls: sp.label, char: ch.name,
                                      status: prev?.status === "late" ? "late" : "in" }, d.nowS());
      const ic = C.specIcon(sp.label, await R.icons(d));
      return { body: update(`✅ Signed up for **${r.title}** as ${ic ? ic + " " : ""}**${ch.name}** - ${sp.label} (${C.ROLES[sp.role]}).`
                              + await benchNote(d, r.id, uid),
                            R.saveCharRow(r.id, null)),
               after: () => R.refreshSignup(d, r.id) };
    }
    if (action === "cls") {
      const v = i.data?.values?.[0] ?? "";
      const ch = v.startsWith("c:") ? (await d.store.chars(guildId, uid)).find((c) => c.name === v.slice(2)) : undefined;
      const cls = ch ? ch.spec : v;
      if (!C.isRole(arg) || !C.specsFor(arg).some((sp) => sp.label === cls)) return { body: reply("Pick a spec from the list.") };
      const status = prev?.status === "late" ? "late" : "in";          // changing spec keeps "late"
      await d.store.setSignup(r.id, { userId: uid, name: name(i), role: arg, cls, char: ch?.name ?? null, status }, d.nowS());
      const ic = C.specIcon(cls, await R.icons(d));
      const as = ch ? `**${ch.name}** - ${cls}` : `**${cls}**`;
      const offer = !ch && !(await d.store.chars(guildId, uid)).some((c) => c.spec === cls);
      return { body: update(`✅ You're signed up for **${r.title}** as ${ic ? ic + " " : ""}${as} (${C.ROLES[arg]}).`
                              + await benchNote(d, r.id, uid)
                              + (offer ? "\n-# Save it as a character to sign up in one click next time." : ""),
                            R.saveCharRow(r.id, offer ? cls : null)),
               after: () => R.refreshSignup(d, r.id) };
    }
    if (action === "late") {
      if (!prev?.role) return { body: reply("Sign up with your role first (Tank / Healer / Melee / Ranged), then press Late.") };
      const status = prev.status === "late" ? "in" : "late";           // pressing it again: on time after all
      await d.store.setSignup(r.id, { ...prev, name: name(i), status }, d.nowS());
      return { body: reply(status === "late" ? "⏰ Marked late - you keep your spot." : "👍 On time after all."),
               after: () => R.refreshSignup(d, r.id) };
    }
    if (action === "tent" || action === "absent") {
      const status = action === "tent" ? "tentative" : "absent";
      await d.store.setSignup(r.id, { userId: uid, name: name(i), role: prev?.role ?? null, cls: prev?.cls ?? null, status },
                              d.nowS());
      return { body: reply(status === "tentative" ? "🪑 You're on the bench. Sign up with your role again to get back in line."
                                                  : "✖️ Marked absent."),
               after: () => R.refreshSignup(d, r.id) };
    }

    if (!isOfficer(i, s, r.creatorId)) return { body: reply("Only officers (or whoever made the raid) can do that.") };
    if (action === "manage") return { body: reply("Raid settings (officers and the raid's creator):", { components: R.manageComponents(r) }) };
    if (action === "repeat" || action === "skip") {
      const v = i.data?.values?.[0];
      const f = action === "repeat"
        ? await R.setRepeat(d, r, C.isRepeat(v) ? v : "none")
        : await R.setRepeat(d, r, r.repeat, !r.skipNext);
      const note = f.repeat === "none" ? "Not repeating."
        : `🔁 ${C.REPEAT_LABEL[f.repeat]}. ${f.skipNext ? "Next week is skipped - the one after is posted instead."
          : "Next week's is posted when this one ends."}`;
      return { body: update(`Raid settings (officers and the raid's creator):\n-# ${note}`, R.manageComponents(f)) };
    }
    if (action === "bench") {
      const su = r.signups.find((x) => x.userId === i.data?.values?.[0]);
      if (!su || !C.isIn(su.status)) return { body: update("They aren't signed up any more.", R.manageComponents(r)) };
      const was = !!su.bench;
      const f = await R.setBench(d, r, su.userId, !was);
      const why = was ? C.benchReason(f, su.userId) : null;
      return { body: update(`Raid settings (officers and the raid's creator):\n-# ${was
        ? `↩️ **${C.who(su)}** is back in line${why ? ` - still on the bench: ${why}` : ""}.`
        : `🪑 **${C.who(su)}** is on the bench. The next in line takes the spot.`}`, R.manageComponents(f)) };
    }
    const people = (f: C.Raid, note?: string) =>
      update(`👥 **${f.title}** - add someone, or take someone off the raid:${note ? `\n-# ${note}` : ""}`, R.peopleComponents(f));
    if (action === "back") return { body: update("Raid settings (officers and the raid's creator):", R.manageComponents(r)) };
    if (action === "people") return { body: people(r) };
    if (action === "addu") {
      const tid = i.data?.values?.[0] ?? "", u = i.data?.resolved?.users?.[tid];
      if (!/^\d+$/.test(tid)) return { body: people(r, "Pick someone from the list.") };
      if (u?.bot) return { body: people(r, "That's a bot - pick a person.") };
      const nm = C.plain(i.data?.resolved?.members?.[tid]?.nick || u?.global_name || u?.username || "") || "them";
      const cur = r.signups.find((x) => x.userId === tid);
      return { body: update(`➕ Sign up **${nm}** for **${r.title}** as...`
        + (cur ? `\n-# Already on the list${cur.cls ? ` as ${cur.cls}` : ""}${C.isIn(cur.status) ? "" : ` (${cur.status === "absent"
          ? "absent" : "on the bench"})`} - picking here changes it.` : ""),
        R.addAsComponents(r, tid, await d.store.chars(guildId, tid), await R.icons(d))) };
    }
    if (action === "addas") {
      const tid = arg ?? "", v = i.data?.values?.[0] ?? "";
      if (!/^\d+$/.test(tid)) return { body: reply("I don't know that button.") };
      const ch = v.startsWith("c:") ? (await d.store.chars(guildId, tid)).find((c) => c.name === v.slice(2)) : undefined;
      const sp = C.specByLabel(ch ? ch.spec : v);
      if (!sp) return { body: reply("Pick a spec from the list.") };
      const m = await d.discord.member(guildId, tid).catch((e) => { if (gone(e)) return null; throw e; });
      if (!m) return { body: people(r, "They aren't in this server any more.") };
      const f = await R.addSignup(d, r, { userId: tid, name: memberName(m), cls: sp.label, char: ch?.name });
      const su = f.signups.find((x) => x.userId === tid)!, why = C.benchReason(f, tid);
      return { body: people(f, `✅ **${C.who(su)}** is signed up as ${sp.label} (${C.ROLES[sp.role]})`
        + (why ? ` - on the bench for now: ${why.replace("put you", "put them")}.` : ".")) };
    }
    if (action === "kick") {
      const su = r.signups.find((x) => x.userId === i.data?.values?.[0]);
      if (!su) return { body: people(r, "They aren't signed up any more.") };
      const f = await R.removeSignup(d, r, su.userId);
      return { body: people(f, `🗑️ **${C.who(su)}** is off the raid. They can sign up again themselves.`) };
    }
    if (action === "edit") {
      const { tz, own } = await formTz(d, uid, s);
      return { body: { type: 9, data: R.raidModal(s, nowMs, tz, own, r) } };
    }
    if (action === "extend") {
      return later(update("⏳ Extending…"), async () => {
        const f = await R.extendRaid(d, r, 2);
        return `⏳ Channels now stay until <t:${C.endTs(f)}:F> (<t:${C.endTs(f)}:R>).`;
      });
    }
    if (action === "opennow") {
      return later(update("🔊 Opening voice…"), async () =>
        (await R.openVoice(d, r.id)) ? "🔊 Voice is open and everyone signed up was pinged." : "Voice was already open.");
    }
    if (action === "end") {
      return later(update("🏁 Ending the raid…"), async () => {
        await R.endRaid(d, r.id);
        return "🏁 Raid ended - its channels are deleted.";
      });
    }
    return { body: reply("I don't know that button.") };
  } catch (e) {
    if (e instanceof UserError) return { body: reply(e.message) };
    throw e;
  }
}
