"""Raid bot logic with no Discord in it, so it can be tested: settings, when-parsing, the roster text, teardown timing."""
import datetime as dt
import json
import os
import re
from dataclasses import dataclass, field, fields
from zoneinfo import ZoneInfo

ROLES = {"tank": "Tank", "heal": "Healer", "dps": "DPS"}
ROLE_ICON = {"tank": "🛡️", "heal": "💚", "dps": "⚔️"}
CLASSES = {
    "tank": ["Warrior", "Druid", "Paladin"],
    "heal": ["Priest", "Druid", "Paladin", "Shaman"],
    "dps": ["Warrior", "Rogue", "Hunter", "Mage", "Warlock", "Priest", "Druid", "Paladin", "Shaman"],
}


@dataclass
class Config:
    tz: str = "UTC"               # times typed in the Create raid form are read in this zone (Discord shows everyone their own)
    category: str = "Raids"       # raid chat + voice channels go in this category (made if missing)
    lead_min: int = 15            # voice opens and sign-ups get pinged this long before the start
    keep_hours: float = 4.0       # pre-picked choice in the form's "delete channels after" dropdown
    keep_choices: list = field(default_factory=lambda: [2, 3, 4, 5, 6, 12])   # the dropdown's choices (hours)
    officer_role: str = ""        # besides Manage Events / Admin, members with this role can create and manage raids

    @classmethod
    def load(cls, path):
        """Defaults, overridden by a JSON file (missing file = defaults; unknown keys ignored)."""
        cfg = cls()
        if path and os.path.exists(path):
            with open(path) as f:
                data = json.load(f)
            for fl in fields(cls):
                if fl.name in data:
                    setattr(cfg, fl.name, type(getattr(cfg, fl.name))(data[fl.name]))
        ZoneInfo(cfg.tz)  # fail at startup, not at the first raid
        cfg.keep_choices = sorted({float(h) for h in cfg.keep_choices if 0.5 <= float(h) <= 24})[:25] or [4.0]
        if cfg.keep_hours not in cfg.keep_choices:
            cfg.keep_hours = cfg.keep_choices[0]
        return cfg


# ---------------------------------------------------------------- when

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
HELP = "Try `fri 8pm`, `tomorrow 20:00`, `12/20 8:30pm` or `2026-12-20 20:00`."


def _clock(s):
    m = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?\s?(am|pm)?", s)
    if not m or (m[2] is None and m[3] is None):  # a bare "8" could be 8am or 8pm
        raise ValueError(f"I couldn't read the time `{s}`. {HELP}")
    h, mi = int(m[1]), int(m[2] or 0)
    if m[3]:
        if not 1 <= h <= 12:
            raise ValueError(f"`{s}` isn't a time. {HELP}")
        h = h % 12 + (12 if m[3] == "pm" else 0)
    if h > 23 or mi > 59:
        raise ValueError(f"`{s}` isn't a time. {HELP}")
    return h, mi


def _date(s, today):
    """-> (date, explicit) ; explicit dates without a year roll to next year once they've passed."""
    if s in ("", "today", "tonight"):
        return today, False
    if s in ("tomorrow", "tmrw", "tmr"):
        return today + dt.timedelta(days=1), True
    w = s.removeprefix("next ").strip()
    for i, wd in enumerate(WEEKDAYS):
        if len(w) >= 3 and wd.startswith(w[:3]) and ("monday tuesday wednesday thursday friday saturday sunday"
                                                    .split()[i].startswith(w)):
            ahead = (i - today.weekday()) % 7
            return today + dt.timedelta(days=ahead), "weekday"
    if m := re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s):
        return dt.date(int(m[1]), int(m[2]), int(m[3])), True
    if m := re.fullmatch(r"(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?", s):
        y = int(m[3]) + (2000 if m[3] and len(m[3]) == 2 else 0) if m[3] else None
        return dt.date(y or today.year, int(m[1]), int(m[2])), "year" if y else "noyear"
    if m := re.fullmatch(r"([a-z]{3,9})\.? (\d{1,2})", s):
        for i, mo in enumerate(MONTHS):
            if m[1].startswith(mo):
                return dt.date(today.year, i + 1, int(m[2])), "noyear"
    raise ValueError(f"I couldn't read the day `{s}`. {HELP}")


