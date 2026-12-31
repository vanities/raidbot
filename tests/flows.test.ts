// The whole thing with a fake Discord: form -> channel + sign-up -> buttons -> timer opens voice -> timer cleans up.
import { DateTime } from "luxon";
import { beforeEach, describe, expect, it } from "vitest";
import * as C from "@/lib/core";
import { Discord, DiscordError, findMember, type Channel } from "@/lib/discord";
import { formValues, handle, type Interaction } from "@/lib/interactions";
import * as R from "@/lib/raids";
import { FakeScheduler } from "@/lib/schedule";
import { MemStore } from "@/lib/store";

const TZ = "America/Chicago";
const G = "900";

class FakeDiscord {
  channelsList: Channel[] = [{ id: "1", name: "general", type: 0 }];
  messages = new Map<string, { channel: string; body: Record<string, unknown> }>();
  calls: string[] = [];
  followups: string[] = [];
  failCreate = false;
  private n = 100;
  async channels() { return this.channelsList; }
  async createChannel(_g: string, b: { name: string; type: number; parent_id?: string }) {
    if (this.failCreate) throw new DiscordError(403, '{"code":50013}', "POST channels");
    const c = { id: String(this.n++), name: b.name, type: b.type, parent_id: b.parent_id };
    this.channelsList.push(c);
    this.calls.push(`create ${b.type} ${b.name}`);
    return c;
  }
  async renameChannel(id: string, name: string) {
    const c = this.channelsList.find((x) => x.id === id);
    if (c) c.name = name;
    this.calls.push(`rename ${id} ${name}`);
  }
  async deleteChannel(id: string) {
    if (!this.channelsList.some((c) => c.id === id)) throw new DiscordError(404, "", "DELETE");
    this.channelsList = this.channelsList.filter((c) => c.id !== id);
    this.calls.push(`delete ${id}`);
  }
  async send(channel: string, body: Record<string, unknown>) {
    const id = String(this.n++);
    this.messages.set(id, { channel, body });
    return { id, channel_id: channel };
  }
  async edit(_c: string, id: string, body: Record<string, unknown>) {
    const m = this.messages.get(id);
    if (!m) throw new DiscordError(404, "", "PATCH");
    m.body = { ...m.body, ...body };
    return { id, channel_id: m.channel };
  }
  async deleteMessage(_c: string, id: string) { this.messages.delete(id); }
  async pin() {}
  events = new Map<string, Record<string, unknown>>();
  async createEvent(_g: string, body: Record<string, unknown>) {
    const id = `ev${this.n++}`; this.events.set(id, body); this.calls.push(`event+ ${body.name}`); return { id };
  }
  async editEvent(_g: string, id: string, body: Record<string, unknown>) {
    if (!this.events.has(id)) throw new DiscordError(404, "", "PATCH event");
    this.events.set(id, { ...this.events.get(id), ...body });
  }
  async deleteEvent(_g: string, id: string) { this.events.delete(id); this.calls.push(`event- ${id}`); }
  emojis: { id: string; name: string }[] = [];
  async appEmojis() { return this.emojis; }
  async followup(_t: string, body: { content: string }) { this.followups.push(body.content); }
  whispers: string[] = [];
  async whisper(_t: string, content: string) { this.whispers.push(content); }
  left = new Set<string>();
  async member(_g: string, id: string) {
    if (this.left.has(id)) throw new DiscordError(404, '{"code":10007}', "GET member");
    return { nick: null, user: { id, username: `user${id}`, global_name: `User ${id}` } };
  }
  sent(channel: string) { return [...this.messages.values()].filter((m) => m.channel === channel).map((m) => m.body); }
}

let now = DateTime.fromObject({ year: 2026, month: 12, day: 18, hour: 15 }, { zone: TZ }).toSeconds();
let store: MemStore, discord: FakeDiscord, sched: FakeScheduler, d: R.Deps;

const member = (id: string, perms = "0", roles: string[] = []) =>
  ({ permissions: perms, roles, nick: null, user: { id, username: `user${id}`, global_name: `User ${id}` } });
const MANAGE_EVENTS = String(1n << 33n);
const press = (custom_id: string, who = member("1"), values?: string[]): Interaction =>
  ({ type: 3, token: "tok", guild_id: G, member: who, data: { custom_id, ...(values ? { values } : {}) } });
// tests write the start as "20:00"; the form sends "8:00" + "PM"
const submit = (custom_id: string, { time, ...v }: Record<string, string>, who = member("42", MANAGE_EVENTS)): Interaction => {
  if (time && /^\d\d:\d\d$/.test(time)) { const t = C.split12(time); v.time = t.clock; v.ampm = t.ampm; }
  else if (time) v.time = time;
  return {
  type: 5, token: "tok", guild_id: G, member: who,
  data: { custom_id, components: Object.entries(v).map(([k, val]) => ({ type: 18, component:
    ["inst", "day", "time", "ampm"].includes(k) ? { type: 3, custom_id: k, values: [val] } : { type: 4, custom_id: k, value: val } })) },
  };
};
async function run(i: Interaction) {
  const r = await handle(i, d);
  if (r.after) await r.after();
  return r.body as { type: number; data: Record<string, unknown> };
}

beforeEach(async () => {
  now = DateTime.fromObject({ year: 2026, month: 12, day: 18, hour: 15 }, { zone: TZ }).toSeconds();
  store = new MemStore();
  discord = new FakeDiscord();
  sched = new FakeScheduler();
  d = { store, discord: discord as unknown as Discord, scheduler: sched, nowS: () => now };
  await store.saveSettings(G, C.normalize({ tz: TZ, defaultSize: 2, confirm: true }));
});

async function createHyjal() {
  const body = await run(submit("rbm:new", { title: "Hyjal Summit", day: "2026-12-19", time: "20:00" }));
  expect(body.type).toBe(5);                                   // "thinking…", then the follow-up
  return (await store.active(G))[0];
}

