"use client";
// A time in the viewer's own time zone (rendered in the browser, so it uses their clock settings).
import { useEffect, useState } from "react";

export default function LocalTime({ ts }: { ts: number }) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(new Date(ts * 1000).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric",
                                                            hour: "numeric", minute: "2-digit", timeZoneName: "short" }));
  }, [ts]);
  return <span className="muted">{text ? `${text} your time` : ""}</span>;
}
