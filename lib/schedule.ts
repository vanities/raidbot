// Timed jobs (open voice before the start, delete the channels after) through Upstash QStash: it calls
// /api/jobs at the time we ask. Each job carries the raid's schedule version; edits bump the version, so jobs
// booked for the old time are ignored when they arrive (no need to cancel them).
import { Client, Receiver } from "@upstash/qstash";

export type Job = { raidId: number; action: "open" | "end"; at: number; v: number };

export interface Scheduler {
  book(job: Job): Promise<void>;
}

// QStash's free plan won't delay more than 7 days; further-out jobs wake up early and re-book themselves.
export const MAX_DELAY_S = 6 * 24 * 3600;

export class QStash implements Scheduler {
  private client: Client;
  // baseUrl: QStash's regional address (QSTASH_URL from the Vercel integration); default when unset
  constructor(token: string, private url: string, baseUrl?: string) {
    this.client = new Client({ token, ...(baseUrl ? { baseUrl } : {}) });
  }
  async book(job: Job) {
    const nowS = Math.floor(Date.now() / 1000);
    await this.client.publishJSON({ url: this.url, body: job, notBefore: Math.min(job.at, nowS + MAX_DELAY_S),
                                    retries: 3 });
  }
}

export async function verifyQStash(current: string, next: string, signature: string | null, body: string, url: string) {
  if (!signature) return false;
  try {
    return await new Receiver({ currentSigningKey: current, nextSigningKey: next }).verify({ signature, body, url });
  } catch {
    return false;
  }
}

/** For tests and local runs: remembers what was booked. */
export class FakeScheduler implements Scheduler {
  jobs: Job[] = [];
  async book(job: Job) { this.jobs.push(job); }
}
