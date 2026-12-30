import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import * as C from "@/lib/core";

const TZ = "America/Chicago";
const S = C.normalize({ tz: TZ });
const NOW = DateTime.fromObject({ year: 2026, month: 12, day: 18, hour: 15 }, { zone: TZ }).toMillis();   // Fri 3pm

describe("settings", () => {
  it("defaults and cleans bad values", () => {
    expect(C.normalize(null)).toEqual(C.DEFAULTS);
    const s = C.normalize({ tz: "Mars/Base", leadMin: "20", keepChoices: [3, "6", 99, 1.5, 3], keepHours: 5,
                            defaultTime: "7:30 PM", daysAhead: 99, defaultSize: "25",
                            officerRoles: ["12345", "12345", "bad"], allowManageEvents: false, category: "  Raid Night  " });
    expect(s.tz).toBe(C.DEFAULTS.tz);
    expect(s.leadMin).toBe(20);
    expect(s.keepHours).toBe(5);
    expect(C.normalize({ keepHours: 99 }).keepHours).toBe(8);   // out of range -> the 8h default
    expect(s.defaultTime).toBe("19:30");
    expect(C.normalize({ defaultTime: "7:15 PM" }).defaultTime).toBe("20:00");     // not a half hour -> default
    expect(s.daysAhead).toBe(25);                       // capped at Discord's 25
    expect(s.defaultSize).toBe(25);
    expect(s.officerRoles).toEqual(["12345"]);
    expect(s.allowManageEvents).toBe(false);
    expect(C.normalize({}).allowManageEvents).toBe(true);
    expect(C.normalize({ officerRole: "777" }).officerRoles).toEqual(["777"]);   // older single-role setting
    // saved before managers were separate: creators were managers too; once set, they're kept apart
    expect(C.normalize({ officerRoles: ["1", "2"] }).managerRoles).toEqual(["1", "2"]);
    expect(C.normalize({ officerRoles: ["1", "2", "3"], managerRoles: ["1"] }).managerRoles).toEqual(["1"]);
    expect(C.normalize({ officerRoles: ["1"], managerRoles: [] }).managerRoles).toEqual([]);
    expect(s.category).toBe("Raid Night");
    expect(C.normalize({ officerRoles: ["<@&1> drop table"] }).officerRoles).toEqual([]);
    expect(C.normalize({ defaultSize: "" }).defaultSize).toBeNull();
  });

  it("reads clock times", () => {
    expect(C.clock("8pm")).toBe("20:00");
    expect(C.clock("12:00 am")).toBe("00:00");
    expect(C.clock("12pm")).toBe("12:00");
    expect(C.clock("8")).toBeNull();
    expect(C.clock("13pm")).toBeNull();
  });
});

