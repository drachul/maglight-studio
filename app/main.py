"""Maglight Studio: web UI to design, test and export Magnificent Lighting patterns."""
import logging
import os
import shutil
import tempfile
import time

from fastapi import Body, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from . import ha_export, protocol
from .db import Lamps, Library
from .device import Device

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("maglight")

DATA_DIR = os.environ.get("DATA_DIR", "/data")
os.makedirs(DATA_DIR, exist_ok=True)
lib = Library(os.path.join(DATA_DIR, "library.db"))
lamps = Lamps(lib)
dev = Device()
ha = ha_export.HAExporter()

# First start: import the Magnificent app's library if it's been dropped into /data
_seed = os.environ.get("APP_LIBRARY_DB", os.path.join(DATA_DIR, "DEFAULT-DB-05.db"))
if lib.count() == 0 and os.path.exists(_seed):
    log.info("Imported %d patterns from %s", lib.import_app_db(_seed), _seed)

app = FastAPI(title="Maglight Studio")
STATIC = os.path.join(os.path.dirname(__file__), "static")


def _err(e):
    raise HTTPException(status_code=400, detail=str(e))


# What Studio last sent to the lights, so the preview can start from it on load
# (the controller can't report its current effect or colours).
def _remember(kind, **data):
    lamps.set_setting("last_sent", {"kind": kind, "at": time.time(), **data})


def _remember_pattern(body):
    p = protocol.normalise(body)
    p.update({k: body[k] for k in ("id", "name", "folder") if body.get(k) is not None})
    _remember("pattern", pattern=p)


# ---------------- meta ----------------
@app.get("/api/meta")
def meta():
    return {
        "effects": [{"id": k, "name": n, "type": t, "directions": d} for k, (n, t, d) in protocol.EFFECTS.items()],
        "directions": protocol.DIRECTIONS,
        "spacing": {k: {"on": on, "off": off} for k, (on, off) in protocol.SPACING.items()},
        "max_speed": protocol.MAX_SPEED, "max_colors": protocol.MAX_COLORS,
        "device": {"configured": dev.configured, "fake": dev.fake, "ip": dev.ip},
        "ha": ha.info(), "library_count": lib.count(),
        "colour_orders": protocol.COLOUR_ORDERS, "ic_types": protocol.IC_TYPES,
        "max_lamps": protocol.MAX_LAMPS, "lamp_count": lamps.get_setting("lamp_count", 150),
    }


# ---------------- library ----------------
@app.get("/api/folders")
def folders():
    return lib.folders()


@app.post("/api/folders/rename")
def rename_folder(body: dict = Body(...)):
    try:
        lib.rename_folder(body["old"], body["new"])
    except (KeyError, ValueError) as e:
        _err(e)
    return {"ok": True}


@app.post("/api/folders/export")
def export_folder(body: dict = Body(...)):
    lib.set_export(folder=body["folder"], export=bool(body.get("export", True)))
    return {"ok": True}


@app.get("/api/patterns")
def patterns(folder: str = None, q: str = None, exported: bool = None):
    return lib.list(folder=folder, q=q, exported=exported)


@app.get("/api/patterns/{pid}")
def pattern(pid: int):
    p = lib.get(pid)
    if not p:
        raise HTTPException(404, "not found")
    return p


@app.post("/api/patterns")
def create(body: dict = Body(...)):
    try:
        return lib.save(body)
    except ValueError as e:
        _err(e)


@app.put("/api/patterns/{pid}")
def update(pid: int, body: dict = Body(...)):
    if not lib.get(pid):
        raise HTTPException(404, "not found")
    try:
        return lib.save(body, pid)
    except ValueError as e:
        _err(e)


@app.post("/api/patterns/{pid}/duplicate")
def duplicate(pid: int):
    p = lib.get(pid)
    if not p:
        raise HTTPException(404, "not found")
    p["name"] = p["name"] + " (copy)"
    p["export"] = False
    return lib.save(p)


@app.post("/api/patterns/{pid}/export")
def set_export(pid: int, body: dict = Body(...)):
    lib.set_export(pid=pid, export=bool(body.get("export", True)))
    return lib.get(pid)


@app.delete("/api/patterns/{pid}")
def delete(pid: int):
    lib.delete(pid)
    return {"ok": True}


@app.post("/api/import")
def import_db(file: UploadFile = File(...), replace: bool = False):
    with tempfile.NamedTemporaryFile(delete=False, suffix=".db") as tmp:
        shutil.copyfileobj(file.file, tmp)
    try:
        n = lib.import_app_db(tmp.name, replace_library=replace)
    except Exception as e:  # noqa: BLE001
        _err(f"Not a Magnificent app library database ({e})")
    finally:
        os.unlink(tmp.name)
    return {"imported": n, "total": lib.count()}


# ---------------- device ----------------
@app.post("/api/command")
def command(body: dict = Body(...)):
    """Build the controller command for a pattern without sending it."""
    try:
        cmd = protocol.scene_cmd(body)
    except ValueError as e:
        _err(e)
    return {"hex": cmd, "dp101": protocol.to_raw(cmd)}


