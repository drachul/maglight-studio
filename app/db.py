"""Pattern library storage (SQLite) and import from the Magnificent app's database."""
import json
import sqlite3
import threading
import time

from . import protocol

SCHEMA = """
CREATE TABLE IF NOT EXISTS patterns (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    folder      TEXT NOT NULL,
    name        TEXT NOT NULL,
    effect      INTEGER NOT NULL,
    speed       INTEGER NOT NULL,
    direction   INTEGER NOT NULL,
    brightness  INTEGER NOT NULL,
    bg          TEXT NOT NULL,      -- JSON [r,g,b,w]
    colors      TEXT NOT NULL,      -- JSON [[r,g,b,w,brightness], ...]
    export      INTEGER NOT NULL DEFAULT 0,
    source      TEXT NOT NULL DEFAULT 'custom',   -- 'library' | 'custom'
    library_id  INTEGER,
    sort        INTEGER NOT NULL DEFAULT 0,
    updated_at  REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS patterns_folder ON patterns(folder);
CREATE TABLE IF NOT EXISTS folders (
    name TEXT PRIMARY KEY,
    sort INTEGER NOT NULL DEFAULT 1000
);
"""

# The app spreads folders over two tables; prefer the newer names/order.
LIBRARY_QUERY = (
    "SELECT b._id, COALESCE(n.FOLDER_NAME, replace(o.FOLDER_NAME, '-', ' ')), "
    "COALESCE(n.SORT_ID, 1000 + b.FOLDER_ID), b.BUILDER_NAME, b.ANIMATION, b.ANIMATION_SPEED, "
    "b.DIRECTION, b.BRIGHTNESS, b.BACKGROUND_RED, b.BACKGROUND_GREEN, b.BACKGROUND_BLUE, "
    "b.BACKGROUND_WHITE, b.BACKGROUND_BRIGHTNESS FROM V2_DEFAULT_BUILDER_BEAN b "
    "LEFT JOIN V2_DEFAULT_FOLDER n ON n.Folder_Id = b.FOLDER_ID "
    "LEFT JOIN V2_DEFAULT_FOLDER_BEAN o ON o._id = b.FOLDER_ID "
    "ORDER BY COALESCE(n.SORT_ID, 1000 + b.FOLDER_ID), b._id")


def clean(t):
    return (t or "").replace("\x00", "").strip()


