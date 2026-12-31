import Link from "next/link";
import { DateTime } from "luxon";
import AddPerson from "@/components/AddPerson";
import CheckAll from "@/components/CheckAll";
import ConfirmButton from "@/components/ConfirmButton";
import RaidNote from "@/components/RaidNote";
import LocalTime from "@/components/LocalTime";
import TzReporter from "@/components/TzReporter";
import { QUOTA_ICON, QUOTA_KEYS, QUOTA_LABEL, REPEAT_LABEL, type Quotas, type Repeat, endTs, zoneName, fmtHours, ROLE_ICON, ROLES, isIn, specsFor, split, time12, type Raid, type Role, type Settings } from "@/lib/core";
import { inviteUrl } from "@/lib/discord";
import { deps, env } from "@/lib/env";
import { sweep } from "@/lib/raids";
import { requireGuild } from "@/lib/session";
import { addSignupAction, benchAction, endRaidAction, postPanelAction, removeSignupAction, saveSettings, updateRaidAction } from "./actions";

export const dynamic = "force-dynamic";

const US_ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles",
                  "America/Anchorage", "Pacific/Honolulu"];
const KEEP = [1, 2, 3, 4, 5, 6, 8, 10, 12, 24];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const serverTime = (ts: number, s: Settings) => DateTime.fromSeconds(ts).setZone(s.tz).toFormat("ccc LLL d, h:mm a ZZZZ");