@app.post("/api/device/play")
def play(body: dict = Body(...)):
    """Send a pattern (saved or unsaved) straight to the controller."""
    try:
        cmd = dev.play(body)
    except (ValueError, RuntimeError) as e:
        _err(e)
    _remember_pattern(body)
    return {"ok": True, "hex": cmd}


@app.post("/api/patterns/{pid}/play")
def play_saved(pid: int):
    p = lib.get(pid)
    if not p:
        raise HTTPException(404, "not found")
    return play(p)


@app.post("/api/device/save")
def device_save():
    """Store what the lights are showing now, so it comes back after a restart or power cut.
    Nothing else Studio sends is stored (trying patterns doesn't change what comes back)."""
    try:
        dev.save()
    except RuntimeError as e:
        _err(e)
    return {"ok": True}


@app.post("/api/device/power")
def power(body: dict = Body(...)):
    try:
        dev.power(bool(body.get("on")))
    except RuntimeError as e:
        _err(e)
    return {"ok": True}


@app.get("/api/device/status")
def status():
    return dev.status()


def _send(*cmds, gap=0.3):
    try:
        dev.send_many(list(cmds), gap=gap)
    except RuntimeError as e:
        _err(e)
    return {"ok": True, "hex": list(cmds)}


def _int(body, key, lo, hi):
    """A whole number in [lo, hi]; out-of-range values are refused, not clamped, since some
    of these (bulb count, chip type) are saved on the controller."""
    try:
        v = body[key]
        if isinstance(v, bool) or int(v) != v or not lo <= v <= hi:
            raise ValueError
        return int(v)
    except (KeyError, TypeError, ValueError):
        _err(f"'{key}' must be a whole number from {lo} to {hi}")


@app.get("/api/device/settings")
def device_settings():
    """Live controller settings (FC status query). Remembers the bulb count."""
    st = dev.settings()
    if st.get("online") and st.get("count") and not st.get("fake"):
        lamps.set_setting("lamp_count", st["count"])
    st["saved_count"] = lamps.get_setting("lamp_count", 150)
    return st


@app.post("/api/device/brightness")
def device_brightness(body: dict = Body(...)):
    return _send(protocol.brightness_cmd(_int(body, "value", 0, 255)))


@app.post("/api/device/speed")
def device_speed(body: dict = Body(...)):
    return _send(protocol.speed_cmd(_int(body, "value", 1, protocol.MAX_SPEED)))


@app.post("/api/device/color")
def device_color(body: dict = Body(...)):
    """Whole strip in one solid colour: {"color": [r, g, b, w]}."""
    c = (list(body.get("color") or []) + [0, 0, 0, 0])[:4]
    try:
        c = [protocol.clamp(x, 0, 255) for x in c]
        dev.send_command(protocol.rgbw_cmd(*c))
    except (RuntimeError, TypeError, ValueError) as e:
        _err(e)
    _remember("solid", color=c + [255])
    return {"ok": True}


@app.post("/api/device/config")
def device_config(body: dict = Body(...)):
    """Controller setup: any of colour_order, ic_type, count. Saved on the controller (E5)."""
    cmds = []
    if "colour_order" in body:
        cmds.append(protocol.colour_order_cmd(_int(body, "colour_order", 0, len(protocol.COLOUR_ORDERS) - 1)))
    if "ic_type" in body:
        cmds.append(protocol.ic_type_cmd(_int(body, "ic_type", 0, len(protocol.IC_TYPES) - 1)))
    if "count" in body:
        n = _int(body, "count", 1, protocol.MAX_LAMPS)
        cmds.append(protocol.lamp_count_cmd(n))
        lamps.set_setting("lamp_count", n)
    if not cmds:
        _err("nothing to change")
    return _send(*cmds, protocol.save_cmd(), gap=0.7)


@app.post("/api/device/restart")
def device_restart():
    return _send(protocol.restart_cmd())


# ---------------- individual bulbs ----------------
def _colors(raw):
    return [(list(c or []) + [0, 0, 0, 0, 255])[:5] for c in (raw or [])]


@app.post("/api/lamps/count")
def lamps_count(body: dict = Body(...)):
    """Bulb count used by the lights tab (without changing the controller)."""
    n = _int(body, "count", 1, protocol.MAX_LAMPS)
    lamps.set_setting("lamp_count", n)
    return {"count": n}


@app.post("/api/lamps/enter")
def lamps_enter():
    """Put the controller in per-bulb mode (the app does this when opening its editor)."""
    return _send(protocol.enter_custom_cmd())


@app.post("/api/lamps/set")
def lamps_set(body: dict = Body(...)):
    """Change specific bulbs now: {"items": [[index, [r,g,b,w,bri]], ...], "enter": bool}."""
    try:
        items = [(int(i), (list(c) + [0, 0, 0, 0, 255])[:5]) for i, c in body.get("items") or []]
    except (TypeError, ValueError):
        _err("items must be [index, colour] pairs")
    if not items:
        _err("no bulbs given")
    cmds = ([protocol.enter_custom_cmd()] if body.get("enter") else []) + protocol.lamps_cmds(items)
    out = _send(*cmds, gap=0.15)
    # patch the remembered layout (or start one from all-off) with the changed bulbs
    last = lamps.get_setting("last_sent") or {}
    colors = last.get("colors") if last.get("kind") == "layout" else None
    colors = colors or [[0, 0, 0, 0, 255]] * lamps.get_setting("lamp_count", 150)
    colors = list(colors)
    for i, c in items:
        if 0 <= i < protocol.MAX_LAMPS:
            colors += [[0, 0, 0, 0, 255]] * (i + 1 - len(colors))
            colors[i] = c
    _remember("layout", colors=colors)
    return out


