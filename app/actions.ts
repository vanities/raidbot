"use server";
// Remembers a logged-in officer's own time zone (from their browser), so the Discord form can use it.
import { validTz } from "@/lib/core";
import { deps } from "@/lib/env";
import { session } from "@/lib/session";

export async function reportTz(tz: string) {
  const me = await session();
  if (!me || !validTz(tz)) return;
  const store = deps().store;
  if ((await store.userTz(me.uid)) !== tz) await store.setUserTz(me.uid, tz);
}
