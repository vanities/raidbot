"use client";
// Select all / Clear all for a group of checkboxes with the same name, with an optional cap (Discord dropdowns hold
// at most 25 choices) shown as a live count. `pmOnly` makes "select all" pick 12:00 PM-11:30 PM.
import { useEffect, useRef, useState } from "react";

export default function CheckAll({ name, max, pmOnly }: { name: string; max?: number; pmOnly?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState<number | null>(null);
  const boxes = () => [...(ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>(
    `input[type=checkbox][name="${name}"]`) ?? [])];
  const recount = () => setCount(boxes().filter((c) => c.checked).length);
  useEffect(() => {
    const form = ref.current?.closest("form");
    recount();
    form?.addEventListener("change", recount);
    return () => form?.removeEventListener("change", recount);
  });
  const set = (on: boolean) => () => {
    boxes().forEach((c) => { c.checked = on && (!pmOnly || c.value >= "12:00"); });
    recount();
  };
  const over = max !== undefined && count !== null && count > max;
  return (
    <span ref={ref} className="row" style={{ display: "inline-flex", marginLeft: 8, fontWeight: 400 }}>
      <button type="button" className="btn gray small" onClick={set(true)}>{pmOnly ? "All PM" : "Select all"}</button>
      <button type="button" className="btn gray small" onClick={set(false)}>Clear all</button>
      {max !== undefined && count !== null && (
        <span className="small" style={{ color: over ? "var(--bad)" : "var(--muted)" }}>
          {count} picked (max {max}{over ? " - Discord dropdowns can't hold more; the latest ones are kept" : ""})
        </span>
      )}
    </span>
  );
}
