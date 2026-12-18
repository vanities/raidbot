// Daily backup for the timer (vercel.json): ends or opens anything overdue.
import { deps, env } from "@/lib/env";
import { sweep } from "@/lib/raids";

export async function GET(req: Request) {
  if (!env("cronSecret") || req.headers.get("authorization") !== `Bearer ${env("cronSecret")}`) {
    return new Response("no", { status: 401 });
  }
  return Response.json({ done: await sweep(deps()) });
}
