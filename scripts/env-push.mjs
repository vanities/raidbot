// npm run env:push  - copies every filled-in key from .env to Vercel (production), as hidden values.
// Values are passed on stdin and never printed. DATABASE_URL and QSTASH_* are skipped: the Neon and Upstash
// integrations manage those in Vercel (they're in .env for local use only).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const KEYS = ["DISCORD_APP_ID", "DISCORD_PUBLIC_KEY", "DISCORD_BOT_TOKEN", "DISCORD_CLIENT_SECRET", "SESSION_SECRET",
              "CRON_SECRET", "PUBLIC_URL"];
const env = Object.fromEntries(readFileSync(".env", "utf8").split("\n")
  .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean)
  .map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, "$2")]));

let pushed = 0;
for (const k of KEYS) {
  if (!env[k]) { if (k !== "PUBLIC_URL") console.log(`  skip  ${k} (empty in .env)`); continue; }
  const r = spawnSync("vercel", ["env", "add", k, "--environment", "production", "--sensitive", "--force"],
                      { input: env[k], stdio: ["pipe", "ignore", "pipe"] });
  console.log(r.status === 0 ? `  saved ${k}` : `  FAILED ${k}: ${String(r.stderr).trim().split("\n").pop()}`);
  pushed += r.status === 0 ? 1 : 0;
}
console.log(pushed ? "\nRedeploy so the site picks them up:  npm run deploy" : "\nNothing pushed.");
