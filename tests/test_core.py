import datetime as dt
import os
import sys
import tempfile
import unittest
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import core  # noqa: E402
from core import Config, Raid, Signup  # noqa: E402
from store import Store  # noqa: E402

TZ = ZoneInfo("America/Chicago")
NOW = dt.datetime(2026, 12, 18, 15, 0, tzinfo=TZ)   # a Friday afternoon


def when(s, now=NOW):
    return core.parse_when(s, now, TZ)


class ParseWhen(unittest.TestCase):
    def test_formats(self):
        cases = {
            "8pm": dt.datetime(2026, 12, 18, 20, 0),
            "tonight 8:30 pm": dt.datetime(2026, 12, 18, 20, 30),
            "tomorrow 20:00": dt.datetime(2026, 12, 19, 20, 0),
            "fri 8pm": dt.datetime(2026, 12, 18, 20, 0),
            "Friday at 8pm": dt.datetime(2026, 12, 18, 20, 0),
            "sun 7pm": dt.datetime(2026, 12, 20, 19, 0),
            "tue 9:15pm": dt.datetime(2026, 12, 22, 21, 15),
            "12/20 8:30pm": dt.datetime(2026, 12, 20, 20, 30),
            "12/20/2026 20:00": dt.datetime(2026, 12, 20, 20, 0),
            "2026-12-20 20:00": dt.datetime(2026, 12, 20, 20, 0),
            "dec 20 8pm": dt.datetime(2026, 12, 20, 20, 0),
            "1/3 8pm": dt.datetime(2027, 1, 3, 20, 0),          # January is next year in December
            "12:00am": dt.datetime(2026, 12, 19, 0, 0),
        }
        for text, want in cases.items():
            with self.subTest(text=text):
                self.assertEqual(when(text), want.replace(tzinfo=TZ))

    def test_rolls_forward(self):
        self.assertEqual(when("2pm"), dt.datetime(2026, 12, 19, 14, 0, tzinfo=TZ), "time passed today -> tomorrow")
        self.assertEqual(when("fri 2pm"), dt.datetime(2026, 12, 25, 14, 0, tzinfo=TZ), "this Friday passed -> next")

    def test_unix_and_discord_timestamps(self):
        ts = int(dt.datetime(2026, 12, 20, 20, 0, tzinfo=TZ).timestamp())
        self.assertEqual(when(f"<t:{ts}:F>").timestamp(), ts)
        self.assertEqual(when(str(ts)).timestamp(), ts)

    def test_rejects(self):
        for bad in ["8", "banana", "25:00", "13pm", "12/40 8pm", "12/17 8pm", "2026-12-01 20:00", "smarch 3 8pm",
                    "2027-12-01 20:00", ""]:
            with self.subTest(bad=bad), self.assertRaises(ValueError) as cm:
                when(bad)
            self.assertIn("Try", str(cm.exception), "errors tell people what works")

    def test_dst(self):
        """The wall-clock time is kept across a DST change."""
        march = dt.datetime(2027, 3, 10, 12, 0, tzinfo=TZ)
        self.assertEqual(when("3/15 8pm", march).hour, 20)
        self.assertEqual(when("3/15 8pm", march).utcoffset(), dt.timedelta(hours=-5))


def raid(signups=(), size=None, **kw):
    return Raid(id=1, guild_id=9, title="Hyjal", start_ts=1_000_000, size=size, signups=list(signups), **kw)


