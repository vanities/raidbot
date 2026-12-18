export const metadata = { title: "Privacy - Raid planner" };

export default function Privacy() {
  return (
    <div className="card">
      <h1>Privacy Policy</h1>
      <p><b>What is stored:</b> for each raid, its name, time, note and the Discord IDs of the server, channels and the
        officer who created it; for each sign-up, the person&apos;s Discord user ID, display name, role, class and
        status. Per server, the settings chosen on this website.</p>
      <p><b>Website login:</b> logging in with Discord reads your user ID, name, avatar, which servers you are in and,
        for the officer-role check, your roles in servers the bot is in. This is kept only in a signed cookie in your
        browser for 12 hours; it is not stored on the server.</p>
      <p><b>Not collected:</b> message content, voice, email addresses or anything else.</p>
      <p><b>Where:</b> the website runs on Vercel, the database on Neon, and raid timers on Upstash. Data is not sold or
        shared with anyone else.</p>
      <p><b>Removal:</b> a raid&apos;s channels are deleted when it ends. To have a server&apos;s data deleted, remove the bot
        and <a href="https://github.com/vanities/raidbot/issues">open an issue on GitHub</a>.</p>
    </div>
  );
}
