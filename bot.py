"""Raid sign-up bot.

Officers click "Create raid" in an admin channel and fill in a form. The bot makes a text channel for that raid with
the sign-up post in it (people sign up and talk there). At raid time it opens a voice channel and pings everyone signed
up. The number of hours set in the form after the start, it deletes the voice channel and the raid's text channel.

Everything is buttons and forms; the only slash command is /raidpanel, which puts the "Create raid" panel in a channel.
"""
import asyncio
import datetime as dt
import logging
import os
import time
from zoneinfo import ZoneInfo

import discord
from discord import app_commands
from discord.ext import tasks

import core
from store import Store

log = logging.getLogger("raidbot")
PERMS = discord.Permissions(view_channel=True, manage_channels=True, send_messages=True, embed_links=True,
                            read_message_history=True)
GONE = (discord.NotFound, discord.Forbidden)


# ---------------------------------------------------------------- components (routed by custom_id in on_interaction,
# so buttons keep working after a restart)

def panel_view():
    v = discord.ui.View(timeout=None)
    v.add_item(discord.ui.Button(label="Create raid", emoji="📅", style=discord.ButtonStyle.success, custom_id="rb:new"))
    return v


def signup_view(rid):
    v = discord.ui.View(timeout=None)
    for key, label, style, emoji in [("tank", "Tank", discord.ButtonStyle.primary, "🛡️"),
                                     ("heal", "Healer", discord.ButtonStyle.success, "💚"),
                                     ("dps", "DPS", discord.ButtonStyle.danger, "⚔️"),
                                     ("tent", "Tentative", discord.ButtonStyle.secondary, "❔"),
                                     ("absent", "Absent", discord.ButtonStyle.secondary, "✖️")]:
        v.add_item(discord.ui.Button(label=label, style=style, emoji=emoji, custom_id=f"rb:{rid}:{key}"))
    v.add_item(discord.ui.Button(label="Officers", emoji="⚙️", style=discord.ButtonStyle.secondary,
                                 custom_id=f"rb:{rid}:manage", row=1))
    return v


def class_view(rid, role, current):
    v = discord.ui.View(timeout=300)
    v.add_item(discord.ui.Select(custom_id=f"rb:{rid}:cls:{role}", placeholder="Pick your class",
                                 options=[discord.SelectOption(label=c, default=(c == current))
                                          for c in core.CLASSES[role]]))
    return v


def manage_view(rid, state):
    v = discord.ui.View(timeout=300)
    v.add_item(discord.ui.Button(label="Edit", emoji="✏️", custom_id=f"rb:{rid}:edit"))
    if state == "open":
        v.add_item(discord.ui.Button(label="Open voice now", emoji="🔊", custom_id=f"rb:{rid}:opennow"))
    v.add_item(discord.ui.Button(label="End raid now (delete channels)", emoji="🏁", style=discord.ButtonStyle.danger,
                                 custom_id=f"rb:{rid}:end"))
    return v


class RaidForm(discord.ui.Modal):
    def __init__(self, bot, raid=None):
        super().__init__(title="Edit raid" if raid else "Create raid", timeout=900)
        self.bot, self.raid = bot, raid
        tz = bot.tz
        self.name = discord.ui.TextInput(placeholder="Hyjal Summit", max_length=80, default=raid.title if raid else None)
        self.when = discord.ui.TextInput(
            placeholder="fri 8pm · tomorrow 20:00 · 12/20 8:30pm", max_length=40,
            default=dt.datetime.fromtimestamp(raid.start_ts, tz).strftime("%m/%d %I:%M%p").lower() if raid else None)
        self.size = discord.ui.TextInput(required=False, max_length=2, placeholder="25",
                                         default=str(raid.size) if raid and raid.size else None)
        self.keep = discord.ui.Select(options=[
            discord.SelectOption(label=label, value=core.fmt_hours(h), default=pre)
            for h, label, pre in core.keep_options(bot.cfg, raid.keep_hours if raid else None)])
        self.note = discord.ui.TextInput(style=discord.TextStyle.paragraph, required=False, max_length=400,
                                         default=raid.note if raid else None)
        for text, desc, comp in [
                ("Raid", None, self.name),
                ("When", f"{bot.cfg.tz} time - e.g. fri 8pm, tomorrow 20:00, 12/20 8:30pm", self.when),
                ("Size (optional)", "Blank = no cap. Sign-ups past the size go to the bench.", self.size),
                ("Delete the raid's channels", "The voice channel and this raid's chat channel", self.keep),
                ("Note (optional)", "Shown on the sign-up", self.note)]:
            self.add_item(discord.ui.Label(text=text, description=desc, component=comp))

    async def on_submit(self, inter):
        try:
            start = core.parse_when(self.when.value, dt.datetime.now(self.bot.tz), self.bot.tz)
            size = int(self.size.value) if self.size.value.strip() else None
            if size is not None and not 1 <= size <= 80:
                raise ValueError("Size has to be 1-80 (or blank).")
            keep = float(self.keep.values[0]) if self.keep.values else self.bot.cfg.keep_hours
        except ValueError as e:
            known = ("Size", "`", "<t:")
            msg = str(e) if any(k in str(e) for k in known) else "Size has to be a number."
            return await inter.response.send_message(f"{msg}\nNothing was saved - click the button again.",
                                                     ephemeral=True)
        if self.raid:
            await self.bot.edit_raid(inter, self.raid, self.name.value.strip(), start, size, keep, self.note.value.strip())
        else:
            await self.bot.create_raid(inter, self.name.value.strip(), start, size, keep, self.note.value.strip())