describe("creating a raid", () => {
  it("only officers get the form, and it names the time zone", async () => {
    expect((await run(press("rb:new"))).data.content).toMatch(/Only officers/);
    const form = await run(press("rb:new", member("2", MANAGE_EVENTS)));      // the button opens the form directly
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe("rbm:new");
    const json = JSON.stringify(form.data);
    expect(form.data.components).toHaveLength(5);                              // Discord's limit
    expect(json).not.toContain('"custom_id":"keep"');                          // no delete-after field: always 8h
    expect(json).toContain('"value":"Upper Blackrock Spire"');
    expect(json).toContain('"value":"Shaper\'s Terrace"');
    expect(json).not.toContain("Deadmines");                                      // 50+ only
    expect(json).toContain('"value":"World tour"');
    expect(json).toContain('"value":"Weekly dungeon run"');
    expect(json).toContain('"value":"2026-12-18","label":"Today, Fri Dec 18","default":true');   // 8pm is still ahead
    expect(json).toContain('"value":"8:00","label":"8:00","default":true');
    expect(json).toContain('"value":"PM","label":"PM"');
    const hints = (form.data.components as { description?: string }[]).map((c) => c.description ?? "");
    expect(hints[1]).toBe('"Hyjal Summit" → #hyjal-summit-dec-19 (lowercase, spaces → dashes) + 🔊 Hyjal Summit');
    expect(hints[2]).toBe("Server time: Central Standard Time (CST) - it's 3:00 PM Fri");
    expect(hints[3]).toContain("Log in to the website once");
    expect(hints[4]).toBe("Channels are deleted 8h after the start. Post notes in the raid's channel.");
    // an instance with no name: named after the instance
    await run(submit("rbm:new", { inst: "Upper Blackrock Spire", title: "", day: "2026-12-19", time: "21:00" }));
    expect((await store.active(G)).map((x) => x.title)).toContain("Upper Blackrock Spire");
    // a typed name wins over the instance
    await run(submit("rbm:new", { inst: "Dire Maul East", title: "DM:E gold farm", day: "2026-12-19", time: "21:00" }));
    expect((await store.active(G)).map((x) => x.title)).toContain("DM:E gold farm");
    // neither: refused
    expect((await run(submit("rbm:new", { title: "", day: "2026-12-19", time: "21:00" }))).data.content).toMatch(/instance or type a name/);
    for (const h of hints) expect(h.length).toBeLessThanOrEqual(100);      // Discord cuts hints at 100
    // limited to the raid-manager roles: Manage Events alone no longer works, the roles and admins do
    await store.saveSettings(G, C.normalize({ tz: TZ, officerRoles: ["777", "888"], allowManageEvents: false }));
    const allowed = async (m: ReturnType<typeof member>) => !/Only officers/.test(String((await run(press("rb:new", m))).data.content));
    expect(await allowed(member("3", "0", ["777"]))).toBe(true);
    expect(await allowed(member("4", "0", ["888", "1"]))).toBe(true);
    expect(await allowed(member("5", MANAGE_EVENTS))).toBe(false);
    expect(await allowed(member("6", String(1n << 3n)))).toBe(true);                             // admin
  });

  it("makes a channel with the sign-up in it and books the timer", async () => {
    const r = await createHyjal();
    expect(r.title).toBe("Hyjal Summit");
    expect(r.size).toBe(2);
    expect(r.keepHours).toBe(8);                                  // the default: 8h after the start
    expect(DateTime.fromSeconds(r.startTs).setZone(TZ).toFormat("ccc HH:mm")).toBe("Sat 20:00");
    expect(discord.calls).toEqual(["create 4 Raids", "create 0 hyjal-summit-dec-19", "event+ Hyjal Summit"]);
    const post = discord.sent(r.chatId!)[0];
    expect(JSON.stringify(post.components)).toContain(`rb:${r.id}:tank`);
    expect(sched.jobs).toEqual([{ raidId: r.id, action: "open", at: r.startTs - 900, v: 0 },
                                { raidId: r.id, action: "end", at: r.startTs + 8 * 3600, v: 0 }]);
    expect(discord.followups.at(-1)).toMatch(/Created <#\d+>/);
    expect(discord.followups.at(-1)).toContain("(<t:");
    expect(discord.followups.at(-1)).toContain("· Server: Sat Dec 19, 8:00 PM CST");
    expect(discord.followups.at(-1)).toContain("You picked **Sat, Dec 19, 8:00 PM CST**.");
    // with a category picked on the website, it's used (no new category)
    discord.channelsList.push({ id: "77", name: "Raid", type: 4 });
    await store.saveSettings(G, C.normalize({ ...(await store.settings(G)), categoryId: "77" }));
    discord.calls = [];
    await run(submit("rbm:new", { title: "Onyxia", day: "2026-12-19", time: "21:00" }));
    expect(discord.calls).toEqual(["create 0 onyxia-dec-19", "event+ Onyxia"]);
    expect(discord.channelsList.find((c) => c.name === "onyxia-dec-19")?.parent_id).toBe("77");
  });

  it("an officer who logged in to the website picks in their own time zone", async () => {
    await store.setUserTz("42", "America/New_York");
    const form = JSON.stringify((await run(press("rb:new", member("42", MANAGE_EVENTS)))).data);
    expect(form).toContain("Your time: Eastern Standard Time (EST) - it's 4:00 PM Fri");
    expect(form).toContain('"value":"9:00","label":"9:00","default":true');     // 8pm server = 9pm for them
    await run(submit("rbm:new", { title: "Hyjal", day: "2026-12-19", time: "21:00" }));   // 9pm Eastern
    const r = (await store.active(G))[0];
    expect(DateTime.fromSeconds(r.startTs).setZone(TZ).toFormat("ccc HH:mm")).toBe("Sat 20:00");    // = 8pm Central
    expect(discord.followups.at(-1)).toContain("Server: Sat Dec 19, 8:00 PM CST");
    expect(discord.followups.at(-1)).toContain("You picked **Sat, Dec 19, 9:00 PM EST** (your time zone)");
    // editing shows the raid's current time in their zone
    const edit = JSON.stringify((await run(press(`rb:${r.id}:edit`, member("42")))).data);
    expect(edit).toContain('"value":"2026-12-19","label":"Tomorrow, Sat Dec 19","default":true');
    expect(edit).toContain('"value":"9:00","label":"9:00","default":true');
  });

  it("refuses a time that already passed, and explains missing permissions", async () => {
    const body = await run(submit("rbm:new", { title: "x", day: "2026-12-18", time: "14:00" }));
    expect(body.data.content).toMatch(/already passed/);
    discord.failCreate = true;
    await run(submit("rbm:new", { title: "x", day: "2026-12-19", time: "20:00" }));
    expect(discord.followups.at(-1)).toMatch(/missing permissions/);
    expect(await store.active(G)).toEqual([]);                 // nothing half-made left behind
  });

  it("with confirmations off (the default) the form just closes; only problems are shown", async () => {
    expect(C.DEFAULTS.confirm).toBe(false);
    await store.saveSettings(G, C.normalize({ tz: TZ }));
    const body = await run(submit("rbm:new", { inst: "Blackmaw Hold", title: "", day: "2026-12-19", time: "20:00" }));
    expect(body.type).toBe(6);                                   // just closes the form
    expect(discord.followups).toEqual([]);
    expect(discord.whispers).toEqual([]);
    expect((await store.active(G))[0].title).toBe("Blackmaw Hold");
    // the form's own mistakes still answer right away
    expect((await run(submit("rbm:new", { title: "x", day: "2026-12-18", time: "14:00" }))).data.content).toMatch(/already passed/);
    // and a failure while creating comes as a message only the officer sees
    discord.failCreate = true;
    await run(submit("rbm:new", { title: "y", day: "2026-12-19", time: "20:00" }));
    expect(discord.whispers.at(-1)).toMatch(/missing permissions/);
    expect(discord.followups).toEqual([]);                     // the panel message isn't touched
  });
});

describe("signing up", () => {
  it("role -> spec (with its icon) -> on the post; bench past the size; tentative keeps the spec", async () => {
    discord.emojis = [{ id: "901", name: "rb_holy_priest" }, { id: "902", name: "rb_fire_mage" }, { id: "5", name: "other" }];
    R.resetIconCache();
    const r = await createHyjal();
    const ask = await run(press(`rb:${r.id}:heal`));
    expect(ask.data.content).toContain("which spec?");
    const opts = JSON.stringify(ask.data.components);
    expect(opts).toContain('"label":"Holy Priest","value":"Holy Priest","default":false,"emoji":{"id":"901","name":"rb_holy_priest"}');
    expect(opts).toContain('"label":"Restoration Shaman","value":"Restoration Shaman","default":false}');   // no icon uploaded: still offered
    expect(opts).not.toContain("Fire Mage");                                     // healer specs only
    const melee = JSON.stringify((await run(press(`rb:${r.id}:melee`))).data.components);
    expect(melee).toContain("Combat Rogue");
    expect(melee).not.toContain("Fire Mage");
    const done = await run(press(`rb:${r.id}:cls:heal`, member("1"), ["Holy Priest"]));
    expect(done.data.content).toContain("as <:rb_holy_priest:901> **Holy Priest** (Healer)");
    await run(press(`rb:${r.id}:cls:ranged`, member("2"), ["Fire Mage"]));
    await run(press(`rb:${r.id}:cls:melee`, member("3"), ["Combat Rogue"]));
    const post = discord.messages.get(r.messageId!)!.body as { embeds: { description: string; fields: { name: string; value: string }[] }[] };
    expect(post.embeds[0].description).toContain("👥 **2/2** (+1)");
    expect(post.embeds[0].fields.find((f) => f.name === "💚 Healer (1)")?.value).toBe("<:rb_holy_priest:901> `1` **User 1**");
    expect(post.embeds[0].fields.find((f) => f.name === "🪑 Bench (1)")?.value).toBe("🗡️ `3` **User 3** Combat Rogue");
    // a spec that doesn't fit the role is refused
    expect((await run(press(`rb:${r.id}:cls:tank`, member("4"), ["Fire Mage"]))).data.content).toMatch(/Pick a spec/);
    await run(press(`rb:${r.id}:tent`, member("1")));
    expect(await store.signup(r.id, "1")).toMatchObject({ status: "tentative", cls: "Holy Priest", name: "User 1" });
    // picking the role again pre-selects their spec
    expect(JSON.stringify((await run(press(`rb:${r.id}:heal`, member("1")))).data.components))
      .toContain('"label":"Holy Priest","value":"Holy Priest","default":true');
    discord.emojis = []; R.resetIconCache();
  });
});

describe("roster extras", () => {
  it("role quotas bench the extras; Late keeps your spot and shows on the post", async () => {
    await store.saveSettings(G, C.normalize({ tz: TZ, defaultSize: 10, quotas: { tank: 1, heal: 2 }, confirm: true }));
    const r = await createHyjal();
    expect(r.quotas).toEqual({ tank: 1, heal: 2 });                       // new raids start with the server's quotas
    await run(press(`rb:${r.id}:cls:tank`, member("1"), ["Protection Warrior"]));
    await run(press(`rb:${r.id}:cls:tank`, member("2"), ["Feral (Bear) Druid"]));   // 2nd tank: over the quota
    await run(press(`rb:${r.id}:cls:melee`, member("3"), ["Fury Warrior"]));
    const embed = () => (discord.messages.get(r.messageId!)!.body as { embeds: { description: string; fields: { name: string; value: string }[] }[] }).embeds[0];
    expect(embed().fields.find((f) => f.name === "🛡️ Tank (1/1)")?.value).toContain("**User 1**");
    expect(embed().fields.find((f) => f.name === "🪑 Bench (1)")?.value).toContain("**User 2**");
    expect(embed().fields.find((f) => f.name === "💚 Healer (0/2)")).toBeTruthy();
    // Late: needs a role first; keeps the spot; pressing again = on time
    expect((await run(press(`rb:${r.id}:late`, member("9")))).data.content).toMatch(/role first/);
    expect((await run(press(`rb:${r.id}:late`, member("1")))).data.content).toMatch(/Marked late/);
    expect(embed().fields.find((f) => f.name === "🛡️ Tank (1/1)")?.value).toBe("`1` **User 1** ⏰");
    await run(press(`rb:${r.id}:cls:tank`, member("1"), ["Protection Warrior"]));      // changing spec keeps "late"
    expect((await store.signup(r.id, "1"))!.status).toBe("late");
    expect((await run(press(`rb:${r.id}:late`, member("1")))).data.content).toMatch(/On time/);
    expect(embed().fields.find((f) => f.name === "🛡️ Tank (1/1)")?.value).toBe("`1` **User 1**");
    expect(C.pingIds((await store.get(r.id))!)).toContain("1");
  });

  it("+2h keeps the channels longer; the Scheduled Event follows the raid and is removed at the end", async () => {
    const r = await createHyjal();
    expect(r.eventId).toBeTruthy();
    const ev = discord.events.get(r.eventId!)!;
    expect(ev).toMatchObject({ name: "Hyjal Summit", entity_type: 3, privacy_level: 2 });
    expect(ev.scheduled_start_time).toBe(new Date(r.startTs * 1000).toISOString());
    expect(String((ev.entity_metadata as { location: string }).location)).toBe("Sign up: #hyjal-summit-dec-19");
    const ext = await run(press(`rb:${r.id}:extend`, member("42")));
    expect(ext.type).toBe(7);
    const f = (await store.get(r.id))!;
    expect(f.keepHours).toBe(10);
    expect(discord.events.get(r.eventId!)!.scheduled_end_time).toBe(new Date((r.startTs + 10 * 3600) * 1000).toISOString());
    expect(sched.jobs.filter((j) => j.v === 1).map((j) => j.action)).toEqual(["open", "end"]);     // re-booked
    expect((await run(press(`rb:${r.id}:extend`, member("7")))).data.content).toMatch(/Only officers/);
    now = f.startTs - 900;
    await R.openVoice(d, r.id);
    expect(discord.events.get(r.eventId!)!.status).toBe(2);                 // "live now" in Discord's Events list
    await R.endRaid(d, r.id);
    expect(discord.events.has(r.eventId!)).toBe(false);
    // an event deleted by hand is just made again on the next edit
    const r2 = await createHyjal();
    discord.events.delete(r2.eventId!);
    await R.extendRaid(d, r2, 2);
    expect((await store.get(r2.id))!.eventId).toBeNull();
  });
});

describe("saved characters", () => {
  const nameForm = (spec: string, name: string, who = member("5")): Interaction =>
    ({ type: 5, token: "tok", guild_id: G, member: who,
       data: { custom_id: `rbcm:${spec}`, components: [{ type: 18, component: { type: 4, custom_id: "name", value: name } }] } });
  const embed = (r: C.Raid) => (discord.messages.get(r.messageId!)!.body as { embeds: { fields: { name: string; value: string }[] }[] }).embeds[0];

  it("signing up with a plain spec offers to save it as a character; the sign-up then shows it", async () => {
    const r = await createHyjal();
    const done = await run(press(`rb:${r.id}:cls:ranged`, member("5"), ["Shadow Priest"]));
    expect(JSON.stringify(done.data.components)).toContain(`"custom_id":"rbs:${r.id}:Shadow Priest"`);
    const form = await run(press(`rbs:${r.id}:Shadow Priest`, member("5")));
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe(`rbcm:Shadow Priest:${r.id}`);
    expect(JSON.stringify(form.data.components)).not.toContain('"value"');        // "User 5" isn't a WoW name: no guess
    const saved = await run({ ...nameForm("Shadow Priest", "Minister"), data: { ...nameForm("Shadow Priest", "Minister").data,
      custom_id: `rbcm:Shadow Priest:${r.id}` } });
    expect(saved.type).toBe(7);
    expect(saved.data.content).toContain("**Minister** (Shadow Priest) as your ⭐ main");
    expect(await store.chars(G, "5")).toEqual([{ name: "Minister", spec: "Shadow Priest", main: true }]);
    expect((await store.signup(r.id, "5"))?.char).toBe("Minister");
    expect(embed(r).fields.find((f) => f.name.startsWith("🏹 Ranged"))?.value).toBe("`1` **Minister**");
    // once saved, the same spec doesn't offer it again
    const again = await run(press(`rb:${r.id}:cls:ranged`, member("5"), ["Shadow Priest"]));
    expect(JSON.stringify(again.data.components)).not.toContain("rbs:");
    expect(JSON.stringify(again.data.components)).toContain(`rb:${r.id}:chars`);           // My characters stays
    expect(JSON.stringify(R.signupComponents(r.id))).not.toContain(":chars");             // not on the post itself
  });

  it("add (spec, then name), first is main, alts, make main, remove; Select char signs up in one click", async () => {
    const r = await createHyjal();
    expect((await run(press(`rb:${r.id}:pick`, member("5")))).data.content).toMatch(/No characters saved yet/);
    expect(JSON.stringify((await run(press(`rb:${r.id}:pick`, member("5")))).data.components)).toContain("rbc:add:1");  // the add-character menus, right there
    const panel = await run(press(`rb:${r.id}:chars`, member("5")));
    expect(panel.data.content).toContain("No characters saved yet.");
    expect(JSON.stringify(panel.data.components)).toContain("rbc:add:1");
    // pick a spec -> the name form
    const form = await run(press("rbc:add:2", member("5"), ["Shadow Priest"]));
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe("rbcm:Shadow Priest");
    expect((await run(press("rbc:add:2", member("5"), ["Bogus Spec"]))).data.content).toMatch(/Pick a spec/);
    const saved = await run(nameForm("Shadow Priest", "  minister "));
    expect(saved.type).toBe(7);
    expect(saved.data.content).toContain("⭐ **Minister** - Shadow Priest");
    expect((await run(nameForm("Holy Paladin", "x1!"))).data.content).toMatch(/doesn't look like a character name/);
    await run(nameForm("Holy Paladin", "Lightbonk"));
    await run(nameForm("Fury Warrior", "Smashy"));
    expect((await store.chars(G, "5")).map((c) => [c.name, c.main])).toEqual([["Minister", true], ["Lightbonk", false], ["Smashy", false]]);
    // another person's characters are their own
    expect(await store.chars(G, "6")).toEqual([]);
    // 👤 Select char: every character, main first; picking one signs up as it
    const picker = await run(press(`rb:${r.id}:pick`, member("5")));
    const opts = (picker.data.components as { components: { options?: { value: string; label: string; description: string }[] }[] }[])[0].components[0].options!;
    expect(opts.map((o) => [o.label, o.description])).toEqual([["⭐ Minister", "Shadow Priest - Ranged"],
      ["Lightbonk", "Holy Paladin - Healer"], ["Smashy", "Fury Warrior - Melee"]]);
    expect((await run(press(`rb:${r.id}:pickc`, member("5"), ["Minister"]))).data.content).toContain("**Minister** - Shadow Priest (Ranged)");
    expect((await run(press(`rb:${r.id}:main`, member("5")))).data.content).toContain("Which character");   // old posts' button still works
    expect(embed(r).fields.find((f) => f.name.startsWith("🏹 Ranged"))?.value).toBe("`1` **Minister**");
    // Healer shows the healer alt first; picking it switches character and role
    const heal = JSON.stringify((await run(press(`rb:${r.id}:heal`, member("5")))).data.components);
    expect(heal).toContain('"label":"Lightbonk - Holy Paladin","value":"c:Lightbonk"');
    expect(heal).not.toContain("Minister");
    await run(press(`rb:${r.id}:cls:heal`, member("5"), ["c:Lightbonk"]));
    expect(await store.signup(r.id, "5")).toMatchObject({ role: "heal", cls: "Holy Paladin", char: "Lightbonk" });
    // a character from another role can't be smuggled in
    expect((await run(press(`rb:${r.id}:cls:tank`, member("5"), ["c:Smashy"]))).data.content).toMatch(/Pick a spec/);
    // a plain spec clears the character
    await run(press(`rb:${r.id}:cls:heal`, member("5"), ["Holy Priest"]));
    expect((await store.signup(r.id, "5"))!.char).toBeNull();
    // make main, remove (removing the main hands it to the oldest left)
    await run(press("rbc:main", member("5"), ["Smashy"]));
    expect((await store.chars(G, "5"))[0]).toMatchObject({ name: "Smashy", main: true });
    const after = await run(press("rbc:del", member("5"), ["Smashy"]));
    expect(after.data.content).not.toContain("Smashy");
    expect((await store.chars(G, "5")).filter((c) => c.main)).toHaveLength(1);
    // same name = update its spec
    await run(nameForm("Discipline Priest", "Minister"));
    expect((await store.chars(G, "5")).find((c) => c.name === "Minister")?.spec).toBe("Discipline Priest");
  });
});

describe("who can do what", () => {
  it("creator roles (Core) create and manage their own raids; only managers touch other people's", async () => {
    const OFFICER = "111", CORE = "333";
    await store.saveSettings(G, C.normalize({ tz: TZ, officerRoles: [OFFICER, CORE], managerRoles: [OFFICER],
                                              allowManageEvents: false, confirm: true }));
    const core1 = member("21", "0", [CORE]), core2 = member("22", "0", [CORE]), officer = member("23", "0", [OFFICER]);
    expect((await run(press("rb:new", core1))).type).toBe(9);                       // Core can create
    await run(submit("rbm:new", { inst: "Blackmaw Hold", title: "", day: "2026-12-19", time: "20:00" }, core1));
    const [r] = await store.active(G);
    expect(r.creatorId).toBe("21");
    expect(r.creatorName).toBe("User 21");
    // another Core member can't edit, end, repeat or open voice on it
    for (const a of ["manage", "edit", "end", "opennow", "skip"]) {
      expect((await run(press(`rb:${r.id}:${a}`, core2))).data.content).toMatch(/Only officers/);
    }
    expect((await run(press(`rb:${r.id}:repeat`, core2, ["fresh"]))).data.content).toMatch(/Only officers/);
    expect((await run(submit(`rbm:${r.id}`, { inst: "Blackmaw Hold", title: "mine now", day: "2026-12-19", time: "20:00" }, core2)))
      .data.content).toMatch(/Only officers/);
    // the creator can; so can an officer (manager)
    expect(JSON.stringify((await run(press(`rb:${r.id}:manage`, core1))).data.components)).toContain(`rb:${r.id}:end`);
    expect(JSON.stringify((await run(press(`rb:${r.id}:manage`, officer))).data.components)).toContain(`rb:${r.id}:end`);
    // a member with neither role can't create
    expect((await run(press("rb:new", member("24")))).data.content).toMatch(/Only officers/);
  });
});

describe("weekly raids", () => {
  it("officer menu turns it on; when the raid ends next week's is posted once, fresh", async () => {
    const r = await createHyjal();
    await run(press(`rb:${r.id}:cls:ranged`, member("1"), ["Fire Mage"]));
    const menu = JSON.stringify((await run(press(`rb:${r.id}:manage`, member("42")))).data.components);
    expect(menu).toContain('"value":"none","label":"Don\'t repeat","default":true');
    expect(menu).not.toContain("Skip next week");                  // only once it repeats
    const on = await run(press(`rb:${r.id}:repeat`, member("42"), ["fresh"]));
    expect(on.type).toBe(7);
    expect(on.data.content).toContain("Next week's is posted when this one ends");
    expect(JSON.stringify(on.data.components)).toContain("Skip next week");
    expect((discord.messages.get(r.messageId!)!.body as { embeds: { description: string }[] }).embeds[0].description)
      .toContain("🔁");
    // members can't change it
    expect((await run(press(`rb:${r.id}:repeat`, member("7"), ["none"]))).data.content).toMatch(/Only officers/);

    now = (await store.get(r.id))!.startTs + 8 * 3600 + 60;
    expect(await R.sweep(d)).toEqual([`ended ${r.id}`]);
    expect(await R.endRaid(d, r.id)).toBe(false);                 // a second end (timer + sweep) posts nothing more
    const next = await store.active(G);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ title: "Hyjal Summit", repeat: "fresh", size: 2, keepHours: 8, creatorId: "42" });
    expect(DateTime.fromSeconds(next[0].startTs).setZone(TZ).toFormat("ccc LLL d HH:mm")).toBe("Sat Dec 26 20:00");
    expect(next[0].signups).toEqual([]);                           // fresh: everyone signs up again
    expect(discord.channelsList.some((c) => c.name === "hyjal-summit-dec-26")).toBe(true);
    expect(sched.jobs.filter((j) => j.raidId === next[0].id).map((j) => j.action)).toEqual(["open", "end"]);
  });

  it("carries sign-ups over (not Absent), skips a week when asked, and keeps 8pm server time across DST", async () => {
    const r = await createHyjal();
    await run(press(`rb:${r.id}:cls:heal`, member("1"), ["Holy Priest"]));
    await run(press(`rb:${r.id}:cls:melee`, member("2"), ["Fury Warrior"]));
    await run(press(`rb:${r.id}:absent`, member("3")));
    await run(press(`rb:${r.id}:repeat`, member("42"), ["carry"]));
    const skip = await run(press(`rb:${r.id}:skip`, member("42")));
    expect(skip.data.content).toContain("Next week is skipped");
    await R.endRaid(d, r.id);
    const [n] = await store.active(G);
    expect(DateTime.fromSeconds(n.startTs).setZone(TZ).toFormat("LLL d HH:mm")).toBe("Jan 2 20:00");   // two weeks on
    expect(n.skipNext).toBe(false);                                // skipping is one time
    expect(n.signups.map((x) => [x.userId, x.cls, x.status])).toEqual([["1", "Holy Priest", "in"], ["2", "Fury Warrior", "in"]]);
    // turning it off: ending posts nothing
    await R.setRepeat(d, n, "none");
    await R.endRaid(d, n.id);
    expect(await store.active(G)).toEqual([]);
    // DST: a Saturday 8pm raid in early March rolls to 8pm the next Saturday (after the clocks change)
    const march = { startTs: DateTime.fromISO("2027-03-13T20:00", { zone: TZ }).toSeconds(), skipNext: false };
    const after = C.nextStart(march, await store.settings(G), march.startTs);
    expect(DateTime.fromSeconds(after).setZone(TZ).toFormat("LLL d HH:mm")).toBe("Mar 20 20:00");
    // ended very late (bot was down a week): never posts one in the past
    expect(C.nextStart(march, await store.settings(G), march.startTs + 8 * 86400)).toBeGreaterThan(march.startTs + 8 * 86400);
  });
});

