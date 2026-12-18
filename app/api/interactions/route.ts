// Discord sends every button press and form here (Developer Portal > General Information > Interactions Endpoint URL).
import { after } from "next/server";
import { deps, env } from "@/lib/env";
import { handle, type Interaction } from "@/lib/interactions";
import { verifyDiscord } from "@/lib/verify";

export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.text();
  const ok = await verifyDiscord(env("publicKey"), req.headers.get("x-signature-ed25519"),
                                 req.headers.get("x-signature-timestamp"), body);
  if (!ok) return new Response("bad signature", { status: 401 });
  const res = await handle(JSON.parse(body) as Interaction, deps());
  if (res.after) after(res.after);
  return Response.json(res.body);
}
