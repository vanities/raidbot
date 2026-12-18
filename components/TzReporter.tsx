"use client";
// Tells the server this officer's time zone (the browser's), once per visit, and shows it.
import { useEffect, useState } from "react";
import { reportTz } from "@/app/actions";

export default function TzReporter() {
  const [tz, setTz] = useState("");
  useEffect(() => {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setTz(z);
    reportTz(z).catch(() => undefined);
  }, []);
  return tz ? <span className="muted small">Your time zone: {tz.replace(/_/g, " ")} - the Create raid form in Discord uses it for you</span> : null;
}