class Roster(unittest.TestCase):
    def test_split_bench_and_order(self):
        s = [Signup(1, "dps", "Mage", "in", 3), Signup(2, "tank", "Warrior", "in", 1), Signup(3, "heal", "Priest", "in", 2),
             Signup(4, "dps", "Rogue", "in", 4), Signup(5, None, None, "tentative", 5), Signup(6, None, None, "absent", 6)]
        g = core.split(s, 3)
        self.assertEqual([x.user_id for x in g["tank"]], [2])
        self.assertEqual([x.user_id for x in g["heal"]], [3])
        self.assertEqual([x.user_id for x in g["dps"]], [1])
        self.assertEqual([x.user_id for x in g["bench"]], [4], "the 4th sign-up in a 3-man raid is bench")
        self.assertEqual([x.user_id for x in g["tentative"]], [5])
        self.assertEqual(len(core.split(s, None)["bench"]), 0, "no size = no bench")

    def test_render(self):
        r = raid([Signup(1, "dps", "Mage", "in", 1), Signup(2, "dps", "Rogue", "in", 2), Signup(3, "heal", "Priest", "tentative", 3)],
                 size=1, note="Bring fire resist")
        desc, fields = core.render(r, Config())
        self.assertIn("<t:1000000:F>", desc)
        self.assertIn("1/1", desc)
        self.assertIn("Bring fire resist", desc)
        self.assertIn(f"deleted <t:{1_000_000 + 4 * 3600}:R>", desc)
        names = dict(fields)
        self.assertEqual(names["⚔️ DPS (1)"], "<@1> Mage")
        self.assertEqual(names["Bench (1)"], "<@2> ⚔️ Rogue")
        self.assertEqual(names["❔ Tentative (1)"], "<@3> 💚 Priest")
        self.assertEqual(names["🛡️ Tank (0)"], "-")

    def test_big_roster_fits_embed_limits(self):
        r = raid([Signup(10**17 + i, "dps", "Warlock", "in", i) for i in range(80)])
        _, fields = core.render(r, Config())
        self.assertTrue(all(len(v) <= 1024 for _, v in fields))
        self.assertTrue(any(n.endswith("(cont.)") for n, _ in fields))
        self.assertEqual(sum(v.count("<@") for _, v in fields), 80, "nobody dropped when splitting")
        self.assertLessEqual(len(fields), 25)

    def test_pings(self):
        r = raid([Signup(1, "dps", "Mage", "in", 2), Signup(2, None, None, "absent", 1), Signup(3, None, None, "tentative", 3)])
        self.assertEqual(core.ping_ids(r), [1, 3], "absent people aren't pinged")
        msgs = core.chunks("Voice is open!", list(range(10**17, 10**17 + 200)))
        self.assertGreater(len(msgs), 1)
        self.assertTrue(all(len(m) <= 2000 for m in msgs))
        self.assertEqual(sum(m.count("<@") for m in msgs), 200)

    def test_panel_and_channel_name(self):
        self.assertEqual(core.channel_name("Hyjal Summit!!", dt.datetime(2026, 12, 20, 20, tzinfo=TZ)), "hyjal-summit-dec-20")
        self.assertEqual(core.channel_name("🔥🔥", dt.datetime(2026, 1, 2, tzinfo=TZ)), "raid-jan-2")
        self.assertIn("No raids", core.panel_text([], Config()))
        self.assertIn("<#5>", core.panel_text([raid(chat_id=5, state="live")], Config()))


class Timing(unittest.TestCase):
    cfg = Config(lead_min=15)
    S = 1_000_000

    def test_open(self):
        self.assertFalse(core.should_open(raid(), self.S - 16 * 60, self.cfg))
        self.assertTrue(core.should_open(raid(), self.S - 15 * 60, self.cfg))
        self.assertFalse(core.should_open(raid(state="live"), self.S, self.cfg))
        self.assertFalse(core.should_open(raid(keep_hours=4), self.S + 5 * 3600, self.cfg),
                         "bot was down through the whole raid: don't open voice, just clean up")

    def test_end(self):
        r = raid(state="live", voice_id=7, keep_hours=3.5)
        self.assertEqual(core.end_ts(r), self.S + 3.5 * 3600)
        self.assertFalse(core.should_end(r, self.S + 3.5 * 3600 - 1))
        self.assertTrue(core.should_end(r, self.S + 3.5 * 3600))
        self.assertTrue(core.should_end(raid(keep_hours=1), self.S + 3600), "voice never opened: still cleaned up")
        self.assertFalse(core.should_end(raid(state="done", keep_hours=1), self.S + 9999))

    def test_keep_options(self):
        cfg = Config()
        opts = core.keep_options(cfg)
        self.assertEqual([h for h, _, _ in opts], [2, 3, 4, 5, 6, 12])
        self.assertEqual([h for h, _, pre in opts if pre], [4], "4 hours is pre-picked")
        self.assertEqual(opts[0][1], "2 hours after the start")
        opts = core.keep_options(cfg, 8.0)          # a raid made before the choices changed
        self.assertIn(8.0, [h for h, _, _ in opts])
        self.assertEqual([h for h, _, pre in opts if pre], [8.0])


