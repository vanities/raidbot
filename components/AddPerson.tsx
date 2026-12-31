"use client";
// Website roster: sign someone up by their Discord name. Shows what happened (added, nobody by that name, several match).
import { useActionState } from "react";

export default function AddPerson({ action, specs }: {
  action: (prev: string, f: FormData) => Promise<string>; specs: [string, string[]][];
}) {
  const [msg, run, pending] = useActionState(action, "");
  return (
    <form action={run} className="row small" style={{ marginTop: 6 }}>
      <input name="who" placeholder="Discord username or server nickname" required maxLength={40} style={{ width: 230 }}
        title="The start of their Discord username or server nickname is enough if only one person matches" />
      <select name="spec" required defaultValue="">
        <option value="" disabled>spec…</option>
        {specs.map(([role, list]) => (
          <optgroup key={role} label={role}>{list.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
        ))}
      </select>
      <button className="btn gray small" disabled={pending}>{pending ? "Adding…" : "➕ Add"}</button>
      {msg && <span className={msg.startsWith("✅") ? "" : "muted"}>{msg}</span>}
    </form>
  );
}