describe("the timer", () => {
  it("opens voice and pings, then deletes both channels when the time's up", async () => {
    const r = await createHyjal();
    await run(press(`rb:${r.id}:cls:ranged`, member("1"), ["Fire Mage"]));
    await run(press(`rb:${r.id}:absent`, member("2")));
    const [openJob, endJob] = sched.jobs;
    now = openJob.at;
    expect(await R.runJob(d, openJob)).toBe("opened");
    expect(await R.runJob(d, openJob)).toBe("noop");             // QStash retried: no second voice channel
    const live = (await store.get(r.id))!;
    expect(live.state).toBe("live");
    const ping = discord.sent(r.chatId!).map((m) => m.content).find((c) => String(c).includes("voice is open"));
    expect(ping).toContain("<@1>");
    expect(ping).toMatch(/starts <t:\d+:t> \(<t:\d+:R>, server 8:00 PM CST\)/);
    expect(ping).not.toContain("<@2>");                          // absent isn't pinged
    now = endJob.at;
    expect(await R.runJob(d, endJob)).toBe("ended");
    expect(discord.calls).toContain(`delete ${live.voiceId}`);
    expect(discord.calls).toContain(`delete ${r.chatId}`);
    expect((await store.get(r.id))!.state).toBe("done");
    expect((await run(press(`rb:${r.id}:ranged`))).data.content).toMatch(/over/);
  });

  it("ignores jobs from before an edit, and re-books far-off ones", async () => {
    const r = await createHyjal();
    const old = sched.jobs[0];
    await run(press(`rb:${r.id}:edit`, member("42")));          // creator can edit
    await run(submit(`rbm:${r.id}`, { title: "Hyjal", day: "2026-12-20", time: "21:00" }, member("42")));
    const fresh = (await store.get(r.id))!;
    expect(fresh.schedV).toBe(1);
    expect(discord.calls).toContain(`rename ${r.chatId} hyjal-dec-20`);       // new name + new day
    expect(DateTime.fromSeconds(fresh.startTs).setZone(TZ).toFormat("ccc HH:mm")).toBe("Sun 21:00");
    now = old.at;
    expect(await R.runJob(d, old)).toBe("stale");
    const next = sched.jobs.find((j) => j.v === 1 && j.action === "open")!;
    now = next.at - 3600;
    expect(await R.runJob(d, next)).toBe("rebooked");
    expect(discord.sent(r.chatId!).some((m) => String(m.content).includes("Time changed"))).toBe(true);
  });

  it("the daily sweep catches up if the timer never came, and channels deleted by hand don't break it", async () => {
    const r = await createHyjal();
    await discord.deleteChannel(r.chatId!);                       // someone deleted the raid channel themselves
    now = r.startTs + 8 * 3600 + 60;
    expect(await R.sweep(d)).toEqual([`ended ${r.id}`]);
  });
});

