"""The button flows, with fake Discord interactions (no network)."""
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import discord  # noqa: E402

import bot as botmod  # noqa: E402
from core import Config  # noqa: E402
from store import Store  # noqa: E402


def perms(**kw):
    return discord.Permissions(**kw)


def inter(custom_id, uid=1, values=None, **perm):
    i = MagicMock()
    i.type = discord.InteractionType.component
    i.data = {"custom_id": custom_id, **({"values": values} if values else {})}
    i.user = SimpleNamespace(id=uid, roles=[])
    i.permissions = perms(**perm)
    i.response = MagicMock()
    i.response.is_done.return_value = False
    for name in ("send_message", "send_modal", "edit_message", "defer"):
        setattr(i.response, name, AsyncMock())
    return i


class Buttons(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.bot = botmod.RaidBot(Store(":memory:"), Config())
        self.bot.refresh = AsyncMock()
        self.bot.end_raid = AsyncMock()
        self.bot.open_voice = AsyncMock()
        self.rid = self.bot.store.create(9, "Hyjal", 2_000_000_000, 2, "", 42)

    async def test_signup_flow(self):
        i = inter(f"rb:{self.rid}:heal")
        await self.bot.on_interaction(i)
        view = i.response.send_message.call_args.kwargs["view"]
        self.assertEqual([o.label for o in view.children[0].options], ["Priest", "Druid", "Paladin", "Shaman"])
        self.assertTrue(i.response.send_message.call_args.kwargs["ephemeral"])

        i = inter(f"rb:{self.rid}:cls:heal", values=["Priest"])
        await self.bot.on_interaction(i)
        s = self.bot.store.signup(self.rid, 1)
        self.assertEqual((s.role, s.cls, s.status), ("heal", "Priest", "in"))
        self.assertIn("Priest", i.response.edit_message.call_args.kwargs["content"])
        self.bot.refresh.assert_awaited_with(self.rid)

        # picking the role again pre-selects their class
        i = inter(f"rb:{self.rid}:heal")
        await self.bot.on_interaction(i)
        opts = i.response.send_message.call_args.kwargs["view"].children[0].options
        self.assertEqual([o.label for o in opts if o.default], ["Priest"])

        await self.bot.on_interaction(inter(f"rb:{self.rid}:tent"))
        s = self.bot.store.signup(self.rid, 1)
        self.assertEqual((s.cls, s.status), ("Priest", "tentative"), "tentative keeps the class")

    async def test_officer_only(self):
        i = inter("rb:new")
        await self.bot.on_interaction(i)
        i.response.send_modal.assert_not_awaited()
        self.assertIn("Only officers", i.response.send_message.call_args.args[0])

        i = inter("rb:new", manage_events=True)
        await self.bot.on_interaction(i)
        form = i.response.send_modal.call_args.args[0]
        self.assertIsInstance(form, botmod.RaidForm)
        self.assertEqual([o.label for o in form.keep.options if o.default], ["4 hours after the start"])
        self.assertEqual(len(form.children), 5, "Discord forms hold at most 5 rows")

        i = inter(f"rb:{self.rid}:end")
        await self.bot.on_interaction(i)
        self.bot.end_raid.assert_not_awaited()

        i = inter(f"rb:{self.rid}:end", uid=42)          # the raid's creator may end it
        await self.bot.on_interaction(i)
        self.bot.end_raid.assert_awaited_once()

    async def test_officer_role_setting(self):
        self.bot.cfg.officer_role = "Officer"
        i = inter("rb:new")
        i.user.roles = [SimpleNamespace(name="officer")]
        await self.bot.on_interaction(i)
        i.response.send_modal.assert_awaited_once()

    async def test_done_raid_and_foreign_ids(self):
        self.bot.store.update(self.rid, state="done")
        i = inter(f"rb:{self.rid}:dps")
        await self.bot.on_interaction(i)
        self.assertIn("over", i.response.send_message.call_args.args[0])
        i = inter("someone-elses-button")
        await self.bot.on_interaction(i)
        i.response.send_message.assert_not_called()

    async def test_signup_view_ids(self):
        ids = [c.custom_id for c in botmod.signup_view(7).children]
        self.assertEqual(ids, ["rb:7:tank", "rb:7:heal", "rb:7:dps", "rb:7:tent", "rb:7:absent", "rb:7:manage"])


if __name__ == "__main__":
    unittest.main()
