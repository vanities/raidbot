// "Log in with Discord" for the website, and a signed session cookie. Officers only: at login we check, for every
// server the bot is in, whether this person has Manage Events / Manage Server / Admin or the server's officer role.
import { API, canCreate, canManage, Discord } from "./discord";
import type { Store } from "./store";

export type Guild = { id: string; name: string; icon: string | null; manager?: boolean };   // manager: settings + all raids
export type Session = { uid: string; name: string; avatar: string | null; guilds: Guild[]; exp: number };

export const SESSION_COOKIE = "rb_session";
export const STATE_COOKIE = "rb_state";
export const SESSION_HOURS = 12;
export const SCOPES = "identify guilds guilds.members.read";

const enc = new TextEncoder();
const b64url = (b: Uint8Array | string) =>
  Buffer.from(typeof b === "string" ? enc.encode(b) : b).toString("base64url");

async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i];
  return x === 0;
}

export async function sign(s: Session, secret: string) {
  const body = b64url(JSON.stringify(s));
  return `${body}.${b64url(await hmac(secret, body))}`;
}

export async function unsign(cookie: string | undefined, secret: string, nowS: number): Promise<Session | null> {
  if (!cookie || !secret) return null;
  const [body, mac] = cookie.split(".");
  if (!body || !mac) return null;
  if (!sameBytes(Buffer.from(mac, "base64url"), await hmac(secret, body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
    return s.exp > nowS ? s : null;
  } catch {
    return null;
  }
}

export const authorizeUrl = (clientId: string, redirect: string, state: string) =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: clientId, response_type: "code", redirect_uri: redirect, scope: SCOPES, state, prompt: "none" })}`;

type UserGuild = { id: string; name: string; icon: string | null; permissions: string };

/** Code from Discord's redirect -> who this is and which of the bot's servers they may manage. */
export async function login(code: string, o: { clientId: string; clientSecret: string; redirect: string; bot: Discord;
                                               store: Store; nowS: number; f?: typeof fetch }): Promise<Session> {
  const f = o.f ?? fetch;
  const tok = await f(`${API}/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, grant_type: "authorization_code",
                                code, redirect_uri: o.redirect }),
  });
  if (!tok.ok) throw new Error(`Discord login failed (${tok.status})`);
  const { access_token } = (await tok.json()) as { access_token: string };
  const get = async <T,>(path: string): Promise<T> => {
    const r = await f(API + path, { headers: { Authorization: `Bearer ${access_token}` } });
    if (!r.ok) throw new Error(`Discord ${path} failed (${r.status})`);
    return r.json() as Promise<T>;
  };
  const me = await get<{ id: string; username: string; global_name?: string | null; avatar: string | null }>("/users/@me");
  const theirs = await get<UserGuild[]>("/users/@me/guilds");
  const botIn = new Set((await o.bot.botGuilds()).map((g) => g.id));
  const guilds: Guild[] = [];
  for (const g of theirs.filter((g) => botIn.has(g.id))) {
    const p = BigInt(g.permissions);
    const s = await o.store.settings(g.id);
    let roles: string[] = [];
    if (!canManage(p, [], s) && (s.officerRoles.length || s.managerRoles.length)) {
      roles = (await get<{ roles: string[] }>(`/users/@me/guilds/${g.id}/member`)
        .catch(() => ({ roles: [] as string[] }))).roles;
    }
    if (canCreate(p, roles, s)) guilds.push({ id: g.id, name: g.name, icon: g.icon, manager: canManage(p, roles, s) });
  }
  return { uid: me.id, name: me.global_name || me.username, avatar: me.avatar, guilds,
           exp: o.nowS + SESSION_HOURS * 3600 };
}