describe("officer buttons", () => {
  it("only officers or the creator; end now cleans up", async () => {
    const r = await createHyjal();
    expect((await run(press(`rb:${r.id}:end`, member("5")))).data.content).toMatch(/Only officers/);
    const opts = await run(press(`rb:${r.id}:manage`, member("6", MANAGE_EVENTS)));
    expect(JSON.stringify(opts.data.components)).toContain("Open voice now");
    await run(press(`rb:${r.id}:opennow`, member("6", MANAGE_EVENTS)));
    expect((await store.get(r.id))!.state).toBe("live");
    await run(press(`rb:${r.id}:end`, member("6", MANAGE_EVENTS)));
    expect((await store.get(r.id))!.state).toBe("done");
    expect(discord.channelsList.map((c) => c.name)).toEqual(["general", "Raids"]);
  });

  it("buttons from another server's raid don't work here", async () => {
    const r = await createHyjal();
    const other = { ...press(`rb:${r.id}:ranged`), guild_id: "123" };
    expect((await run(other)).data.content).toMatch(/over/);
  });
});

describe("the bench", () => {
  it("the Bench button, being told you're benched, and officers benching someone / putting them back", async () => {
    await store.saveSettings(G, C.normalize({ tz: TZ, defaultSize: 10, quotas: { tank: 1, dps: 1 }, confirm: true }));
    const r = await createHyjal();
    const fields = () => Object.fromEntries((discord.messages.get(r.messageId!)!.body as { embeds: { fields: { name: string; value: string }[] }[] })
      .embeds[0].fields.map((f) => [f.name, f.value]));
    expect(JSON.stringify(discord.messages.get(r.messageId!)!.body)).toContain('"label":"Bench"');
    await run(press(`rb:${r.id}:cls:melee`, member("1"), ["Fury Warrior"]));
    const second = await run(press(`rb:${r.id}:cls:ranged`, member("2"), ["Fire Mage"]));       // 2nd DPS, cap is 1
    expect(second.data.content).toContain("on the bench for now** - DPS spots are full (1)");
    await run(press(`rb:${r.id}:cls:heal`, member("3"), ["Holy Priest"]));
    expect((await run(press(`rb:${r.id}:tent`, member("3")))).data.content).toContain("on the bench");
    expect(fields()["🪑 Bench (2)"]).toBe("🏹 `2` **User 2** Fire Mage\n💚 `3` **User 3** Holy Priest");
    // members can't bench anyone
    expect((await run(press(`rb:${r.id}:bench`, member("2"), ["1"]))).data.content).toMatch(/Only officers/);
    const officer = member("42", MANAGE_EVENTS);
    const menu = JSON.stringify((await run(press(`rb:${r.id}:manage`, officer))).data.components);
    expect(menu).toContain('"label":"🪑 Bench: User 1"');
    expect(menu).toContain('"description":"Fire Mage - on the bench (full)"');
    expect(menu).not.toContain("User 3");                                  // on the bench by choice: nothing to do
    const out = await run(press(`rb:${r.id}:bench`, officer, ["1"]));
    expect(out.data.content).toContain("**User 1** is on the bench");
    expect(JSON.stringify(out.data.components)).toContain('"label":"↩️ Put back: User 1"');
    expect(fields()["🏹 Ranged (1)"]).toContain("**User 2**");             // next in line took the spot
    await run(press(`rb:${r.id}:cls:melee`, member("1"), ["Arms Warrior"]));   // changing spec doesn't undo it
    expect((await store.signup(r.id, "1"))!.bench).toBe(true);
    const back = await run(press(`rb:${r.id}:bench`, officer, ["1"]));
    expect(back.data.content).toContain("**User 1** is back in line");
    expect(fields()["🗡️ Melee (1)"]).toContain("**User 1**");              // signed up first, so the spot is theirs again
    expect(fields()["🪑 Bench (2)"]).toContain("**User 2**");
  });
});