class Library:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.con = sqlite3.connect(path, check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA)
        self.con.commit()

    # ---------- reading ----------
    def _row(self, r):
        d = dict(r)
        d["bg"] = json.loads(d["bg"])
        d["colors"] = json.loads(d["colors"])
        d["export"] = bool(d["export"])
        return d

    def count(self):
        return self.con.execute("SELECT count(*) FROM patterns").fetchone()[0]

    def folders(self):
        rows = self.con.execute(
            "SELECT p.folder AS name, count(*) AS count, sum(p.export) AS exported, "
            "COALESCE(f.sort, 100000) AS s FROM patterns p LEFT JOIN folders f ON f.name = p.folder "
            "GROUP BY p.folder ORDER BY s, p.folder").fetchall()
        return [{"name": r["name"], "count": r["count"], "exported": r["exported"] or 0} for r in rows]

    def list(self, folder=None, q=None, exported=None):
        sql, args = "SELECT * FROM patterns WHERE 1=1", []
        if folder:
            sql += " AND folder = ?"
            args.append(folder)
        if q:
            sql += " AND (name LIKE ? OR folder LIKE ?)"
            args += [f"%{q}%", f"%{q}%"]
        if exported is not None:
            sql += " AND export = ?"
            args.append(1 if exported else 0)
        sql += " ORDER BY COALESCE((SELECT sort FROM folders WHERE name = patterns.folder), 100000), folder, sort, id"
        return [self._row(r) for r in self.con.execute(sql, args)]

    def get(self, pid):
        r = self.con.execute("SELECT * FROM patterns WHERE id = ?", (pid,)).fetchone()
        return self._row(r) if r else None

    # ---------- writing ----------
    def save(self, data, pid=None):
        p = protocol.normalise(data)
        folder = clean(data.get("folder")) or "My patterns"
        name = clean(data.get("name")) or "Untitled"
        export = 1 if data.get("export") else 0
        with self.lock:
            if pid is None:
                cur = self.con.execute(
                    "INSERT INTO patterns (folder, name, effect, speed, direction, brightness, bg, "
                    "colors, export, source, sort, updated_at) VALUES (?,?,?,?,?,?,?,?,?, 'custom', "
                    "(SELECT COALESCE(max(sort), 0) + 1 FROM patterns WHERE folder = ?), ?)",
                    (folder, name, p["effect"], p["speed"], p["direction"], p["brightness"],
                     json.dumps(p["bg"]), json.dumps(p["colors"]), export, folder, time.time()))
                pid = cur.lastrowid
            else:
                self.con.execute(
                    "UPDATE patterns SET folder=?, name=?, effect=?, speed=?, direction=?, brightness=?, "
                    "bg=?, colors=?, export=?, updated_at=? WHERE id=?",
                    (folder, name, p["effect"], p["speed"], p["direction"], p["brightness"],
                     json.dumps(p["bg"]), json.dumps(p["colors"]), export, time.time(), pid))
            self.con.commit()
        return self.get(pid)

    def set_export(self, pid=None, folder=None, export=True):
        with self.lock:
            if pid is not None:
                self.con.execute("UPDATE patterns SET export=? WHERE id=?", (1 if export else 0, pid))
            elif folder is not None:
                self.con.execute("UPDATE patterns SET export=? WHERE folder=?", (1 if export else 0, folder))
            self.con.commit()

    def delete(self, pid):
        with self.lock:
            self.con.execute("DELETE FROM patterns WHERE id = ?", (pid,))
            self.con.commit()

    def rename_folder(self, old, new):
        new = clean(new)
        if not new:
            raise ValueError("folder name required")
        with self.lock:
            self.con.execute("UPDATE patterns SET folder=? WHERE folder=?", (new, old))
            self.con.execute("UPDATE OR IGNORE folders SET name=? WHERE name=?", (new, old))
            self.con.commit()

    # ---------- import ----------
    def import_app_db(self, app_db_path, replace_library=False):
        """Import the Magnificent app's DEFAULT-DB-05.db. Returns number imported.
        Library patterns already imported (same library_id) are skipped unless replace_library."""
        src = sqlite3.connect(f"file:{app_db_path}?mode=ro", uri=True)
        n = 0
        with self.lock:
            if replace_library:
                self.con.execute("DELETE FROM patterns WHERE source = 'library'")
            have = {r[0] for r in self.con.execute(
                "SELECT library_id FROM patterns WHERE library_id IS NOT NULL")}
            for (lid, folder, fsort, name, anim, speed, direction, bri, bgr, bgg, bgb, bgw,
                 bgbri) in src.execute(LIBRARY_QUERY):
                if lid in have or anim not in protocol.EFFECTS:
                    continue
                folder = clean(folder) or "Imported"
                pieces = src.execute(
                    "SELECT RED, GREEN, BLUE, WHITE, BRIGHTNESS FROM V2_DEFAULT_BUILDER_PIECE_BEAN "
                    "WHERE BUILDER_ID = ? ORDER BY rowid", (lid,)).fetchall()
                colors = [list(pc) for pc in pieces][:protocol.MAX_COLORS] or [[255, 255, 255, 0, 255]]
                k = (bgbri if bgbri is not None else 255) / 255
                p = protocol.normalise({
                    "effect": anim, "speed": protocol.library_speed(speed), "direction": direction,
                    "brightness": bri, "colors": colors,
                    "bg": [round(bgr * k), round(bgg * k), round(bgb * k), round(bgw * k)]})
                self.con.execute(
                    "INSERT INTO patterns (folder, name, effect, speed, direction, brightness, bg, colors, "
                    "export, source, library_id, sort, updated_at) VALUES (?,?,?,?,?,?,?,?,0,'library',?,?,?)",
                    (folder, clean(name) or f"Pattern {lid}", p["effect"], p["speed"], p["direction"],
                     p["brightness"], json.dumps(p["bg"]), json.dumps(p["colors"]), lid, lid, time.time()))
                self.con.execute("INSERT OR IGNORE INTO folders (name, sort) VALUES (?, ?)", (folder, fsort))
                n += 1
            self.con.commit()
        src.close()
        return n


