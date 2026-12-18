# raidbot

A small self-hosted Discord bot for raid sign-ups (built for a WoW guild, works for any game).

- **One button to plan a raid.** Officers click **Create raid** in an admin channel and fill in a form: name, time, size, note.
- **A channel per raid.** The bot creates a text channel for the raid with the sign-up post pinned in it. People sign up with buttons (Tank / Healer / DPS → class, Tentative, Absent) and talk about the raid in the same channel. Sign-ups past the raid size go to the bench in order.
- **Voice at raid time.** 15 minutes before the start the bot creates a voice channel for the raid and pings everyone signed up (and tentative) with a link.
- **Cleans up after itself.** Once the voice channel has been empty for 15 minutes after the start (or nobody joined within 2 hours), the bot deletes the voice channel and the raid's text channel, and the raid drops off the panel.
- Officers get an **⚙️ Officers** button on each sign-up: edit the raid, open voice early, or end it now.

Times are typed in the server's time zone (`fri 8pm`, `tomorrow 20:00`, `12/20 8:30pm`, `2026-12-20 20:00`) and shown to everyone in their own time zone. Everything is stored in SQLite, so the buttons keep working across restarts.

## Set up

1. **Make the bot.** At <https://discord.com/developers/applications> → *New Application* → *Bot* → *Reset Token* and copy the token. No privileged intents are needed.
2. **Run it** (pick one):
   - Docker Compose: put the token in `config/token`, `mkdir -p data && sudo chown 1000:1000 data`, then `docker compose up -d --build`.
   - On another machine over SSH: `RAIDBOT_SSH=root@server deploy/remote.sh deploy`, then `deploy/remote.sh token` (prompts for the token, hidden). On Unraid set `RAIDBOT_DIR=/mnt/user/appdata/raidbot RAIDBOT_USER=99:100`.
   - Plain Python 3.12+: `pip install -r requirements.txt`, then `DISCORD_TOKEN=... RAIDBOT_CONFIG=./config RAIDBOT_DATA=./data python bot.py`.
3. **Invite it.** The bot logs an invite link on startup (`deploy/remote.sh invite`). It's also `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=85008` (View Channels, Manage Channels, Send Messages, Embed Links, Read Message History). Someone with *Manage Server* has to approve it.
4. **Place the panel.** In an officers-only channel, run `/raidpanel`. That posts the **Create raid** button and a live list of upcoming raids.

Who can create and manage raids: members with *Manage Events*, *Manage Server* or *Administrator*, members with the role named in `officer_role`, and whoever created that raid.

## Settings

Optional `config/settings.json`:

```json
{
  "tz": "America/Chicago",
  "category": "Raids",
  "lead_min": 15,
  "grace_min": 15,
  "noshow_min": 120,
  "officer_role": "Officer"
}
```

| Key | Default | What it does |
|---|---|---|
| `tz` | `UTC` | Time zone the form reads times in (`deploy/remote.sh tz America/Chicago`) |
| `category` | `Raids` | Category the raid channels go in (created if missing; set its permissions to control who sees raids) |
| `lead_min` | 15 | Minutes before the start that voice opens and sign-ups get pinged |
| `grace_min` | 15 | After the start, voice empty this long → raid over, channels deleted |
| `noshow_min` | 120 | Nobody ever joined voice this long after the start → deleted anyway |
| `officer_role` | none | A role that may create and manage raids |

Restart the bot after changing settings.

## Develop

```sh
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m unittest discover -s tests
```

`core.py` holds the logic (time parsing, roster, when to open and close) with no Discord in it; `store.py` is the SQLite layer; `bot.py` is the Discord side. The Docker image only builds if the tests pass.

## License

MIT