describe("quotas", () => {
  it("first come first served within each role's limit", () => {
    const g = C.split([su("1", "heal", null, "in", 1), su("2", "heal", null, "in", 2), su("3", "tank", null, "late", 3),
                       su("4", "heal", null, "in", 4), su("5", "melee", null, "in", 5)], 4, { heal: 2 });
    expect(g.heal.map((x) => x.userId)).toEqual(["1", "2"]);
    expect(g.tank.map((x) => x.userId)).toEqual(["3"]);                 // late still counts as in
    expect(g.melee.map((x) => x.userId)).toEqual(["5"]);                // the 4th healer doesn't take a spot
    expect(g.bench.map((x) => x.userId)).toEqual(["4"]);
    expect(C.cleanQuotas({ tank: "2", heal: "", melee: -1, ranged: 99, junk: 3 })).toEqual({ tank: 2 });
    expect(C.cleanQuotas({ tank: 0 })).toEqual({ tank: 0 });            // 0 = no tanks wanted
  });
  it("a 10-man: 2 tanks, 2 healers, 6 DPS (melee + ranged together); an officer's bench frees the spot", () => {
    const q = C.cleanQuotas({ tank: 2, heal: 2, dps: 6 });
    expect(q).toEqual({ tank: 2, heal: 2, dps: 6 });
    const all = [su("t1", "tank", null, "in", 1), su("t2", "tank", null, "in", 2), su("t3", "tank", null, "in", 3),
                 ...[1, 2, 3, 4].map((n) => su(`m${n}`, "melee", null, "in", 10 + n)),
                 ...[1, 2, 3].map((n) => su(`r${n}`, "ranged", null, "in", 20 + n)),
                 su("h1", "heal", null, "in", 30), su("h2", "heal", null, "in", 31), su("h3", "heal", null, "in", 32)];
    const g = C.split(all, 10, q);
    expect(g.melee.length + g.ranged.length).toBe(6);
    expect(g.ranged.map((x) => x.userId)).toEqual(["r1", "r2"]);         // the 7th DPS waits
    expect(g.bench.map((x) => x.userId)).toEqual(["t3", "r3", "h3"]);
    expect(C.benchReason({ signups: all, size: 10, quotas: q }, "r3")).toBe("DPS spots are full (6)");
    expect(C.benchReason({ signups: all, size: 10, quotas: q }, "t3")).toBe("Tank spots are full (2)");
    expect(C.benchReason({ signups: all, size: 10, quotas: q }, "m1")).toBeNull();
    const benched = all.map((x) => (x.userId === "m1" ? { ...x, bench: true } : x));
    const b = C.split(benched, 10, q);
    expect(b.bench.map((x) => x.userId)).toEqual(["t3", "m1", "h3"]);    // r3 moved up into m1's spot
    expect(b.ranged.map((x) => x.userId)).toEqual(["r1", "r2", "r3"]);
    expect(C.benchReason({ signups: benched, size: 10, quotas: q }, "m1")).toMatch(/officer/);
    expect(C.signupEmbed(raid({ signups: all, size: 10, quotas: q }), S).description).toContain("👥 **10/10** (+3)\u2003⚔️ **6/6** DPS");
  });
});

describe("character names", () => {
  it("letters only, tidied", () => {
    expect(C.charName("minister")).toBe("Minister");
    expect(C.charName("  Zul'jin  ")).toBe("Zul'jin");
    expect(C.charName("Élanor")).toBe("Élanor");
    for (const bad of ["", "a", "x1", "<@123>", "**bold**", "a".repeat(25), "-dash"]) expect(C.charName(bad)).toBeNull();
  });
});

describe("specs", () => {
  it("has every spec once, in Discord's limits", () => {
    expect(new Set(C.SPECS.map((x) => x.key)).size).toBe(C.SPECS.length);
    expect(new Set(C.SPECS.map((x) => x.label)).size).toBe(C.SPECS.length);
    for (const r of ["tank", "heal", "dps"] as C.Role[]) expect(C.specsFor(r).length).toBeLessThanOrEqual(25);
    for (const x of C.SPECS) expect(C.emojiName(x)).toMatch(/^[a-z0-9_]{2,32}$/);
    expect(C.specIcon("Shadow Priest", {})).toBe("");
    expect(C.specIcon("Priest", { rb_shadow_priest: "1" })).toBe("");          // older sign-ups stored only the class
  });
});

