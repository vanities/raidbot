import { NextResponse } from "next/server";
import { authorizeUrl, STATE_COOKIE } from "@/lib/auth";
import { baseUrl, env } from "@/lib/env";

export async function GET() {
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(authorizeUrl(env("appId"), `${baseUrl()}/api/auth/callback`, state), 302);
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, secure: baseUrl().startsWith("https"), sameSite: "lax",
                                         maxAge: 600, path: "/" });
  return res;
}
