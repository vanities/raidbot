import { type NextRequest, NextResponse } from "next/server";
import { login, SESSION_COOKIE, SESSION_HOURS, sign, STATE_COOKIE } from "@/lib/auth";
import { baseUrl, deps, env } from "@/lib/env";

export async function GET(req: NextRequest) {
  const state = req.cookies.get(STATE_COOKIE)?.value;
  const code = req.nextUrl.searchParams.get("code");
  const fail = () => {
    const r = NextResponse.redirect(`${baseUrl()}/?error=login`, 302);
    r.cookies.delete(STATE_COOKIE);
    return r;
  };
  if (!code || !state || req.nextUrl.searchParams.get("state") !== state) return fail();
  try {
    const d = deps();
    const session = await login(code, { clientId: env("appId"), clientSecret: env("clientSecret"),
                                        redirect: `${baseUrl()}/api/auth/callback`, bot: d.discord, store: d.store,
                                        nowS: d.nowS() });
    const res = NextResponse.redirect(`${baseUrl()}/`, 302);
    res.cookies.delete(STATE_COOKIE);
    res.cookies.set(SESSION_COOKIE, await sign(session, env("sessionSecret")), {
      httpOnly: true, secure: baseUrl().startsWith("https"), sameSite: "lax", maxAge: SESSION_HOURS * 3600, path: "/" });
    return res;
  } catch (e) {
    console.error(e);
    return fail();
  }
}