@app.post("/api/lamps/show")
def lamps_show(body: dict = Body(...)):
    """Show a whole layout: {"colors": [[r,g,b,w,bri], ...], "store": bool}.
    store=True also saves it on the controller so it comes back after a power cycle."""
    colors = _colors(body.get("colors"))[:protocol.MAX_LAMPS]
    if not colors:
        _err("no bulbs given")
    cmds = [protocol.enter_custom_cmd(), *protocol.layout_cmds(colors, save=bool(body.get("store")))]
    out = _send(*cmds)
    _remember("layout", colors=colors, name=body.get("name"))
    return out


@app.get("/api/device/current")
def device_current():
    """Best guess at what the lights are showing: whichever is newer of what Studio last
    sent and the pattern last chosen in Home Assistant's 'Saved pattern' select."""
    studio = lamps.get_setting("last_sent")
    if studio:
        studio = {**studio, "source": "studio"}
    ha_pick = None
    st = ha.saved_pattern_state()
    if st:
        match = next((p for label, _f, _n, p in ha_export.labels_for(lib.list(exported=True))
                      if label == st["label"]), None)
        if match is None and " / " in st["label"]:     # export list changed since: match by folder/name
            folder, name = st["label"].split(" / ", 1)
            match = next((p for p in lib.list(folder=folder) if p["name"] == name), None)
        if match:
            ha_pick = {"kind": "pattern", "at": st["at"], "source": "home_assistant", "label": st["label"],
                       "pattern": {**protocol.normalise(match),
                                   **{k: match[k] for k in ("id", "name", "folder")}}}
    options = [x for x in (studio, ha_pick) if x]
    current = max(options, key=lambda x: x["at"]) if options else None
    return {"current": current, "ha_checked": bool(ha.url and ha.token), "ha_found": bool(ha_pick)}


@app.get("/api/lamps/groups")
def lamp_groups():
    return lamps.groups()


@app.post("/api/lamps/groups")
def lamp_group_create(body: dict = Body(...)):
    return lamps.save_group(body)


@app.put("/api/lamps/groups/{gid}")
def lamp_group_update(gid: int, body: dict = Body(...)):
    if not lamps.group(gid):
        raise HTTPException(404, "not found")
    return lamps.save_group(body, gid)


@app.delete("/api/lamps/groups/{gid}")
def lamp_group_delete(gid: int):
    lamps.delete_group(gid)
    return {"ok": True}


@app.get("/api/lamps/layouts")
def lamp_layouts():
    return lamps.layouts()


@app.get("/api/lamps/layouts/{lid}")
def lamp_layout(lid: int):
    l = lamps.layout(lid)
    if not l:
        raise HTTPException(404, "not found")
    return l


@app.post("/api/lamps/layouts")
def lamp_layout_create(body: dict = Body(...)):
    try:
        return lamps.save_layout(body)
    except ValueError as e:
        _err(e)


@app.put("/api/lamps/layouts/{lid}")
def lamp_layout_update(lid: int, body: dict = Body(...)):
    if not lamps.layout(lid):
        raise HTTPException(404, "not found")
    try:
        return lamps.save_layout(body, lid)
    except ValueError as e:
        _err(e)


@app.delete("/api/lamps/layouts/{lid}")
def lamp_layout_delete(lid: int):
    lamps.delete_layout(lid)
    return {"ok": True}


# ---------------- Home Assistant ----------------
@app.get("/api/ha")
def ha_info():
    exported = lib.list(exported=True)
    return {**ha.info(), "exported": len(exported),
            "folders": sorted({p["folder"] for p in exported})}


@app.post("/api/ha/export")
def ha_do_export():
    try:
        return ha.export(lib.list(exported=True))
    except RuntimeError as e:
        _err(e)


@app.get("/api/ha/files/tuya_local.yaml", response_class=PlainTextResponse)
def ha_file_tuya():
    return PlainTextResponse(ha_export.tuya_local_yaml(lib.list(exported=True)), headers={
        "Content-Disposition": f'attachment; filename="{ha_export.TUYA_LOCAL_FILE}"'})


@app.get("/api/ha/files/package.yaml", response_class=PlainTextResponse)
def ha_file_package():
    text = ha_export.package_yaml(lib.list(exported=True), ha.saved_entity)
    if text is None:
        raise HTTPException(400, "No patterns are marked for export")
    return PlainTextResponse(text, headers={
        "Content-Disposition": f'attachment; filename="{ha_export.PACKAGE_FILE}"'})


# ---------------- UI ----------------
@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC), name="static")