describe("officers adding and removing people", () => {
  const officer = member("42", MANAGE_EVENTS);
  const fields = (r: C.Raid) => Object.fromEntries((discord.messages.get(r.messageId!)!.body as { embeds: { fields: { name: string; value: string }[] }[] })
    .embeds[0].fields.map((f) => [f.name, f.value]));
  const pickUser = (r: C.Raid, id: string, bot = false): Interaction => {
    const i = press(`rb:${r.id}:addu`, officer, [id]);
    i.data!.resolved = { users: { [id]: { username: `user${id}`, global_name: `User ${id}`, bot } }, members: { [id]: { nick: null } } };
    return i;
  };

  it("add: pick a member, then a spec or one of their saved characters; members can't", async () => {
    const r = await createHyjal();
    expect(JSON.stringify((await run(press(`rb:${r.id}:manage`, officer))).data.components)).toContain('"label":"Add / remove people"');
    for (const a of ["people", "addu", "addas:7:1", "kick:0"]) {
      expect((await run(press(`rb:${r.id}:${a}`, member("2"), ["7"]))).data.content).toMatch(/Only officers/);
    }
    const menu = await run(press(`rb:${r.id}:people`, officer));
    expect(menu.type).toBe(7);                                             // replaces the settings menu
    expect(JSON.stringify(menu.data.components)).toContain(`"type":5,"custom_id":"rb:${r.id}:addu"`);
    expect(JSON.stringify(menu.data.components)).not.toContain("kick");    // nobody to remove yet
    expect((await run(pickUser(r, "9", true))).data.content).toContain("That's a bot");

    const ask = await run(pickUser(r, "7"));
    expect(ask.data.content).toContain("Sign up **User 7** for **Hyjal Summit** as...");
    expect(JSON.stringify(ask.data.components)).toContain(`rb:${r.id}:addas:7:1`);
    expect(JSON.stringify(ask.data.components)).not.toContain("saved characters");
    expect((await run(press(`rb:${r.id}:addas:7:1`, officer, ["Nope"]))).data.content).toMatch(/Pick a spec/);
    const done = await run(press(`rb:${r.id}:addas:7:1`, officer, ["Holy Priest"]));
    expect(done.data.content).toContain("✅ **User 7** is signed up as Holy Priest (Healer).");
    expect(JSON.stringify(done.data.components)).toContain('"label":"User 7","description":"Holy Priest"');   // now removable
    expect(fields(r)["💚 Healer (1)"]).toContain("**User 7**");
    expect(await store.signup(r.id, "7")).toMatchObject({ name: "User 7", role: "heal", cls: "Holy Priest", status: "in" });

    // someone with saved characters: they're offered, and the roster shows the character's name
    await store.saveChar(G, "8", "Minister", "Protection Warrior");
    const ask8 = await run(pickUser(r, "8"));
    expect(JSON.stringify(ask8.data.components)).toContain('"label":"⭐ Minister - Protection Warrior","value":"c:Minister"');
    await run(press(`rb:${r.id}:addas:8:c`, officer, ["c:Minister"]));
    expect(fields(r)["🛡️ Tank (1)"]).toContain("**Minister**");

    // the raid is full (size 2): the officer is told the third went to the bench
    const third = await run(press(`rb:${r.id}:addas:5:2`, officer, ["Fire Mage"]));
    expect(third.data.content).toContain("on the bench for now: the raid is full (2)");
    // picking someone already on the list says so, and changing their spec keeps their place
    expect((await run(pickUser(r, "7"))).data.content).toContain("Already on the list as Holy Priest");
    const ts = (await store.signup(r.id, "7"))!.ts;
    now += 60;
    await run(press(`rb:${r.id}:addas:7:2`, officer, ["Shadow Priest"]));
    expect(await store.signup(r.id, "7")).toMatchObject({ cls: "Shadow Priest", role: "ranged", ts });
    // left the server between the two menus
    discord.left.add("6");
    expect((await run(press(`rb:${r.id}:addas:6:1`, officer, ["Holy Priest"]))).data.content).toContain("aren't in this server");
    expect(await store.signup(r.id, "6")).toBeNull();
  });

  it("remove: off the raid altogether, the next in line moves up, and they can sign up again", async () => {
    const r = await createHyjal();
    await run(press(`rb:${r.id}:cls:melee`, member("1"), ["Fury Warrior"]));
    await run(press(`rb:${r.id}:cls:heal`, member("2"), ["Holy Priest"]));
    now += 1;
    await run(press(`rb:${r.id}:cls:ranged`, member("3"), ["Fire Mage"]));
    await run(press(`rb:${r.id}:absent`, member("4")));
    expect(fields(r)["🪑 Bench (1)"]).toContain("**User 3**");
    const menu = JSON.stringify((await run(press(`rb:${r.id}:people`, officer))).data.components);
    for (const n of ["User 1", "User 2", "User 3", "User 4"]) expect(menu).toContain(`"label":"${n}"`);   // absent people too
    const out = await run(press(`rb:${r.id}:kick:0`, officer, ["1"]));
    expect(out.data.content).toContain("**User 1** is off the raid");
    expect(JSON.stringify(out.data.components)).not.toContain('"label":"User 1"');
    expect(await store.signup(r.id, "1")).toBeNull();
    expect(fields(r)["🏹 Ranged (1)"]).toContain("**User 3**");
    expect(fields(r)["🪑 Bench (1)"]).toBeUndefined();
    expect((await run(press(`rb:${r.id}:kick:0`, officer, ["1"]))).data.content).toContain("aren't signed up any more");
    expect((await run(press(`rb:${r.id}:back`, officer))).data.content).toContain("Raid settings");
    await run(press(`rb:${r.id}:cls:melee`, member("1"), ["Fury Warrior"]));
    expect(fields(r)["🪑 Bench (1)"]).toContain("**User 1**");             // back of the line
  });

  it("more than 25 sign-ups: the remove list is split so everyone is in one of the menus", async () => {
    const r = await createHyjal();
    for (let n = 1; n <= 30; n++) await store.setSignup(r.id, { userId: String(n), name: `P${String(n).padStart(2, "0")}`, role: "heal", cls: "Holy Priest", status: "in" }, now);
    const rows = R.peopleComponents((await store.get(r.id))!) as { components: { custom_id: string; options?: unknown[] }[] }[];
    expect(rows.map((x) => x.components[0].options?.length)).toEqual([undefined, 25, 5, undefined]);
    expect(rows.length).toBeLessThanOrEqual(5);
  });

  it("the website finds the one member a typed name means", () => {
    const m = (id: string, username: string, nick: string | null = null, bot = false) => ({ nick, user: { id, username, global_name: null, bot } });
    expect(findMember([m("1", "kush")], "ku")).toEqual({ member: m("1", "kush") });
    expect(findMember([m("1", "kushy"), m("2", "kush")], "Kush")).toEqual({ member: m("2", "kush") });   // the exact one wins
    expect(findMember([m("1", "kushy"), m("2", "kushbot", null, true)], "kush")).toEqual({ member: m("1", "kushy") });
    expect(findMember([m("1", "kusha", "Kush A"), m("2", "kushb")], "kush")).toEqual({ error: expect.stringContaining("Kush A (kusha), kushb (kushb)") });
    expect(findMember([], "nobody")).toEqual({ error: expect.stringContaining("Nobody") });
  });
});

describe("panel", () => {
  it("posting moves it and it lists raids", async () => {
    await R.postPanel(d, G, "1");
    const first = (await store.panel(G))!;
    await createHyjal();
    const body = discord.messages.get(first.messageId)!.body as { embeds: { description: string }[] };
    expect(body.embeds[0].description).toContain("Upcoming raids");
    await R.postPanel(d, G, "1");
    expect(discord.messages.has(first.messageId)).toBe(false);    // the old one is removed
  });

  it("reads form values out of labelled rows and old-style rows", () => {
    expect(formValues([{ type: 18, component: { custom_id: "a", value: "x" } },
                       { type: 1, components: [{ custom_id: "b", values: ["y"] }] }])).toEqual({ a: "x", b: "y" });
  });
});
