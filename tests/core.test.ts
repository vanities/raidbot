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
    expect(s.keepChoices).toEqual([1.5, 3, 6]);
    expect(s.keepHours).toBe(1.5);             // 5 isn't a choice and there's no 4 -> first
    expect(s.defaultTime).toBe("19:30");
    expect(C.normalize({ defaultTime: "7:15 PM" }).defaultTime).toBe("20:00");     // not a half hour -> default
    expect(s.daysAhead).toBe(12);                       // capped: 2 halves a day in a 25-choice menu
    expect(s.defaultSize).toBe(25);
    expect(s.officerRoles).toEqual(["12345"]);
    expect(s.allowManageEvents).toBe(false);
    expect(C.normalize({}).allowManageEvents).toBe(true);
    expect(C.normalize({ officerRole: "777" }).officerRoles).toEqual(["777"]);   // older single-role setting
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

describe("the form", () => {
  it("step 1 offers half-days, skipping the ones already over", () => {
    const opts = C.halfDayOptions(S, NOW, TZ);                // Fri 3pm Central
    expect(opts[0]).toMatchObject({ value: "2026-12-18|PM", label: "Today, Fri Dec 18 · PM", default: true });
    expect(opts.some((o) => o.value === "2026-12-18|AM")).toBe(false);   // this morning is over
    expect(opts[1]).toMatchObject({ value: "2026-12-19|AM", label: "Tomorrow, Sat Dec 19 · AM" });
    expect(opts[3].label).toBe("Sunday Dec 20 · AM");
    expect(opts).toHaveLength(23);                            // 12 days x 2 halves, minus this morning
    expect(opts.every((o) => o.description)).toBe(true);
    // 11:45pm: today's PM still has nothing ahead, so it's gone too; the default moves to tomorrow PM
    const late = DateTime.fromISO("2026-12-18T23:45", { zone: TZ }).toMillis();
    const lateOpts = C.halfDayOptions(S, late, TZ);
    expect(lateOpts[0].value).toBe("2026-12-19|AM");
    expect(lateOpts.find((o) => o.default)?.value).toBe("2026-12-19|PM");
    // editing: the raid's own half-day is pre-picked
    expect(C.halfDayOptions(S, NOW, TZ, "2026-12-20|AM").find((o) => o.default)?.value).toBe("2026-12-20|AM");
    // days are in the officer's zone: 11:30pm Eastern on the 18th is still the 18th for them
    expect(C.halfDayOptions(S, DateTime.fromISO("2026-12-19T04:15:00Z").toMillis(), "America/New_York")[0].value)
      .toBe("2026-12-18|PM");
  });

  it("step 2 shows only the times still ahead", () => {
    const today = C.startOptions(S, "2026-12-18", "PM", TZ, NOW);
    expect(today[0]).toEqual({ value: "15:30", label: "3:30 PM" });          // 3:00 PM is now, so it's not offered
    expect(today.at(-1)?.value).toBe("23:30");
    expect(today).toHaveLength(17);
    expect(today.find((o) => o.default)?.value).toBe("20:00");              // the pre-picked start
    const tomorrowAm = C.startOptions(S, "2026-12-19", "AM", TZ, NOW);
    expect(tomorrowAm).toHaveLength(24);
    expect(tomorrowAm[0]).toMatchObject({ value: "00:00", label: "12:00 AM", default: true });   // 8pm isn't in AM
    expect(C.startOptions(S, "2026-12-19", "PM", TZ, NOW, "21:30").find((o) => o.default)?.value).toBe("21:30");
    expect(C.timesFor("2026-12-17", "PM", TZ, NOW)).toEqual([]);              // yesterday
  });

  it("hours dropdown", () => {
    const k = C.keepOptions(S);
    expect(k.map((o) => o.value)).toEqual(["2", "3", "4", "5", "6", "12"]);
    expect(k.filter((o) => o.default).map((o) => o.label)).toEqual(["4 hours after the start"]);
    expect(C.keepOptions(S, 8).find((o) => o.default)?.value).toBe("8");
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
  voiceId: null, creatorId: "42", state: "open", keepHours: 4, schedV: 0, signups: [], ...p });

describe("roster", () => {
  it("splits by role, bench by sign-up order", () => {
    const g = C.split([su("1", "dps", "Mage", "in", 3), su("2", "tank", "Warrior", "in", 1), su("3", "heal", "Priest", "in", 2),
                       su("4", "dps", "Rogue", "in", 4), su("5", null, null, "tentative", 5), su("6", null, null, "absent", 6)], 3);
    expect(g.tank.map((x) => x.userId)).toEqual(["2"]);
    expect(g.dps.map((x) => x.userId)).toEqual(["1"]);
    expect(g.bench.map((x) => x.userId)).toEqual(["4"]);
    expect(g.tentative.map((x) => x.userId)).toEqual(["5"]);
  });

  it("renders the sign-up post", () => {
    const e = C.signupEmbed(raid({ size: 1, note: "Bring fire resist",
      signups: [su("1", "dps", "Mage", "in", 1), su("2", "dps", "Rogue", "in", 2), su("3", "heal", "Priest", "tentative", 3)] }), S);
    expect(e.description).toContain("**When:** <t:1000000:F> (<t:1000000:R>) · Server: Mon Jan 12, 7:46 AM CST");
    expect(e.description).toContain("**Signed up:** 1/1");
    expect(e.description).toContain("Bring fire resist");
    expect(e.description).toContain(`deleted <t:${1_000_000 + 4 * 3600}:R>`);
    const f = Object.fromEntries(e.fields.map((x) => [x.name, x.value]));
    expect(f["⚔️ DPS (1)"]).toBe("<@1> Mage");
    expect(f["Bench (1)"]).toBe("<@2> ⚔️ Rogue");
    expect(f["❔ Tentative (1)"]).toBe("<@3> 💚 Priest");
    expect(f["🛡️ Tank (0)"]).toBe("-");
    expect(C.signupEmbed(raid({ state: "live", voiceId: "7" }), S).description).toContain("Voice is open:** <#7>");
  });

  it("fits a big roster in Discord's limits", () => {
    const big = raid({ signups: Array.from({ length: 80 }, (_, i) => su(String(10n ** 17n + BigInt(i)), "dps", "Warlock", "in", i)) });
    const e = C.signupEmbed(big, S);
    expect(e.fields.every((x) => x.value.length <= 1024)).toBe(true);
    expect(e.fields.some((x) => x.name.endsWith("(cont.)"))).toBe(true);
    expect(e.fields.reduce((n, x) => n + (x.value.match(/<@/g)?.length ?? 0), 0)).toBe(80);
    expect(e.fields.length).toBeLessThanOrEqual(25);
  });

  it("pings everyone but the absent, in chunks under 2000 characters", () => {
    expect(C.pingIds(raid({ signups: [su("1", "dps", "Mage", "in", 2), su("2", null, null, "absent", 1),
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
