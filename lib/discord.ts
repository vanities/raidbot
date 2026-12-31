// The few Discord REST calls the bot makes. `fetch` is injectable for tests.
export const API = "https://discord.com/api/v10";

// What the bot asks for when invited: View Channels, Manage Channels, Send Messages, Embed Links,
// Read Message History, Pin Messages.
// View Channels, Manage Channels, Send Messages, Embed Links, Read Message History, Pin Messages, Create Events, Manage Events
export const BOT_PERMS = (1n << 10n) | (1n << 4n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 51n) | (1n << 44n) | (1n << 33n);
export const PERM = { ADMIN: 1n << 3n, MANAGE_GUILD: 1n << 5n, MANAGE_EVENTS: 1n << 33n };

/** Who may create and manage raids and use the website: Admin / Manage Server always (so nobody gets locked out),
 *  Manage Events if the server allows it, and anyone with one of the server's raid-manager roles. */
type Who = { officerRoles: string[]; managerRoles: string[]; allowManageEvents: boolean };
/** May edit/end anyone's raid and change settings: Admin, Manage Server, (Manage Events if allowed), manager roles. */
export function canManage(perms: bigint, roles: string[], s: Who) {
  if (perms & (PERM.ADMIN | PERM.MANAGE_GUILD)) return true;
  if (s.allowManageEvents && perms & PERM.MANAGE_EVENTS) return true;
  return roles.some((r) => s.managerRoles.includes(r));
}
/** May create raids (and edit/end their own): managers, plus the creator roles. */
export const canCreate = (perms: bigint, roles: string[], s: Who) =>
  canManage(perms, roles, s) || roles.some((r) => s.officerRoles.includes(r));

export const inviteUrl = (appId: string) =>
  `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=${BOT_PERMS}`;

export class DiscordError extends Error {
  constructor(public status: number, public body: string, where: string) {
    super(`Discord ${status} on ${where}: ${body.slice(0, 300)}`);
  }
}

export type Channel = { id: string; name: string; type: number; parent_id?: string | null; position?: number };
export type Role = { id: string; name: string; position: number; managed: boolean };
export type Message = { id: string; channel_id: string };
export type Member = { nick?: string | null; user: { id: string; username: string; global_name?: string | null; bot?: boolean } };
/** The name a member goes by in the server. */
export const memberName = (m: Member) => m.nick || m.user.global_name || m.user.username;

/** The one member a typed name means, out of Discord's search results - or why it isn't clear. */
export function findMember(list: Member[], typed: string): { member: Member } | { error: string } {
  const people = list.filter((m) => !m.user.bot), q = typed.trim().toLowerCase();
  const exact = people.filter((m) => [m.nick, m.user.global_name, m.user.username].some((n) => n?.toLowerCase() === q));
  if (exact.length === 1) return { member: exact[0] };
  if (people.length === 1) return { member: people[0] };
  if (!people.length) return { error: `Nobody in the server has a name starting with "${typed.trim()}".` };
  return { error: `Several people match: ${(exact.length ? exact : people).slice(0, 6).map((m) =>
    `${memberName(m)} (${m.user.username})`).join(", ")}. Type the full Discord username.` };
}

export class Discord {
  constructor(private token: string, private appId: string, private f: typeof fetch = fetch) {}

  async call<T = unknown>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.f(API + path, {
        method,
        headers: { ...(auth ? { Authorization: `Bot ${this.token}` } : {}),
                   ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
                   "User-Agent": "DiscordBot (https://github.com/vanities/raidbot, 2)" },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429 && attempt < 3) {   // rate limited: wait what Discord says (capped) and retry
        const wait = Math.min(Number((await res.json().catch(() => ({})) as { retry_after?: number }).retry_after ?? 1), 5);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      if (!res.ok) throw new DiscordError(res.status, text, `${method} ${path}`);
      return (text ? JSON.parse(text) : undefined) as T;
    }
  }

  channels = (guildId: string) => this.call<Channel[]>("GET", `/guilds/${guildId}/channels`);
  roles = (guildId: string) => this.call<Role[]>("GET", `/guilds/${guildId}/roles`);
  guild = (guildId: string) => this.call<{ id: string; name: string; icon: string | null }>("GET", `/guilds/${guildId}`);
  /** One member of the server (404 if they aren't in it). */
  member = (guildId: string, userId: string) => this.call<Member>("GET", `/guilds/${guildId}/members/${userId}`);
  /** Members whose username or server nickname starts with `query`. */
  searchMembers = (guildId: string, query: string) =>
    this.call<Member[]>("GET", `/guilds/${guildId}/members/search?query=${encodeURIComponent(query)}&limit=10`);
  botGuilds = () => this.call<{ id: string; name: string; icon: string | null }[]>("GET", "/users/@me/guilds");
  createChannel = (guildId: string, body: { name: string; type: 0 | 2 | 4; parent_id?: string; topic?: string }) =>
    this.call<Channel>("POST", `/guilds/${guildId}/channels`, body);
  deleteChannel = (id: string) => this.call("DELETE", `/channels/${id}`);
  /** The bot's own (application) emojis: usable in every server it's in. */
  appEmojis = async () =>
    (await this.call<{ items: { id: string; name: string }[] }>("GET", `/applications/${this.appId}/emojis`)).items;
  renameChannel = (id: string, name: string) => this.call<Channel>("PATCH", `/channels/${id}`, { name });
  /** Discord Scheduled Events (the server's Events list). */
  createEvent = (guildId: string, body: object) =>
    this.call<{ id: string }>("POST", `/guilds/${guildId}/scheduled-events`, body);
  editEvent = (guildId: string, id: string, body: object) =>
    this.call("PATCH", `/guilds/${guildId}/scheduled-events/${id}`, body);
  deleteEvent = (guildId: string, id: string) => this.call("DELETE", `/guilds/${guildId}/scheduled-events/${id}`);
  send = (channelId: string, body: object) =>
    this.call<Message>("POST", `/channels/${channelId}/messages`,
                       { allowed_mentions: { parse: ["users"] }, ...body });
  edit = (channelId: string, messageId: string, body: object) =>
    this.call<Message>("PATCH", `/channels/${channelId}/messages/${messageId}`, body);
  deleteMessage = (channelId: string, messageId: string) =>
    this.call("DELETE", `/channels/${channelId}/messages/${messageId}`);
  pin = (channelId: string, messageId: string) => this.call("PUT", `/channels/${channelId}/messages/pins/${messageId}`);
  /** Edit the reply to an interaction (after a deferred response). */
  followup = (token: string, body: object) =>
    this.call("PATCH", `/webhooks/${this.appId}/${token}/messages/@original`, body, false);
  /** A new message only the clicker sees, after the interaction was answered some other way. */
  whisper = (token: string, content: string) =>
    this.call("POST", `/webhooks/${this.appId}/${token}`, { content, flags: 64 }, false);
}

/** Ignore "already gone" (deleted by hand) and "not allowed" when cleaning up. */
export const gone = (e: unknown) => e instanceof DiscordError && (e.status === 404 || e.status === 403);