LAMP_SCHEMA = """
CREATE TABLE IF NOT EXISTS lamp_groups (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT NOT NULL,
    lamps   TEXT NOT NULL,          -- JSON [bulb index, ...] (0-based)
    sort    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lamp_layouts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    colors      TEXT NOT NULL,      -- JSON [[r,g,b,w,brightness], ...], one per bulb
    updated_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def _color(c):
    c = list(c or []) + [0, 0, 0, 0, 255][len(c or []):]
    return [protocol.clamp(x, 0, 255) for x in c[:5]]


class Lamps:
    """Saved bulb groups and whole-strip layouts for the individual lights tab."""

    def __init__(self, lib: Library):
        self.con, self.lock = lib.con, lib.lock
        self.con.executescript(LAMP_SCHEMA)
        self.con.commit()

    # ---------- settings ----------
    def get_setting(self, key, default=None):
        r = self.con.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return json.loads(r[0]) if r else default

    def set_setting(self, key, value):
        with self.lock:
            self.con.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (key, json.dumps(value)))
            self.con.commit()

    # ---------- groups ----------
    def _group(self, r):
        return {"id": r["id"], "name": r["name"], "lamps": json.loads(r["lamps"])}

    def groups(self):
        return [self._group(r) for r in self.con.execute("SELECT * FROM lamp_groups ORDER BY sort, id")]

    def group(self, gid):
        r = self.con.execute("SELECT * FROM lamp_groups WHERE id = ?", (gid,)).fetchone()
        return self._group(r) if r else None

    def save_group(self, data, gid=None):
        name = clean(data.get("name")) or "Group"
        lamps = sorted({protocol.clamp(i, 0, protocol.MAX_LAMPS - 1) for i in data.get("lamps") or []})
        with self.lock:
            if gid is None:
                gid = self.con.execute(
                    "INSERT INTO lamp_groups (name, lamps, sort) VALUES (?, ?, "
                    "(SELECT COALESCE(max(sort), 0) + 1 FROM lamp_groups))", (name, json.dumps(lamps))).lastrowid
            else:
                self.con.execute("UPDATE lamp_groups SET name=?, lamps=? WHERE id=?",
                                 (name, json.dumps(lamps), gid))
            self.con.commit()
        return self.group(gid)

    def delete_group(self, gid):
        with self.lock:
            self.con.execute("DELETE FROM lamp_groups WHERE id = ?", (gid,))
            self.con.commit()

    # ---------- layouts ----------
    def _layout(self, r, full=True):
        d = {"id": r["id"], "name": r["name"], "updated_at": r["updated_at"]}
        cols = json.loads(r["colors"])
        d["count"] = len(cols)
        if full:
            d["colors"] = cols
        else:   # a short preview strip for lists
            step = max(1, len(cols) // 32)
            d["preview"] = cols[::step][:32]
        return d

    def layouts(self):
        return [self._layout(r, False) for r in self.con.execute("SELECT * FROM lamp_layouts ORDER BY name COLLATE NOCASE")]

    def layout(self, lid):
        r = self.con.execute("SELECT * FROM lamp_layouts WHERE id = ?", (lid,)).fetchone()
        return self._layout(r) if r else None

    def save_layout(self, data, lid=None):
        name = clean(data.get("name")) or "Untitled layout"
        colors = [_color(c) for c in (data.get("colors") or [])[:protocol.MAX_LAMPS]]
        if not colors:
            raise ValueError("layout has no bulbs")
        with self.lock:
            if lid is None:
                lid = self.con.execute("INSERT INTO lamp_layouts (name, colors, updated_at) VALUES (?, ?, ?)",
                                       (name, json.dumps(colors), time.time())).lastrowid
            else:
                self.con.execute("UPDATE lamp_layouts SET name=?, colors=?, updated_at=? WHERE id=?",
                                 (name, json.dumps(colors), time.time(), lid))
            self.con.commit()
        return self.layout(lid)

    def delete_layout(self, lid):
        with self.lock:
            self.con.execute("DELETE FROM lamp_layouts WHERE id = ?", (lid,))
            self.con.commit()
