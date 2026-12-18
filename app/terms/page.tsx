export const metadata = { title: "Terms - Raid planner" };

export default function Terms() {
  return (
    <div className="card">
      <h1>Terms of Service</h1>
      <p>Raid planner is a free, open-source Discord bot for organising raid sign-ups
        (<a href="https://github.com/vanities/raidbot">source code</a>). It is provided as is, without any warranty.</p>
      <p>By adding it to a server or logging in to this website you agree to use it within
        <a href="https://discord.com/terms"> Discord&apos;s Terms of Service</a>. Server officers are responsible for the raids
        they create; the bot creates and deletes channels in the category set on this website.</p>
      <p>The service may change or stop at any time. Questions or problems:
        <a href="https://github.com/vanities/raidbot/issues"> open an issue on GitHub</a>.</p>
    </div>
  );
}