class ConfigLoad(unittest.TestCase):
    def test_load(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(Config.load(os.path.join(d, "missing.json")), Config())
            p = os.path.join(d, "s.json")
            with open(p, "w") as f:
                f.write('{"tz": "America/Chicago", "lead_min": "20", "junk": 1}')
            c = Config.load(p)
            self.assertEqual((c.tz, c.lead_min), ("America/Chicago", 20))
            self.assertEqual((c.keep_choices, c.keep_hours), ([2, 3, 4, 5, 6, 12], 4))
            with open(p, "w") as f:
                f.write('{"keep_choices": [3, "6", 99, 1.5], "keep_hours": 5}')
            c = Config.load(p)
            self.assertEqual(c.keep_choices, [1.5, 3, 6], "out-of-range dropped, strings ok, sorted")
            self.assertEqual(c.keep_hours, 1.5, "default not in the list -> first choice")
            with open(p, "w") as f:
                f.write('{"tz": "Mars/Olympus"}')
            with self.assertRaises(Exception):
                Config.load(p)


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.s = Store(":memory:")
        self.rid = self.s.create(9, "Hyjal", 1_000_000, 25, "note", 42, 3.5)

    def test_raid_roundtrip(self):
        self.s.update(self.rid, chat_id=5, message_id=6)
        r = self.s.get(self.rid)
        self.assertEqual((r.title, r.size, r.note, r.chat_id, r.creator_id, r.state), ("Hyjal", 25, "note", 5, 42, "open"))
        self.assertEqual(r.keep_hours, 3.5)
        self.assertEqual(self.s.by_chat(5).id, self.rid)
        self.assertEqual([x.id for x in self.s.active(9)], [self.rid])
        self.assertEqual(self.s.active(8), [])
        self.s.update(self.rid, state="done")
        self.assertEqual(self.s.active(), [])
        self.assertIsNone(self.s.by_chat(5))
        with self.assertRaises(AssertionError):
            self.s.update(self.rid, **{"id=1; --": 1})

    def test_signup_queue_position(self):
        self.s.set_signup(self.rid, 1, "dps", "Mage", "in", now=10)
        self.s.set_signup(self.rid, 2, "heal", "Priest", "in", now=20)
        self.s.set_signup(self.rid, 1, "heal", "Priest", "in", now=30)       # switching class keeps your place
        self.assertEqual(self.s.signup(self.rid, 1).ts, 10)
        self.assertEqual(self.s.signup(self.rid, 1).cls, "Priest")
        self.s.set_signup(self.rid, 1, "heal", "Priest", "tentative", now=40)
        self.s.set_signup(self.rid, 1, "heal", "Priest", "in", now=50)       # back from tentative: end of the line
        self.assertEqual(self.s.signup(self.rid, 1).ts, 50)
        self.assertEqual([x.user_id for x in self.s.get(self.rid).signups], [2, 1])

    def test_delete_and_panel(self):
        self.s.set_signup(self.rid, 1, "dps", "Mage", "in")
        self.s.delete(self.rid)
        self.assertIsNone(self.s.get(self.rid))
        self.assertIsNone(self.s.panel(9))
        self.s.set_panel(9, 1, 2)
        self.s.set_panel(9, 3, 4)
        self.assertEqual(self.s.panel(9), (3, 4))


if __name__ == "__main__":
    unittest.main()
