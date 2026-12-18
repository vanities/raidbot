// The logged-in officer, for pages and server actions.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, unsign, type Session } from "./auth";
import { env } from "./env";

export async function session(): Promise<Session | null> {
  return unsign((await cookies()).get(SESSION_COOKIE)?.value, env("sessionSecret"), Math.floor(Date.now() / 1000));
}

/** The session, if it may manage this server; otherwise back to the start page. */
export async function requireGuild(guildId: string) {
  const s = await session();
  const g = s?.guilds.find((x) => x.id === guildId);
  if (!s || !g) redirect("/");
  return { session: s, guild: g };
}