def parse_when(text, now, tz):
    """'fri 8pm' / 'tomorrow 20:00' / '12/20 8:30pm' / '2026-12-20 20:00' / '8pm' -> aware datetime in tz, in the future."""
    s = " ".join(text.lower().replace(",", " ").replace(" at ", " ").split())
    if m := re.fullmatch(r"<t:(\d+)(?::\w)?>|(\d{10})", s):
        when = dt.datetime.fromtimestamp(int(m[1] or m[2]), tz)
    else:
        m = re.fullmatch(r"(?:(.+?) )?(\d{1,2}(?::\d{2})? ?(?:am|pm)?)", s)
        if not m:
            raise ValueError(f"I couldn't read `{text}`. {HELP}")
        h, mi = _clock(m[2])
        today = now.astimezone(tz).date()
        try:
            day, kind = _date(m[1] or "", today)
        except ValueError as e:  # bad month/day numbers land here too
            raise ValueError(str(e) if "couldn't" in str(e) else f"`{m[1]}` isn't a date. {HELP}") from None
        when = dt.datetime(day.year, day.month, day.day, h, mi, tzinfo=tz)
        if when <= now:
            if kind is False:                       # '8pm' after 8pm -> tomorrow
                when += dt.timedelta(days=1)
            elif kind == "weekday":                 # 'fri 8pm' on Friday at 9pm -> next Friday
                when += dt.timedelta(days=7)
            elif kind == "noyear" and when < now - dt.timedelta(days=1):   # '1/3' in December -> next year
                when = when.replace(year=when.year + 1)
    if when <= now:
        raise ValueError(f"<t:{int(when.timestamp())}:F> has already passed. {HELP}")
    if when > now + dt.timedelta(days=180):
        raise ValueError(f"<t:{int(when.timestamp())}:F> is more than 6 months away. {HELP}")
    return when


# ---------------------------------------------------------------- roster

@dataclass
class Signup:
    user_id: int
    role: str | None
    cls: str | None
    status: str          # in / tentative / absent
    ts: float = 0.0


@dataclass
class Raid:
    id: int
    guild_id: int
    title: str
    start_ts: int
    size: int | None = None
    note: str = ""
    channel_id: int | None = None
    message_id: int | None = None
    chat_id: int | None = None
    voice_id: int | None = None
    creator_id: int | None = None
    state: str = "open"      # open -> live (voice up) -> done
    keep_hours: float = 4.0  # the raid's channels are deleted this long after the start
    signups: list = field(default_factory=list)


def split(signups, size):
    """Accepted sign-ups go in order until the raid is full; later ones are the bench."""
    ins = sorted((s for s in signups if s.status == "in"), key=lambda s: s.ts)
    main, bench = (ins[:size], ins[size:]) if size else (ins, [])
    out = {r: [s for s in main if s.role == r] for r in ROLES}
    out["bench"] = bench
    out["tentative"] = sorted((s for s in signups if s.status == "tentative"), key=lambda s: s.ts)
    out["absent"] = sorted((s for s in signups if s.status == "absent"), key=lambda s: s.ts)
    return out


def _line(s, with_role=False):
    bits = [s.cls] if s.cls else []
    if with_role and s.role:
        bits.insert(0, ROLE_ICON[s.role])
    return f"<@{s.user_id}>" + (" " + " ".join(bits) if bits else "")


