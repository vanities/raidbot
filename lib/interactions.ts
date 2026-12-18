// Every button press, dropdown pick and form submit Discord sends us. Returns the immediate reply (Discord wants one
// within 3 seconds) and, for slow work like making channels, a job to finish after replying.
import * as C from "./core";
import { UserError } from "./core";
import { PERM } from "./discord";
import * as R from "./raids";

const EPH = 64;   // only the person who clicked sees the reply
export const T = { PING: 1, COMPONENT: 3, MODAL: 5 } as const;
const reply = (content: string, extra: object = {}) => ({ type: 4, data: { content, flags: EPH, ...extra } });
const update = (content: string, components: object[] = []) => ({ type: 7, data: { content, components } });

export type Interaction = {
  type: number; token: string; guild_id?: string;
  member?: { permissions?: string; roles?: string[]; nick?: string | null;
             user: { id: string; username: string; global_name?: string | null } };
  data?: { custom_id?: string; values?: string[]; components?: unknown[] };
};
export type Result = { body: object; after?: () => Promise<void> };

const name = (i: Interaction) => i.member?.nick || i.member?.user.global_name || i.member?.user.username || "someone";

export function isOfficer(i: Interaction, s: C.Settings, creatorId?: string) {
  const p = BigInt(i.member?.permissions ?? "0");
  if (p & (PERM.ADMIN | PERM.MANAGE_GUILD | PERM.MANAGE_EVENTS)) return true;
  if (creatorId && i.member?.user.id === creatorId) return true;
  return !!s.officerRole && !!i.member?.roles?.includes(s.officerRole);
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

function readForm(i: Interaction, s: C.Settings, nowMs: number): R.RaidInput {
  const v = formValues(i.data?.components);
  const title = (v.title ?? "").trim().slice(0, 80);
  if (!title) throw new UserError("Give the raid a name.");
  const keepHours = Number(v.keep);
  if (!(keepHours >= 0.5 && keepHours <= 24)) throw new UserError("Pick how long to keep the channels.");
  return { title, startTs: C.startFrom(v.day ?? "", v.time ?? "", s, nowMs), keepHours, note: (v.note ?? "").trim().slice(0, 400) };
}

const when = (ts: number, s: C.Settings) =>
  `<t:${ts}:F> your time = **${new Date(ts * 1000).toLocaleString("en-US", { timeZone: s.tz, weekday: "short",
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}** server time`;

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

  try {
    if (i.type === T.MODAL) {
      if (cid === "rbm:new") {
        if (!isOfficer(i, s)) return { body: reply("Only officers can create raids.") };
        const input = readForm(i, s, nowMs);
        return later({ type: 5, data: { flags: EPH } }, async () => {
          const r = await R.createRaid(d, guildId, i.member!.user.id, input);
          return `✅ Created <#${r.chatId}>.\n**Starts:** ${when(r.startTs, s)}\n`
            + `Voice opens ${s.leadMin} min before and pings everyone signed up. Both channels are deleted <t:${C.endTs(r)}:F>.`;
        });
      }
      const m = cid.match(/^rbm:(\d+)$/);
      const r = m && await d.store.get(Number(m[1]));
      if (!r || r.state === "done") return { body: reply("This raid is over.") };
      if (!isOfficer(i, s, r.creatorId)) return { body: reply("Only officers (or whoever made the raid) can edit it.") };
      const input = readForm(i, s, nowMs);
      return later({ type: 5, data: { flags: EPH } }, async () => {
        const f = await R.editRaid(d, r, input);
        return `✅ Saved.\n**Starts:** ${when(f.startTs, s)}\nChannels are deleted <t:${C.endTs(f)}:F>.`;
      });
    }

    if (i.type !== T.COMPONENT || !cid.startsWith("rb:")) return { body: reply("I don't know that button.") };
    if (cid === "rb:new") {
      if (!isOfficer(i, s)) return { body: reply("Only officers can create raids.") };
      return { body: { type: 9, data: R.raidModal(s, nowMs) } };
    }
    const [, idStr, action, arg] = cid.split(":");
    const r = await d.store.get(Number(idStr));
    if (!r || r.state === "done" || r.guildId !== guildId) return { body: reply("This raid is over.") };
    const uid = i.member.user.id;
    const prev = await d.store.signup(r.id, uid);

    if (C.isRole(action)) {
      const cls = prev?.cls && C.CLASSES[action].includes(prev.cls) ? prev.cls : null;
      return { body: reply(`${C.ROLE_ICON[action]} **${C.ROLES[action]}** for **${r.title}** - which class?`,
                           { components: R.classSelect(r.id, action, cls) }) };
    }
    if (action === "cls") {
      const cls = i.data?.values?.[0] ?? "";
      if (!C.isRole(arg) || !C.CLASSES[arg].includes(cls)) return { body: reply("Pick a class from the list.") };
      await d.store.setSignup(r.id, { userId: uid, name: name(i), role: arg, cls, status: "in" }, d.nowS());
      return { body: update(`✅ You're signed up for **${r.title}** as **${cls}** (${C.ROLES[arg]}).`),
               after: () => R.refreshSignup(d, r.id) };
    }
    if (action === "tent" || action === "absent") {
      const status = action === "tent" ? "tentative" : "absent";
      await d.store.setSignup(r.id, { userId: uid, name: name(i), role: prev?.role ?? null, cls: prev?.cls ?? null, status },
                              d.nowS());
      return { body: reply(status === "tentative" ? "❔ Marked tentative." : "✖️ Marked absent."),
               after: () => R.refreshSignup(d, r.id) };
    }

    if (!isOfficer(i, s, r.creatorId)) return { body: reply("Only officers (or whoever made the raid) can do that.") };
    if (action === "manage") return { body: reply("Officer options:", { components: R.manageComponents(r) }) };
    if (action === "edit") return { body: { type: 9, data: R.raidModal(s, nowMs, r) } };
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
