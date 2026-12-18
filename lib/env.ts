// Reads the keys Vercel holds (Project > Settings > Environment Variables) and builds the bot's pieces.
import { Discord } from "./discord";
import type { Deps } from "./raids";
import { QStash } from "./schedule";
import { PgStore, type Store } from "./store";

export const NAMES = {
  appId: "DISCORD_APP_ID", publicKey: "DISCORD_PUBLIC_KEY", botToken: "DISCORD_BOT_TOKEN",
  clientSecret: "DISCORD_CLIENT_SECRET", sessionSecret: "SESSION_SECRET", database: "DATABASE_URL",
  qstashToken: "QSTASH_TOKEN", qstashCurrent: "QSTASH_CURRENT_SIGNING_KEY", qstashNext: "QSTASH_NEXT_SIGNING_KEY",
  cronSecret: "CRON_SECRET",
} as const;

export const env = (k: keyof typeof NAMES) => process.env[NAMES[k]] ?? "";
export const missing = () => (Object.keys(NAMES) as (keyof typeof NAMES)[]).filter((k) => !env(k)).map((k) => NAMES[k]);

/** The site's public address: PUBLIC_URL if set, else the production address Vercel provides. */
export function baseUrl() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

let store: Store | null = null;
export function deps(): Deps {
  store ??= new PgStore(env("database"));
  return {
    store,
    discord: new Discord(env("botToken"), env("appId")),
    scheduler: new QStash(env("qstashToken"), `${baseUrl()}/api/jobs`, process.env.QSTASH_URL || undefined),
    nowS: () => Math.floor(Date.now() / 1000),
  };
}
