// CSV of every raid's sign-ups (upcoming and the last 500 past), for officers.
import { DateTime } from "luxon";
import { split, type Raid } from "@/lib/core";
import { deps } from "@/lib/env";
import { requireGuild } from "@/lib/session";

const cell = (v: unknown) => {
  const t = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;          // no spreadsheet formulas from names
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireGuild(id, true);
  const d = deps();
  const s = await d.store.settings(id);
  const raids: Raid[] = [...await d.store.active(id), ...await d.store.recent(id, 500)];
  const rows = [["raid", "start (server time)", "state", "user id", "name", "character", "role", "spec", "status", "roster"]];
  for (const r of raids) {
    const g = split(r.signups, r.size, r.quotas);
    const where = (u: string) => (g.bench.some((x) => x.userId === u) ? "bench"
      : [g.tank, g.heal, g.melee, g.ranged].some((l) => l.some((x) => x.userId === u)) ? "roster" : "");
    const start = DateTime.fromSeconds(r.startTs).setZone(s.tz).toFormat("yyyy-LL-dd HH:mm");
    for (const x of r.signups) rows.push([r.title, start, r.state, x.userId, x.name, x.char ?? "", x.role ?? "", x.cls ?? "", x.status, where(x.userId)]);
  }
  const csv = rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="raid-signups-${DateTime.now().toFormat("yyyy-LL-dd")}.csv"` } });
}
