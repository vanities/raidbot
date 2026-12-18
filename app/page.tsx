import Link from "next/link";
import { inviteUrl } from "@/lib/discord";
import { baseUrl, env, missing } from "@/lib/env";
import { session } from "@/lib/session";
import TzReporter from "@/components/TzReporter";

export const dynamic = "force-dynamic";

const icon = (g: { id: string; icon: string | null }) =>
  g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64` : null;

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const need = missing();
  const me = need.includes("SESSION_SECRET") ? null : await session();
  const { error } = await searchParams;
  return (
    <>
      <div className="top">
        <div><h1>📅 Raid planner</h1><div className="muted">Discord raid sign-ups with a channel per raid</div></div>
        {me && (
          <form action="/api/auth/logout" method="post" className="row">
            {me.avatar && <img className="avatar" alt="" src={`https://cdn.discordapp.com/avatars/${me.uid}/${me.avatar}.png?size=64`} />}
            <span>{me.name}</span><button className="btn gray small">Log out</button>
          </form>
        )}
      </div>

      {need.length > 0 && (
        <div className="card">
          <h2>Setup isn&apos;t finished</h2>
          <p>These settings are missing in Vercel (Project → Settings → Environment Variables):</p>
          <ul>{need.map((n) => <li key={n}><code>{n}</code></li>)}</ul>
          <p className="small muted">Discord&apos;s Developer Portal also needs, for this app:<br />
            Interactions Endpoint URL: <code>{baseUrl()}/api/interactions</code><br />
            OAuth2 Redirect: <code>{baseUrl()}/api/auth/callback</code></p>
        </div>
      )}
      {error === "login" && <div className="notice">Login didn&apos;t work - try again.</div>}

      {!me ? (
        <div className="card">
          <p>Officers log in with Discord to plan raids and change settings.</p>
          <a className="btn" href="/api/auth/login">Log in with Discord</a>
        </div>
      ) : (
        <div className="card">
          <h2>Your servers</h2>
          <p><TzReporter /></p>
          {me.guilds.length ? (
            <div className="servers">
              {me.guilds.map((g) => (
                <Link key={g.id} href={`/g/${g.id}`}>
                  {icon(g) ? <img alt="" src={icon(g)!} /> : <span className="avatar pill">{g.name[0]}</span>}
                  <span>{g.name}</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="muted">No servers yet. You see a server here when the bot is in it and you have Manage Events,
              Manage Server, Admin or the server&apos;s officer role. Log out and back in after changes.</p>
          )}
          {env("appId") && (
            <p className="small">Add the bot to a server: <a href={inviteUrl(env("appId"))}>invite link</a>{" "}
              <span className="muted">(needs someone with Manage Server)</span></p>
          )}
        </div>
      )}
      <p className="small muted"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> ·{" "}
        <a href="https://github.com/vanities/raidbot">Source code</a></p>
    </>
  );
}
