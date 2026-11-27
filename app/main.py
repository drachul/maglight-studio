"""Maglight Studio: web UI to design, test and export Magnificent Lighting patterns."""
import logging
import os
import shutil
import tempfile

from fastapi import Body, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from . import ha_export, protocol
from .db import Library
from .device import Device

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("maglight")

DATA_DIR = os.environ.get("DATA_DIR", "/data")
os.makedirs(DATA_DIR, exist_ok=True)
lib = Library(os.path.join(DATA_DIR, "library.db"))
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
    return {"ok": True, "hex": cmd}


@app.post("/api/patterns/{pid}/play")
def play_saved(pid: int):
    p = lib.get(pid)
    if not p:
        raise HTTPException(404, "not found")
    return play(p)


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