describe("the form", () => {
  it("offers the next days in the officer's zone, today only while times are left", () => {
    const days = C.dayOptions(S, NOW, TZ);                   // Fri 3pm Central
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ value: "2026-12-18", label: "Today, Fri Dec 18", default: true });
    expect(days[1]).toMatchObject({ value: "2026-12-19", label: "Tomorrow, Sat Dec 19" });
    expect(days[2].label).toBe("Sunday Dec 20");
    const nine = DateTime.fromISO("2026-12-18T21:00", { zone: TZ }).toMillis();   // 8pm passed: tomorrow pre-picked
    expect(C.dayOptions(S, nine, TZ)[0].value).toBe("2026-12-18");
    expect(C.dayOptions(S, nine, TZ).find((o) => o.default)?.value).toBe("2026-12-19");
    const late = DateTime.fromISO("2026-12-18T23:45", { zone: TZ }).toMillis();  // nothing left today
    expect(C.dayOptions(S, late, TZ)[0].value).toBe("2026-12-19");
    expect(C.dayOptions(S, late, TZ)).toHaveLength(14);
    expect(C.dayOptions(S, DateTime.fromISO("2026-12-19T04:15:00Z").toMillis(), "America/New_York")[0].value).toBe("2026-12-18");
    expect(C.dayOptions(S, NOW, TZ, "2027-03-01")[0]).toMatchObject({ value: "2027-03-01", default: true });
  });

  it("start time: every half hour + AM/PM", () => {
    expect(C.HALF_HOURS).toHaveLength(24);
    expect(C.HALF_HOURS.slice(0, 3)).toEqual(["12:00", "12:30", "1:00"]);
    expect(C.HALF_HOURS.at(-1)).toBe("11:30");
    expect(C.split12("00:30")).toEqual({ clock: "12:30", ampm: "AM" });
    expect(C.split12("12:00")).toEqual({ clock: "12:00", ampm: "PM" });
    expect(C.join12("12:00", "AM")).toBe("00:00");
    expect(C.join12("8:15", "PM")).toBeNull();
    expect(C.join12("8:00", "XM")).toBeNull();
    for (const t of C.HALF_HOURS) for (const ap of ["AM", "PM"]) expect(C.split12(C.join12(t, ap)!)).toEqual({ clock: t, ampm: ap });
    expect(C.clockOptions("20:00").find((o) => o.default)?.value).toBe("8:00");
    expect(C.ampmOptions("09:00").find((o) => o.default)?.value).toBe("AM");
  });

  it("instances: defaults fit Discord, cleaned on save", () => {
    expect(C.DEFAULTS.instances).toHaveLength(19);
    expect(C.DEFAULTS.instances.slice(0, 6)).toEqual(["Hyjal Summit", "Barrow Deeps", "Onyxia's Lair", "Weekly dungeon run", "World tour", "PvP premade"]);
    expect(C.normalize({ instances: ["  UBRS ", "ubrs", "", "Strat", ...Array(30).fill(0).map((_, i) => `x${i}`)] }).instances.slice(0, 3))
      .toEqual(["UBRS", "Strat", "x0"]);
    expect(C.normalize({ instances: ["", " "] }).instances).toEqual(C.DEFAULTS.instances);     // emptied -> defaults
    expect(C.normalize({ instances: Array(30).fill(0).map((_, i) => `x${i}`) }).instances).toHaveLength(25);
    expect(C.instanceOptions(S, "World tour").find((o) => o.default)?.value).toBe("World tour");
  });

  it("pre-picks the server's default start in an officer's own time zone", () => {
    expect(C.defaultStart(S, TZ, NOW)).toBe("20:00");
    expect(C.defaultStart(S, "America/New_York", NOW)).toBe("21:00");      // 8pm Central = 9pm Eastern
    expect(C.defaultStart(S, "Asia/Kolkata", NOW)).toBe("07:30");          // 7:30am next day there (+11:30)
  });

  it("says what time zone and what time it is there", () => {
    expect(C.zoneHint(TZ, NOW)).toBe("Central Standard Time (CST) - it's 3:00 PM Fri");
    expect(C.zoneName("America/New_York", NOW)).toBe("Eastern Standard Time (EST)");
    expect(C.zoneName("Asia/Kolkata", NOW)).toBe("India Standard Time");   // no "(GMT+5:30)" noise
  });

  it("turns day + time into a start, in the server's zone", () => {
    const ts = C.startFrom("2026-12-19", "20:00", TZ, NOW);
    expect(DateTime.fromSeconds(ts).setZone(TZ).toFormat("yyyy-LL-dd HH:mm")).toBe("2026-12-19 20:00");
    expect(DateTime.fromSeconds(ts).toUTC().hour).toBe(2);       // 8pm Central = 2am UTC
    expect(() => C.startFrom("2026-12-18", "14:00", TZ, NOW)).toThrow(/already passed/);
    expect(() => C.startFrom("", "20:00", TZ, NOW)).toThrow(C.UserError);
    expect(() => C.startFrom("2026-12-19", "25:00", TZ, NOW)).toThrow(C.UserError);
    // across a DST change the wall-clock time stays 8pm
    const march = DateTime.fromISO("2027-03-10T12:00", { zone: TZ }).toMillis();
    const after = C.startFrom("2027-03-15", "20:00", TZ, march);
    expect(DateTime.fromSeconds(after).setZone(TZ).hour).toBe(20);
    expect(C.localParts(after, TZ)).toEqual({ day: "2027-03-15", time: "20:00" });
  });
});

