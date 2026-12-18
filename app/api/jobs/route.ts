// QStash calls this at the times booked for each raid (open voice, delete channels).
import { baseUrl, deps, env } from "@/lib/env";
import { runJob } from "@/lib/raids";
import { verifyQStash, type Job } from "@/lib/schedule";

export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.text();
  const ok = await verifyQStash(env("qstashCurrent"), env("qstashNext"), req.headers.get("upstash-signature"), body,
                                `${baseUrl()}/api/jobs`);
  if (!ok) return new Response("bad signature", { status: 401 });
  return Response.json({ result: await runJob(deps(), JSON.parse(body) as Job) });
}
