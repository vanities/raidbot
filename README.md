# raidbot

A Discord raid sign-up bot with a website for officers, built to run free on Vercel (made for a WoW guild, works for any game).

- **One button to plan a raid.** Officers click **Create raid** in an admin channel and fill in a form. The day, start time and how long to keep the channels are dropdowns, and every field says which time zone it's in and what time it is there right now.
- **A channel per raid.** The bot creates a text channel for the raid with the sign-up post pinned in it. People sign up with buttons (Tank / Healer / Melee / Ranged → spec, Late, Bench, Absent) and talk about the raid in the same channel. Sign-ups past the raid size or a role's limit (e.g. 10 people: 2 tanks, 2 healers, 6 DPS) go to the bench in order, and officers can bench someone or put them back from ⚙️ Settings. Officers can also sign someone else up or take someone off the raid (⚙️ Settings → 👥 Add / remove people, or the roster on the website).
- **Voice at raid time.** 15 minutes before the start the bot creates a voice channel and pings everyone signed up (the bench too).
- **Cleans up after itself.** When the time picked in the form is up (2, 3, 4, 5, 6 or 12 hours after the start by default), it deletes the voice channel and the raid's text channel.
- **Website for officers** (Log in with Discord): upcoming raids with rosters, past raids, raid size, end a raid early, where the panel goes, and the settings (time zone, start-time choices, hours choices, officer role…).

After creating a raid, the officer sees its time twice: in their own time zone *and* the server's, so a time-zone mix-up shows right away.

The bot is an HTTP-interactions bot: no always-on process, so it shows as offline in the member list. Timed steps go through Upstash QStash, and a daily Vercel cron catches up on anything missed.

## Set up

You need free accounts on Discord's Developer Portal, Vercel, Neon (Postgres) and Upstash (QStash). Neon and Upstash can be added from inside Vercel (Storage / Marketplace), which fills in their keys for you.

1. **Discord app** at <https://discord.com/developers/applications> → *New Application*. From it you need the **Application ID** and **Public Key** (General Information), the **Bot Token** (Bot → Reset Token) and the **Client Secret** (OAuth2). No privileged intents.
2. **Vercel project** from this repo. Add Neon and Upstash QStash to it.
3. **Environment variables.** Copy `.env.example` to `.env`, fill it in, and run `npm run env:push` (pushes every filled-in key to Vercel as a hidden value, never printing it; `.env` stays out of git and deploys). Or add them by hand in Vercel (Project → Settings → Environment Variables):

   | Name | What |
   |---|---|
   | `DISCORD_APP_ID` | Application ID |
   | `DISCORD_PUBLIC_KEY` | Public Key |
   | `DISCORD_BOT_TOKEN` | Bot token (secret) |
   | `DISCORD_CLIENT_SECRET` | OAuth2 client secret (secret) |
   | `SESSION_SECRET` | Random string that signs the login cookie: `openssl rand -hex 32` |
   | `CRON_SECRET` | Random string for the daily catch-up job: `openssl rand -hex 32` |
   | `DATABASE_URL` | From Neon |
   | `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | From Upstash QStash |
   | `PUBLIC_URL` | Optional: your custom domain, e.g. `https://raids.example.com` (default: the Vercel production address) |

   Redeploy after adding them. The start page lists anything still missing.
4. **Back in the Developer Portal**: General Information → *Interactions Endpoint URL* = `https://<your-site>/api/interactions`; OAuth2 → *Redirects* → add `https://<your-site>/api/auth/callback`.
5. **Invite the bot** with the link on the website (it asks for View Channels, Manage Channels, Send Messages, Embed Links, Read Message History and Pin Messages). Someone with *Manage Server* approves it.
6. **Log in on the website**, pick the server, set the time zone, and post the panel in an officers-only channel.
7. **Spec icons (optional):** `npm run emojis` uploads the 28 spec icons as the bot's own emojis (once per bot; uses `.env`). Without them sign-ups still work, just without icons. The icons are World of Warcraft spell icons, © Blizzard Entertainment, fetched from Wowhead's icon CDN at upload time; none are stored in this repo.

Who can create and manage raids (in Discord and on the website): members with *Manage Events*, *Manage Server* or *Administrator*, members with the officer role picked in settings, and whoever created that raid.

## Develop

```sh
npm install
npm test          # vitest: core logic, the full button flows against a fake Discord, signatures, login cookie
npm run build
```

`lib/core.ts` is the logic (settings, form choices, roster, timing) with no Discord in it; `lib/raids.ts` is what the bot does; `lib/interactions.ts` handles buttons and forms; `lib/store.ts` is Postgres (and an in-memory copy for tests); `app/` is the website and API routes.


## License

MIT