# ---------------------------------------------------------------- the bot

class RaidBot(discord.Client):
    def __init__(self, store, cfg):
        intents = discord.Intents.none()
        intents.guilds = True
        super().__init__(intents=intents,
                         allowed_mentions=discord.AllowedMentions(everyone=False, roles=False, users=True))
        self.store, self.cfg, self.tz = store, cfg, ZoneInfo(cfg.tz)
        self.tree = app_commands.CommandTree(self)
        self.locks = {}

        @self.tree.command(name="raidpanel", description="Put the 'Create raid' button in this channel (use an officers-only channel)")
        @app_commands.default_permissions(manage_guild=True)
        @app_commands.guild_only()
        async def raidpanel(inter: discord.Interaction):
            await inter.response.defer(ephemeral=True)
            await self.post_panel(inter.guild, inter.channel)
            await inter.followup.send("Panel posted. Only people with Manage Events"
                                      + (f" or the **{cfg.officer_role}** role" if cfg.officer_role else "")
                                      + " can use it, but keep this channel officers-only anyway.", ephemeral=True)

    async def setup_hook(self):
        self.tick.start()

    async def on_ready(self):
        log.info("logged in as %s in %d server(s)", self.user, len(self.guilds))
        log.info("invite link: %s", discord.utils.oauth_url(self.user.id, permissions=PERMS,
                                                            scopes=("bot", "applications.commands")))
        for g in self.guilds:
            await self.sync(g)

    async def on_guild_join(self, guild):
        await self.sync(guild)

    async def sync(self, guild):
        try:  # per-server sync shows up right away (global commands can take a while)
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)
        except discord.HTTPException:
            log.exception("command sync failed in %s", guild.id)

    def lock(self, rid):
        return self.locks.setdefault(rid, asyncio.Lock())

    def is_officer(self, inter, raid=None):
        p = inter.permissions
        if p.administrator or p.manage_events or p.manage_guild:
            return True
        if raid and raid.creator_id == inter.user.id:
            return True
        roles = getattr(inter.user, "roles", [])
        return bool(self.cfg.officer_role) and any(r.name.lower() == self.cfg.officer_role.lower() for r in roles)

    # ---------------- panel

    async def post_panel(self, guild, channel):
        old = self.store.panel(guild.id)
        if old:
            try:
                await self.get_partial_messageable(old[0]).get_partial_message(old[1]).delete()
            except (GONE + (discord.HTTPException,)):
                pass
        msg = await channel.send(embed=self.panel_embed(guild.id), view=panel_view())
        self.store.set_panel(guild.id, channel.id, msg.id)

    def panel_embed(self, guild_id):
        e = discord.Embed(title="📅 Raid planner", color=0x5865F2,
                          description="Click **Create raid**, fill in the name and time, and the bot makes a channel "
                                      "with the sign-up in it. At raid time it opens a voice channel and pings "
                                      "everyone signed up. Both channels are deleted however many hours after the start you set in the form.\n\n"
                                      + core.panel_text(self.store.active(guild_id), self.cfg))
        e.set_footer(text=f"Times are read as {self.cfg.tz}. Everyone sees them in their own time zone.")
        return e

    async def refresh_panel(self, guild_id):
        p = self.store.panel(guild_id)
        if p:
            try:
                await self.get_partial_messageable(p[0]).get_partial_message(p[1]).edit(embed=self.panel_embed(guild_id))
            except GONE:
                pass

    # ---------------- raids

    def embed(self, raid):
        desc, fields = core.render(raid, self.cfg)
        e = discord.Embed(title=raid.title, description=desc,
                          color=0x57F287 if raid.state == "live" else 0xFEE75C)
        for name, value in fields[:25]:
            e.add_field(name=name, value=value, inline=False)
        return e

    async def refresh(self, rid):
        async with self.lock(rid):
            raid = self.store.get(rid)
            if not raid or not raid.message_id:
                return
            try:
                await self.get_partial_messageable(raid.chat_id).get_partial_message(raid.message_id).edit(
                    embed=self.embed(raid))
            except GONE:
                pass

    async def category(self, guild):
        for c in guild.categories:
            if c.name.lower() == self.cfg.category.lower():
                return c
        return await guild.create_category(self.cfg.category, reason="raid bot")

    async def create_raid(self, inter, title, start, size, keep, note):
        await inter.response.defer(ephemeral=True)
        guild = inter.guild
        rid = self.store.create(guild.id, title, int(start.timestamp()), size, note, inter.user.id, keep)
        try:
            chan = await guild.create_text_channel(core.channel_name(title, start), category=await self.category(guild),
                                                   topic=f"{title} - sign up with the buttons below. This channel "
                                                         f"is deleted {core.fmt_hours(keep)}h after the start.",
                                                   reason=f"raid created by {inter.user}")
            self.store.update(rid, chat_id=chan.id, channel_id=chan.id)
            msg = await chan.send(embed=self.embed(self.store.get(rid)), view=signup_view(rid))
            self.store.update(rid, message_id=msg.id)
            try:
                await msg.pin(reason="raid sign-up")
            except discord.HTTPException:
                pass  # needs Pin Messages/Manage Messages; not required
        except discord.Forbidden:
            self.store.delete(rid)
            return await inter.followup.send("I'm missing permissions - I need **Manage Channels**, **Send Messages** "
                                             "and **Embed Links** (re-invite me with the link in my log).", ephemeral=True)
        await self.refresh_panel(guild.id)
        await inter.followup.send(f"Created {chan.mention} for <t:{int(start.timestamp())}:F>. Voice opens "
                                  f"{self.cfg.lead_min} min before and pings everyone signed up; both channels are deleted "
                                  f"<t:{int(start.timestamp() + keep * 3600)}:F>.", ephemeral=True)
        log.info("raid %d created: %s at %s", rid, title, start.isoformat())

    async def edit_raid(self, inter, raid, title, start, size, keep, note):
        kw = dict(title=title, size=size, note=note, keep_hours=keep)
        if int(start.timestamp()) != raid.start_ts:
            if raid.state != "open":
                return await inter.response.send_message("Voice is already open, so the time can't change now.",
                                                         ephemeral=True)
            kw["start_ts"] = int(start.timestamp())
        self.store.update(raid.id, **kw)
        end = int(kw.get("start_ts", raid.start_ts) + keep * 3600)
        await inter.response.send_message(f"Saved. Channels get deleted <t:{end}:F> (<t:{end}:R>).", ephemeral=True)
        await self.refresh(raid.id)
        await self.refresh_panel(raid.guild_id)
        if "start_ts" in kw and raid.chat_id:
            try:
                await self.get_partial_messageable(raid.chat_id).send(
                    f"⏰ **Time changed:** now <t:{kw['start_ts']}:F> (<t:{kw['start_ts']}:R>).")
            except GONE:
                pass

    async def open_voice(self, raid):
        async with self.lock(("open", raid.id)):   # the timer and the "Open voice now" button can't both open one
            raid = self.store.get(raid.id)
            guild = self.get_guild(raid.guild_id)
            if raid.state != "open" or not guild:
                return
            await self._open_voice(raid, guild)

    async def _open_voice(self, raid, guild):
        voice = await guild.create_voice_channel(f"🔊 {raid.title}"[:100], category=await self.category(guild),
                                                 reason="raid starting")
        self.store.update(raid.id, voice_id=voice.id, state="live")
        await self.refresh(raid.id)
        await self.refresh_panel(raid.guild_id)
        prefix = f"🔊 **{raid.title}** starts <t:{raid.start_ts}:R> - voice is open: {voice.mention}\n"
        for text in core.chunks(prefix, core.ping_ids(raid)):
            await self.get_partial_messageable(raid.chat_id).send(text)
        log.info("raid %d voice open", raid.id)

    async def end_raid(self, raid, reason):
        guild = self.get_guild(raid.guild_id)
        for cid in (raid.voice_id, raid.chat_id):
            ch = guild and cid and guild.get_channel(cid)
            if ch:
                try:
                    await ch.delete(reason=f"raid over ({reason})")
                except GONE:
                    log.warning("couldn't delete channel %s", cid)
        self.store.update(raid.id, state="done")
        await self.refresh_panel(raid.guild_id)
        log.info("raid %d over: %s", raid.id, reason)

    @tasks.loop(seconds=30)
    async def tick(self):
        now = time.time()
        for raid in self.store.active():
            try:
                guild = self.get_guild(raid.guild_id)
                if not guild:
                    continue
                if raid.chat_id and not guild.get_channel(raid.chat_id):  # someone deleted the raid channel
                    await self.end_raid(raid, "raid channel deleted")
                elif core.should_end(raid, now):
                    await self.end_raid(raid, f"{core.fmt_hours(raid.keep_hours)}h after the start")
                elif core.should_open(raid, now, self.cfg):
                    await self.open_voice(raid)
            except Exception:
                log.exception("raid %s", raid.id)

    @tick.before_loop
    async def _wait(self):
        await self.wait_until_ready()

    # ---------------- buttons

    async def on_interaction(self, inter):
        if inter.type is not discord.InteractionType.component:
            return
        cid = (inter.data or {}).get("custom_id", "")
        if not cid.startswith("rb:"):
            return
        try:
            await self.handle(inter, cid.split(":"))
        except Exception:
            log.exception("button %s", cid)
            if not inter.response.is_done():
                await inter.response.send_message("Something went wrong - try again.", ephemeral=True)

    async def handle(self, inter, parts):
        if parts[1] == "new":
            if not self.is_officer(inter):
                return await inter.response.send_message("Only officers can create raids.", ephemeral=True)
            return await inter.response.send_modal(RaidForm(self))
        raid = self.store.get(int(parts[1]))
        action = parts[2]
        if not raid or raid.state == "done":
            return await inter.response.send_message("This raid is over.", ephemeral=True)
        uid = inter.user.id
        prev = self.store.signup(raid.id, uid)
        if action in core.ROLES:
            cls = prev.cls if prev and prev.cls in core.CLASSES[action] else None
            return await inter.response.send_message(f"{core.ROLE_ICON[action]} **{core.ROLES[action]}** for "
                                                     f"**{raid.title}** - which class?",
                                                     view=class_view(raid.id, action, cls), ephemeral=True)
        if action == "cls":
            role, cls = parts[3], inter.data["values"][0]
            self.store.set_signup(raid.id, uid, role, cls, "in")
            await inter.response.edit_message(content=f"✅ You're signed up for **{raid.title}** as **{cls}** "
                                                      f"({core.ROLES[role]}).", view=None)
            return await self.refresh(raid.id)
        if action in ("tent", "absent"):
            status = "tentative" if action == "tent" else "absent"
            self.store.set_signup(raid.id, uid, prev.role if prev else None, prev.cls if prev else None, status)
            await inter.response.send_message("❔ Marked tentative." if status == "tentative" else
                                              "✖️ Marked absent.", ephemeral=True)
            return await self.refresh(raid.id)
        if not self.is_officer(inter, raid):
            return await inter.response.send_message("Only officers (or whoever made the raid) can do that.",
                                                     ephemeral=True)
        if action == "manage":
            return await inter.response.send_message("Officer options:", view=manage_view(raid.id, raid.state),
                                                     ephemeral=True)
        if action == "edit":
            return await inter.response.send_modal(RaidForm(self, raid))
        if action == "opennow":
            if raid.state != "open":
                return await inter.response.send_message("Voice is already open.", ephemeral=True)
            await inter.response.edit_message(content="Opening voice…", view=None)
            return await self.open_voice(raid)
        if action == "end":
            await inter.response.edit_message(content="Ending the raid - deleting its channels…", view=None)
            return await self.end_raid(raid, f"ended by {inter.user}")


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    cfg_dir = os.environ.get("RAIDBOT_CONFIG", "/config")
    data_dir = os.environ.get("RAIDBOT_DATA", "/data")
    token = os.environ.get("DISCORD_TOKEN") or open(os.path.join(cfg_dir, "token")).read().strip()
    cfg = core.Config.load(os.path.join(cfg_dir, "settings.json"))
    bot = RaidBot(Store(os.path.join(data_dir, "raidbot.db")), cfg)
    bot.run(token, log_handler=None)


if __name__ == "__main__":
    main()