export default async function GuildPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { guild, session: me } = await requireGuild(id);
  const boss = !!guild.manager;          // managers: settings + everyone's raids; creators: only their own raids
  const d = deps();
  await sweep(d, id).catch(() => undefined);   // catch up on anything the timer missed
  const [s, active, recent, panel, channels, roles] = await Promise.all([
    d.store.settings(id), d.store.active(id), d.store.recent(id, 20), d.store.panel(id),
    d.discord.channels(id).catch(() => []), d.discord.roles(id).catch(() => []),
  ]);
  const managerRoles = roles.filter((r) => !r.managed && r.id !== id).sort((a, b) => b.position - a.position);
  const text = channels.filter((c) => c.type === 0).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const zones = [...US_ZONES, ...Intl.supportedValuesOf("timeZone").filter((z) => !US_ZONES.includes(z))];
  const nowZone = DateTime.now().setZone(s.tz);
  const cannotSee = channels.length === 0;

  return (
    <>
      <div className="top">
        <div><Link href="/" className="small">← servers</Link><h1>{guild.name}</h1></div>
        <div className="muted small" style={{ textAlign: "right" }}>
          Server time: {nowZone.toFormat("ccc h:mm a")} {zoneName(s.tz, Date.now())}<br /><TzReporter /></div>
      </div>

      {cannotSee && (
        <div className="notice">I can&apos;t see this server&apos;s channels. Make sure the bot is still in it:{" "}
          <a href={inviteUrl(env("appId"))}>invite link</a>.</div>
      )}

      <div className="card">
        <h2>Upcoming raids</h2>
        {active.length === 0 ? <p className="muted">None yet - officers click <b>Create raid</b> on the panel in Discord.</p> : (
          <table>
            <thead><tr><th>Raid</th><th>Starts</th><th>Signed up</th><th>Channels deleted</th><th /></tr></thead>
            <tbody>{active.map((r) => <RaidRow key={r.id} r={r} s={s} guildId={id} canEdit={boss || r.creatorId === me.uid} />)}</tbody>
          </table>
        )}
      </div>

      {!boss && <p className="muted small">You can change the raids you created. Settings are for officers.</p>}
      {boss && <><div className="card">
        <h2>Raid panel</h2>
        <p className="small muted">The <b>Create raid</b> button and the list of upcoming raids. Put it in an officers-only
          channel. {panel ? <>Now in <a href={`https://discord.com/channels/${id}/${panel.channelId}`}>
            #{text.find((c) => c.id === panel.channelId)?.name ?? "deleted channel"}</a>.</> : "Not posted yet."}</p>
        <form action={postPanelAction.bind(null, id)} className="row">
          <select name="channel" defaultValue={panel?.channelId ?? ""} required>
            <option value="" disabled>Pick a channel…</option>
            {text.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
          </select>
          <button className="btn">{panel ? "Move / re-post panel" : "Post panel"}</button>
        </form>
      </div>

      <div className="card">
        <h2>Settings</h2>
        <form action={saveSettings.bind(null, id)}>
          <label className="field"><span>Time zone</span>
            <select name="tz" defaultValue={s.tz}>{zones.map((z) => <option key={z}>{z}</option>)}</select>
            <span className="hint">Server time. Everyone sees raid times in their own time zone in Discord; the Create raid
              form uses each officer&apos;s own zone once they&apos;ve logged in here, and this one otherwise.</span></label>

          <label className="field"><span>Pre-picked start time</span>
            <select name="defaultTime" defaultValue={s.defaultTime}>
              {TIMES.map((t) => <option key={t} value={t}>{time12(t)}</option>)}
            </select>
            <span className="hint">Server time. The Create raid form offers every half hour with AM/PM and starts on this one,
              shown in each officer&apos;s own time zone once they&apos;ve logged in here.</span></label>

          <label className="row"><input type="checkbox" name="confirm" defaultChecked={s.confirm} />
            Show officers a &quot;✅ Created&quot; message after they create or edit a raid
            <span className="hint">(off: the form just closes; errors still show)</span></label>

          <label className="field"><span>Instances in the Create raid form</span>
            <textarea name="instances" rows={8} defaultValue={s.instances.join("\n")}
              style={{ width: "100%", background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 6, padding: 6, font: "inherit" }} />
            <span className="hint">One per line, top to bottom, max 25 (Discord&apos;s limit). Officers can also type any name in the form.</span></label>

          <div className="row">
            <label className="field"><span>Delete the raid&apos;s channels</span>
              <select name="keepHours" defaultValue={String(s.keepHours)}>
                {[...new Set([...KEEP, s.keepHours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{fmtHours(h)} hours after the start</option>)}
              </select></label>
            <label className="field"><span>Voice opens</span>
              <select name="leadMin" defaultValue={String(s.leadMin)}>
                {[0, 5, 10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m ? `${m} min before` : "at the start"}</option>)}
              </select></label>
            <label className="field"><span>Days to pick from</span>
              <select name="daysAhead" defaultValue={String(s.daysAhead)}>
                {[7, 10, 14, 21, 25].map((n) => <option key={n} value={n}>next {n} days</option>)}
              </select></label>
            <label className="field"><span>Raid size</span>
              <input name="defaultSize" type="number" min={1} max={80} placeholder="no cap" defaultValue={s.defaultSize ?? ""} />
              <span className="hint">Past this, sign-ups go to the bench.</span></label>
          </div>
          <div className="field"><span>Max per role (blank = no limit)</span>
            <QuotaInputs q={s.quotas} />
            <span className="hint">E.g. size 10 with 2 tanks, 2 healers and ⚔️ 6 DPS (melee + ranged together): the 3rd tank
              goes to the bench. New raids start with these; each raid can be changed above.</span></div>

          <div className="row">
          </div>
          <div className="field"><span>Who can manage every raid <CheckAll name="managers" /></span>
            <div className="grid">{managerRoles.map((r) => (
              <label key={r.id}><input type="checkbox" name="managers" value={r.id} defaultChecked={s.managerRoles.includes(r.id)} /> {r.name}</label>
            ))}</div>
            <span className="hint">Can edit, end and repeat anyone&apos;s raid, and change these settings. Admins and Manage Server always can.</span></div>
          <div className="field"><span>Who can create raids <CheckAll name="roles" /></span>
            <div className="grid">{managerRoles.map((r) => (
              <label key={r.id}><input type="checkbox" name="roles" value={r.id} defaultChecked={s.officerRoles.includes(r.id)} /> {r.name}</label>
            ))}</div>
            <label style={{ display: "block", marginTop: 8 }}><input type="checkbox" name="allowManageEvents"
              defaultChecked={s.allowManageEvents} /> Also anyone with the <b>Manage Events</b> permission</label>
            <span className="hint">These people get the Create raid button, and can edit or end only the raids they created
              (here and in Discord). Managers above can always create too.</span></div>
          <div className="row">
            <label className="field"><span>Raid channels go in</span>
              <select name="categoryId" defaultValue={s.categoryId}>
                <option value="">a category named &quot;{s.category}&quot; (made if missing)</option>
                {channels.filter((c) => c.type === 4).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
                  .map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input type="hidden" name="category" value={s.category} />
              <span className="hint">The raid&apos;s text and voice channels are created here and copy its permissions.
                The bot needs View Channel and Manage Channels in it.</span></label>
          </div>
          <button className="btn">Save settings</button>
        </form>
      </div></>}

      <div className="card">
        <h2>Past raids {boss && <a className="small" href={`/g/${id}/export`} style={{ fontWeight: 400 }}>⬇ CSV of all sign-ups</a>}</h2>
        {recent.length === 0 ? <p className="muted">None yet.</p> : (
          <table>
            <thead><tr><th>Raid</th><th>Started</th><th>Signed up</th></tr></thead>
            <tbody>{recent.map((r) => {
              const g = split(r.signups, r.size, r.quotas);
              return <tr key={r.id}><td>{r.title}</td><td>{serverTime(r.startTs, s)}</td>
                <td><Roster r={r} label={`${g.tank.length + g.heal.length + g.melee.length + g.ranged.length} in`} /></td></tr>;
            })}</tbody>
          </table>
        )}
      </div>
    </>
  );
}

function RaidRow({ r, s, guildId, canEdit }: { r: Raid; s: Settings; guildId: string; canEdit: boolean }) {
  const g = split(r.signups, r.size, r.quotas);
  const n = g.tank.length + g.heal.length + g.melee.length + g.ranged.length;
  return (
    <tr>
      <td><b>{r.title}</b>{r.repeat !== "none" && <span className="muted small"> 🔁 weekly{r.skipNext ? " (skipping next)" : ""}</span>} <span className={`pill ${r.state}`}>{r.state === "live" ? "voice open" : "planned"}</span><br />
        {r.chatId && <a className="small" href={`https://discord.com/channels/${guildId}/${r.chatId}`}>open in Discord</a>}</td>
      <td>{serverTime(r.startTs, s)}<br /><LocalTime ts={r.startTs} /></td>
      <td>{(Object.keys(ROLES) as Role[]).map((k) => `${ROLE_ICON[k]} ${g[k].length}`).join("  ")}<br />
        <Roster r={r} label={`${n}${r.size ? `/${r.size}` : ""} in, ${g.bench.length} bench`}
                guildId={canEdit ? guildId : undefined} />
        {canEdit ? <form action={updateRaidAction.bind(null, guildId, r.id)} className="small" style={{ marginTop: 6 }}>
          <QuotaInputs q={r.quotas} />
          <div className="row">size <input name="size" type="number" min={1} max={80} placeholder="no cap"
            defaultValue={r.size ?? ""} style={{ width: 80 }} /></div>
          <div className="row">delete channels <select name="keepHours" defaultValue={String(r.keepHours)}>
            {[...new Set([...KEEP, r.keepHours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{fmtHours(h)}h after the start</option>)}
          </select></div>
          <div className="row"><select name="repeat" defaultValue={r.repeat}>
            {(Object.keys(REPEAT_LABEL) as Repeat[]).map((k) => <option key={k} value={k}>{k === "none" ? "" : "🔁 "}{REPEAT_LABEL[k]}</option>)}
          </select>
          <label><input type="checkbox" name="skipNext" defaultChecked={r.skipNext} /> skip next week</label></div>
          <RaidNote note={r.note} />
          <button className="btn gray small">Save</button>
        </form> : null}</td>
      <td>{serverTime(endTs(r), s)}<br /><span className="muted small">{fmtHours(r.keepHours)}h after the start</span></td>
      <td>{canEdit && <form action={endRaidAction.bind(null, guildId, r.id)}>
        <button className="btn red small" title={r.repeat === "none" ? "Deletes the raid's chat and voice channels now"
          : "Deletes this week's channels now and posts next week's"}>End now</button></form>}</td>
    </tr>
  );
}

const SPEC_GROUPS = (Object.keys(ROLES) as Role[]).map((k) => [ROLES[k], specsFor(k).map((sp) => sp.label)] as [string, string[]]);

/** With `guildId` (people who may change the raid): next to each person a bench / put back button (if they're signed up
 *  as in) and a remove button, and under the list a form to sign someone up. */
function Roster({ r, label, guildId }: { r: Raid; label: string; guildId?: string }) {
  const g = split(r.signups, r.size, r.quotas);
  const groups: [string, typeof r.signups][] = [
    ...(Object.keys(ROLES) as Role[]).map((k) => [`${ROLE_ICON[k]} ${ROLES[k]}`, g[k]] as [string, typeof r.signups]),
    ["🪑 Bench", g.bench], ["✖️ Absent", g.absent],
  ];
  return (
    <details><summary>{label}</summary>
      {groups.filter(([, list]) => list.length).map(([name, list]) => (
        <div key={name} className="small"><b>{name}</b>: {!guildId
          ? list.map((x) => `${x.name}${x.cls ? ` (${x.cls})` : ""}`).join(", ")
          : list.map((x) => (
            <form key={x.userId} style={{ display: "inline-block", marginRight: 10 }}>
              {x.char || x.name}{x.cls ? ` (${x.cls})` : ""}{x.status === "tentative" ? " (own choice)" : ""}{" "}
              {isIn(x.status) && <button className="btn gray small" style={{ padding: "0 6px" }}
                formAction={benchAction.bind(null, guildId, r.id, x.userId, !x.bench)}
                title={x.bench ? "Back in line (in sign-up order)" : "Move to the bench; the next in line takes the spot"}>
                {x.bench ? "↩ put back" : "🪑 bench"}</button>}{" "}
              <ConfirmButton className="btn gray small" style={{ padding: "0 6px" }}
                formAction={removeSignupAction.bind(null, guildId, r.id, x.userId)}
                ask={`Take ${x.char || x.name} off ${r.title}? They lose their place in line.`}
                title="Take them off the raid altogether (they can sign up again themselves)">✕</ConfirmButton>
            </form>))}</div>
      ))}
      {guildId && <AddPerson action={addSignupAction.bind(null, guildId, r.id)} specs={SPEC_GROUPS} />}
    </details>
  );
}

function QuotaInputs({ q }: { q: Quotas }) {
  return (
    <div className="row small">{QUOTA_KEYS.map((k) => (
      <label key={k} title={`Max ${QUOTA_LABEL[k]}`}>{QUOTA_ICON[k]} <input name={`q_${k}`} type="number" min={0} max={80} placeholder="any"
        defaultValue={q[k] ?? ""} style={{ width: 56 }} /></label>
    ))}</div>
  );
}