const su = (userId: string, role: C.Role | null, cls: string | null, status: C.Status, ts: number): C.Signup =>
  ({ userId, name: `n${userId}`, role, cls, status, ts });
const raid = (p: Partial<C.Raid> = {}): C.Raid => ({
  id: 1, guildId: "9", title: "Hyjal", startTs: 1_000_000, size: null, note: "", chatId: "5", messageId: "6",
  voiceId: null, creatorId: "42", state: "open", keepHours: 4, schedV: 0, signups: [], repeat: "none", skipNext: false, quotas: {}, eventId: null, ...p });

describe("roster", () => {
  it("splits by role, bench by sign-up order", () => {
    const g = C.split([su("1", "ranged", "Fire Mage", "in", 3), su("2", "tank", "Warrior", "in", 1), su("3", "heal", "Priest", "in", 2),
                       su("4", "melee", "Combat Rogue", "in", 4), su("5", null, null, "tentative", 5), su("6", null, null, "absent", 6)], 3);
    expect(g.tank.map((x) => x.userId)).toEqual(["2"]);
    expect(g.ranged.map((x) => x.userId)).toEqual(["1"]);
    expect(g.melee).toEqual([]);
    // sign-ups from before the Melee/Ranged split land by their spec
    const old = C.split([su("7", "dps" as C.Role, "Fury Warrior", "in", 1), su("8", "dps" as C.Role, "Mage", "in", 2)], null);
    expect([old.melee.map((x) => x.userId), old.ranged.map((x) => x.userId)]).toEqual([["7"], ["8"]]);
    expect(g.bench.map((x) => x.userId)).toEqual(["4", "5"]);          // past the size, and 🪑 Bench by choice
  });

  it("renders the sign-up post", () => {
    const e = C.signupEmbed(raid({ size: 1, note: "Bring fire resist",
      signups: [su("1", "ranged", "Fire Mage", "in", 1), su("2", "melee", "Combat Rogue", "in", 2), su("3", "heal", "Priest", "tentative", 3)] }), S);
    expect(e.description).toContain("📅 <t:1000000:D>\u2003🕘 <t:1000000:t>\u2003⏳ <t:1000000:R>");
    expect(e.description).toContain("🏰 Mon Jan 12, 7:46 AM server time");
    expect(e.description).toContain("👥 **1/1** (+2)");                     // past the size + 🪑 Bench by choice
    expect(e.description).not.toMatch(/Voice opens|deleted/);
    expect(e.description).toContain("Bring fire resist");
    const f = Object.fromEntries(e.fields.map((x) => [x.name, x.value]));
    expect(f["🏹 Ranged (1)"]).toBe("`1` **n1**");                // sign-up order + name, no @mention
    expect(f["🗡️ Melee (0)"]).toBe("\u200b");
    expect(e.fields.slice(0, 4).map((x) => [x.name.split(" ")[1], x.inline])).toEqual(
      [["Tank", true], ["Melee", true], ["Ranged", true], ["Healer", true]]);   // Tank | Melee | Ranged, Healer under Tank
    expect(JSON.stringify(e.fields)).not.toContain("<@");
    // a spec with an uploaded icon shows it first
    const withIcon = C.signupEmbed(raid({ signups: [su("1", "ranged", "Shadow Priest", "in", 1)] }), S, { rb_shadow_priest: "55" });
    expect(withIcon.fields.find((x) => x.name === "🏹 Ranged (1)")?.value).toBe("<:rb_shadow_priest:55> `1` **n1**");
    expect(f["🪑 Bench (2)"]).toBe("🗡️ `2` **n2** Combat Rogue\n💚 `3` **n3** Priest");
    expect(JSON.stringify(e.fields)).not.toContain("Tentative");
    expect(f["🛡️ Tank (0)"]).toBe("\u200b");
    // the creator's flag: their name, or a mention for raids made before names were kept
    expect(e.description).toContain("🚩 <@42>");
    expect(C.signupEmbed(raid({ creatorName: "Salt" }), S).description).toContain("🚩 **Salt**");
    // the title in letter tiles once the bot has them; plain title otherwise
    const L = Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz0123456789"].map((c, i) => [`rb_l_${c}`, String(100 + i)]));
    const lettered = C.signupEmbed(raid({ title: "Salt 10m" }), S, L);
    expect(lettered.description.split("\n")[0]).toBe("<:rb_l_s:118><:rb_l_a:100><:rb_l_l:111><:rb_l_t:119>\u2003<:rb_l_1:127><:rb_l_0:126><:rb_l_m:112>");
    expect(lettered.title).toBeUndefined();
    expect(e.title).toBe("Hyjal");
    expect(C.banner("Hyjal - Clean-up!", L)).toContain("\u2003");                       // punctuation splits words
    expect(C.banner("A".repeat(25), L)).toBeNull();                                      // too long: plain title
    expect(C.banner("Hyjal", { rb_l_h: "1" })).toBeNull();                               // a tile missing: plain title
    // names can't break the formatting or ping anyone
    const odd = C.signupEmbed(raid({ signups: [{ ...su("1", "tank", null, "in", 1), name: "**@everyone** <@2>" }] }), S);
    expect(odd.fields[0].value).toBe("`1` **everyone 2**");
    expect(C.signupEmbed(raid({ state: "live", voiceId: "7" }), S).description).toContain("🔊 <#7>");
  });

  it("fits a big roster in Discord's limits", () => {
    const big = raid({ signups: Array.from({ length: 80 }, (_, i) => su(String(10n ** 17n + BigInt(i)), "ranged", "Destruction Warlock", "in", i)) });
    const e = C.signupEmbed(big, S);
    expect(e.fields.every((x) => x.value.length <= 1024)).toBe(true);
    expect(e.fields.some((x) => x.name.endsWith("(cont.)"))).toBe(true);
    expect(e.fields.reduce((n, x) => n + (x.value.match(/\*\*n\d+\*\*/g)?.length ?? 0), 0)).toBe(80);
    expect(e.fields.length).toBeLessThanOrEqual(25);
  });

  it("pings everyone but the absent, in chunks under 2000 characters", () => {
    expect(C.pingIds(raid({ signups: [su("1", "ranged", "Fire Mage", "in", 2), su("2", null, null, "absent", 1),
                                      su("3", null, null, "tentative", 3)] }))).toEqual(["1", "3"]);
    const ids = Array.from({ length: 200 }, (_, i) => String(10n ** 17n + BigInt(i)));
    const msgs = C.chunks("Voice is open!", ids);
    expect(msgs.length).toBeGreaterThan(1);
    expect(msgs.every((m) => m.length <= 2000)).toBe(true);
    expect(msgs.join(" ").match(/<@/g)).toHaveLength(200);
  });

  it("names channels and lists raids on the panel", () => {
    const ts = DateTime.fromISO("2026-12-20T20:00", { zone: TZ }).toSeconds();
    expect(C.channelName("Hyjal Summit!!", ts, S)).toBe("hyjal-summit-dec-20");
    expect(C.channelName("🔥🔥", ts, S)).toBe("raid-dec-20");
    expect(C.panelText([], S)).toBe("No raids planned yet.");
    expect(C.panelText([raid({ state: "live" })], S)).toContain("<#5> <t:1000000:F> (<t:1000000:R>) · Server: ");
  });
});

describe("timing", () => {
  const T = 1_000_000;
  it("opens voice lead minutes before, not after the end", () => {
    expect(C.shouldOpen(raid(), S, T - 16 * 60)).toBe(false);
    expect(C.shouldOpen(raid(), S, T - 15 * 60)).toBe(true);
    expect(C.shouldOpen(raid({ state: "live" }), S, T)).toBe(false);
    expect(C.shouldOpen(raid(), S, T + 5 * 3600)).toBe(false);
  });
  it("ends keepHours after the start", () => {
    const r = raid({ keepHours: 3.5 });
    expect(C.endTs(r)).toBe(T + 3.5 * 3600);
    expect(C.shouldEnd(r, T + 3.5 * 3600 - 1)).toBe(false);
    expect(C.shouldEnd(r, T + 3.5 * 3600)).toBe(true);
    expect(C.shouldEnd(raid({ state: "done", keepHours: 1 }), T + 9999)).toBe(false);
  });
});