def _fields(name, lines):
    """Embed field values max out at 1024 characters: spill into '(cont.)' fields."""
    out, cur = [], ""
    for ln in lines:
        if cur and len(cur) + 1 + len(ln) > 1024:
            out.append((name if not out else f"{name} (cont.)", cur))
            cur = ln
        else:
            cur = f"{cur}\n{ln}" if cur else ln
    out.append((name if not out else f"{name} (cont.)", cur or "-"))
    return out


def render(raid, cfg):
    """-> (description, [(field name, value), ...]) for the sign-up post."""
    g = split(raid.signups, raid.size)
    n = sum(len(g[r]) for r in ROLES)
    counts = " · ".join(f"{ROLE_ICON[r]} {len(g[r])}" for r in ROLES)
    desc = [f"**When:** <t:{raid.start_ts}:F> (<t:{raid.start_ts}:R>)",
            f"**Signed up:** {n}/{raid.size}" if raid.size else f"**Signed up:** {n}",
            counts]
    if raid.note:
        desc.append(f"\n{raid.note}")
    if raid.state == "live" and raid.voice_id:
        desc.append(f"\n🔊 **Voice is open:** <#{raid.voice_id}>")
    else:
        desc.append(f"\n-# Voice opens {cfg.lead_min} min before the start and pings everyone signed up.")
    desc.append(f"-# This channel and the voice channel are deleted <t:{end_ts(raid)}:R>.")
    out = []
    for r in ROLES:
        out += _fields(f"{ROLE_ICON[r]} {ROLES[r]} ({len(g[r])})", [_line(s) for s in g[r]])
    if g["bench"]:
        out += _fields(f"Bench ({len(g['bench'])})", [_line(s, True) for s in g["bench"]])
    if g["tentative"]:
        out += _fields(f"❔ Tentative ({len(g['tentative'])})", [_line(s, True) for s in g["tentative"]])
    if g["absent"]:
        out += _fields(f"✖️ Absent ({len(g['absent'])})", [f"<@{s.user_id}>" for s in g["absent"]])
    return "\n".join(desc), out


def ping_ids(raid):
    """Who gets pinged when voice opens: everyone in (bench too) and tentative, sign-up order."""
    return [s.user_id for s in sorted(raid.signups, key=lambda s: s.ts) if s.status in ("in", "tentative")]


def chunks(prefix, ids, limit=2000):
    """The ping message, split so no message passes Discord's 2000-character limit."""
    out, cur = [], prefix
    for i in ids:
        m = f" <@{i}>"
        if len(cur) + len(m) > limit:
            out.append(cur)
            cur = m.strip()
        else:
            cur += m
    out.append(cur)
    return out


# ---------------------------------------------------------------- timing

def end_ts(raid):
    return int(raid.start_ts + raid.keep_hours * 3600)


def should_end(raid, now):
    """Channels come down a fixed time after the start (set per raid in the form)."""
    return raid.state != "done" and now >= end_ts(raid)


def should_open(raid, now, cfg):
    return raid.state == "open" and now >= raid.start_ts - cfg.lead_min * 60 and not should_end(raid, now)


def keep_options(cfg, current=None):
    """-> [(hours, label, preselected)] for the form's dropdown. A raid edited after the choices changed keeps its value."""
    hours = sorted(set(cfg.keep_choices) | ({current} if current else set()))
    pick = current if current else cfg.keep_hours
    return [(h, f"{fmt_hours(h)} hours after the start", h == pick) for h in hours]


def fmt_hours(h):
    return f"{h:g}"


def panel_text(raids, cfg):
    """The panel's list of upcoming raids."""
    lines = [f"• <#{r.chat_id}> <t:{r.start_ts}:F> (<t:{r.start_ts}:R>)" + (" 🔊 live" if r.state == "live" else "")
             for r in raids if r.chat_id]
    return ("**Upcoming raids**\n" + "\n".join(lines)) if lines else "No raids planned yet."


def channel_name(title, start):
    base = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:70] or "raid"
    return f"{base}-{start.strftime('%b').lower()}-{start.day}"
