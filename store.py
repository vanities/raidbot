"""SQLite storage: raids, sign-ups and where each server's "Create raid" panel lives. Survives restarts."""
import sqlite3
import time

from core import Raid, Signup

SCHEMA = """
CREATE TABLE IF NOT EXISTS raids(
  id INTEGER PRIMARY KEY, guild_id INTEGER, title TEXT, start_ts INTEGER, size INTEGER, note TEXT,
  channel_id INTEGER, message_id INTEGER, chat_id INTEGER, voice_id INTEGER, creator_id INTEGER,
  state TEXT DEFAULT 'open', keep_hours REAL DEFAULT 4, created REAL);
CREATE TABLE IF NOT EXISTS signups(
  raid_id INTEGER, user_id INTEGER, role TEXT, cls TEXT, status TEXT, ts REAL, PRIMARY KEY(raid_id, user_id));
CREATE TABLE IF NOT EXISTS panels(guild_id INTEGER PRIMARY KEY, channel_id INTEGER, message_id INTEGER);
"""
RAID_COLS = ["id", "guild_id", "title", "start_ts", "size", "note", "channel_id", "message_id", "chat_id",
             "voice_id", "creator_id", "state", "keep_hours"]


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.executescript(SCHEMA)

    # raids
    def create(self, guild_id, title, start_ts, size, note, creator_id, keep_hours=4.0):
        cur = self.db.execute("INSERT INTO raids(guild_id,title,start_ts,size,note,creator_id,keep_hours,created) "
                              "VALUES(?,?,?,?,?,?,?,?)",
                              (guild_id, title, start_ts, size, note or "", creator_id, keep_hours, time.time()))
        return cur.lastrowid

    def update(self, rid, **kw):
        assert kw and set(kw) <= set(RAID_COLS) - {"id"}
        self.db.execute(f"UPDATE raids SET {', '.join(f'{k}=?' for k in kw)} WHERE id=?", (*kw.values(), rid))

    def delete(self, rid):
        self.db.execute("DELETE FROM signups WHERE raid_id=?", (rid,))
        self.db.execute("DELETE FROM raids WHERE id=?", (rid,))

    def get(self, rid):
        row = self.db.execute(f"SELECT {','.join(RAID_COLS)} FROM raids WHERE id=?", (rid,)).fetchone()
        if not row:
            return None
        r = Raid(**dict(zip(RAID_COLS, row)))
        r.signups = [Signup(*s) for s in self.db.execute(
            "SELECT user_id, role, cls, status, ts FROM signups WHERE raid_id=? ORDER BY ts", (rid,))]
        return r

    def active(self, guild_id=None):
        q = "SELECT id FROM raids WHERE state!='done'" + (" AND guild_id=?" if guild_id else "") + " ORDER BY start_ts"
        return [self.get(i) for (i,) in self.db.execute(q, (guild_id,) if guild_id else ())]

    def by_chat(self, chat_id):
        row = self.db.execute("SELECT id FROM raids WHERE chat_id=? AND state!='done'", (chat_id,)).fetchone()
        return self.get(row[0]) if row else None

    # sign-ups
    def signup(self, rid, uid):
        row = self.db.execute("SELECT user_id, role, cls, status, ts FROM signups WHERE raid_id=? AND user_id=?",
                              (rid, uid)).fetchone()
        return Signup(*row) if row else None

    def set_signup(self, rid, uid, role, cls, status, now=None):
        """Changing class or role keeps your place in line; coming back from tentative/absent goes to the back."""
        now = time.time() if now is None else now
        self.db.execute("""INSERT INTO signups VALUES(?,?,?,?,?,?)
            ON CONFLICT(raid_id, user_id) DO UPDATE SET role=excluded.role, cls=excluded.cls, status=excluded.status,
            ts=CASE WHEN signups.status=excluded.status THEN signups.ts ELSE excluded.ts END""",
                        (rid, uid, role, cls, status, now))

    # panels
    def panel(self, guild_id):
        return self.db.execute("SELECT channel_id, message_id FROM panels WHERE guild_id=?", (guild_id,)).fetchone()

    def set_panel(self, guild_id, channel_id, message_id):
        self.db.execute("INSERT OR REPLACE INTO panels VALUES(?,?,?)", (guild_id, channel_id, message_id))
