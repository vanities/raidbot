// The raid's note (shown on its sign-up post), edited on the website.
export default function RaidNote({ note }: { note: string }) {
  return (
    <textarea name="note" defaultValue={note} maxLength={400} rows={2} placeholder="Note on the sign-up (optional)"
      style={{ width: "100%", margin: "6px 0", background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line)",
               borderRadius: 6, padding: 6, font: "inherit" }} />
  );
}
