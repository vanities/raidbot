// Redraws every open raid's sign-up post (after a change to how posts look). Run: npm run refresh
import { deps } from "../lib/env";
import { refreshSignup, refreshPanel } from "../lib/raids";

const d = deps();
const raids = await d.store.active();
for (const r of raids) {
  await refreshSignup(d, r.id).then(() => console.log(`raid ${r.id}: redrawn`), (e) => console.log(`raid ${r.id}: ${e}`));
}
for (const g of new Set(raids.map((r) => r.guildId))) await refreshPanel(d, g).catch(() => {});
console.log(`${raids.length} raid(s)`);
