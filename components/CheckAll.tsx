"use client";
// "Select all / Clear all" for a group of checkboxes with the same name.
export default function CheckAll({ name }: { name: string }) {
  const set = (on: boolean) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.form?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`)
      .forEach((c) => { c.checked = on; });
  };
  return (
    <span className="row" style={{ display: "inline-flex", marginLeft: 8 }}>
      <button type="button" className="btn gray small" onClick={set(true)}>Select all</button>
      <button type="button" className="btn gray small" onClick={set(false)}>Clear all</button>
    </span>
  );
}
