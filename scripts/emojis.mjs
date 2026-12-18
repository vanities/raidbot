// Uploads the spec icons as the bot's own (application) emojis, so sign-ups show them in every server.
// Run once per bot: `npm run emojis`. Skips emojis that already exist; reads DISCORD_APP_ID + DISCORD_BOT_TOKEN from .env.
// The icons are WoW's spell icons from Wowhead's icon CDN (© Blizzard Entertainment), fetched at upload time, not stored here.
import { readFileSync } from "node:fs";

const env = { ...Object.fromEntries(readFileSync(".env", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/))
  .filter(Boolean).map((m) => [m[1], m[2].replace(/^"(.*)"$/, "$1")])), ...process.env };
// the spec table lives in lib/core.ts (TypeScript): read its spec(...) lines
const SPECS = [...readFileSync("lib/core.ts", "utf8").matchAll(/spec\("(\w+)", "(\w+)", "([^"]+)", "(\w+)"\)/g)]
  .map((m) => ({ key: m[2], label: m[3], icon: m[4] }));
const emojiName = (s) => `rb_${s.key}`;

const API = "https://discord.com/api/v10";
const H = { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" };
const have = new Set((await (await fetch(`${API}/applications/${env.DISCORD_APP_ID}/emojis`, { headers: H })).json()).items.map((e) => e.name));
let added = 0;
for (const s of SPECS) {
  const name = emojiName(s);
  if (have.has(name)) continue;
  const img = await fetch(`https://wow.zamimg.com/images/wow/icons/large/${s.icon}.jpg`);
  if (!img.ok) { console.log(`skip ${name}: icon ${img.status}`); continue; }
  const image = `data:image/jpeg;base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
  for (;;) {
    const res = await fetch(`${API}/applications/${env.DISCORD_APP_ID}/emojis`, { method: "POST", headers: H, body: JSON.stringify({ name, image }) });
    if (res.status === 429) {
      const wait = 1000 * ((await res.json()).retry_after ?? 1);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) console.log(`fail ${name}: ${res.status} ${(await res.text()).slice(0, 200)}`); else added++;
    break;
  }
}
console.log(`${added} added, ${have.size} already there, ${SPECS.length} specs`);
