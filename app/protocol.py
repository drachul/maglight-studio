"""Magnificent Lighting controller protocol (classic "Magnificent light" product).

Commands go to Tuya datapoint 101, which is a *raw* datapoint: the framed bytes
are sent base64-encoded. Frame = AA + TAG + content (zero-padded to >= 8 bytes)
+ CRC-8/MAXIM. Worked out from the Magnificent app (CmdGouly / SendData /
CustomSceneActivity and assets/json/custom_scene_mode.json).
"""
import base64

# Effect id -> (name, type, allowed directions). type 1 = IsoFade-style spacing.
EFFECTS = {
    0: ("Pectrum", 0, [0]), 1: ("Breathing", 0, [0]), 2: ("Gradual", 0, [0]),
    3: ("Chase", 0, [0, 1, 2, 3, 4]), 4: ("Marquee", 0, [0, 1, 2, 3, 4]),
    5: ("Flowing", 0, [0, 1, 2, 3, 4]), 6: ("Around", 0, [0, 1, 2, 3, 4]),
    7: ("Star", 0, [0]), 8: ("Stack", 0, [0]), 9: ("Ghost", 0, [0, 1, 2, 3, 4]),
    10: ("Pacman", 0, [0, 1, 2, 3, 4]), 11: ("Undulation", 0, [0]),
    12: ("Multi Pulse", 0, [0]), 13: ("Expanse", 0, [0, 1]), 14: ("Gradient", 0, [0]),
    15: ("Spotlight", 0, [0]), 16: ("Flicker", 0, [0]), 17: ("Glitch", 0, [0]),
    18: ("Fireworks", 0, [0, 1, 2, 3, 4]), 19: ("Sway", 0, [0]),
    20: ("IsoFade", 1, None), 24: ("Roll", 0, [0]), 25: ("Extend", 0, [0]),
    26: ("Flame", 0, [0, 1, 2, 3]),
}
DIRECTIONS = {0: "Right", 1: "Left", 2: "Middle to sides", 3: "Sides to middle", 4: "Out-in"}
# IsoFade spacing index -> (on, off)
SPACING = {i: (on, off) for i, (on, off) in enumerate(
    (on, off) for on in (1, 2, 3) for off in (1, 2, 3, 4, 5))}
MAX_SPEED = 10      # app slider sends 1-10; controller caps higher values
MAX_COLORS = 16


def crc8_maxim(data: bytes) -> int:
    crc = 0
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0x8C if crc & 1 else crc >> 1
    return crc


def frame(tag: str, content_hex: str = "", pad: bool = True) -> str:
    """pad=False for the app's variable-length commands (setContentStr(false, ...))."""
    if pad and len(content_hex) < 16:
        content_hex += "0" * (16 - len(content_hex))
    body = "AA" + tag + content_hex
    return body + format(crc8_maxim(bytes.fromhex(body)), "02x")


def to_raw(cmd_hex: str) -> str:
    """dp 101 value: base64 of the command bytes."""
    return base64.b64encode(bytes.fromhex(cmd_hex)).decode()


def from_raw(value: str) -> str:
    try:
        return base64.b64decode(value).hex()
    except Exception:
        return ""


def _b(v) -> str:
    return format(max(0, min(255, int(round(v)))), "02x")


def clamp(v, lo, hi):
    return max(lo, min(hi, int(v)))


def library_speed(v) -> int:
    """Library patterns store speed as 1-10 or on an older 1-255 scale."""
    v = int(v or 1)
    if v <= MAX_SPEED:
        return max(1, v)
    return clamp(round(v * MAX_SPEED / 255), 1, MAX_SPEED)


def normalise(p: dict) -> dict:
    """Validate/clean a pattern dict (as stored and as sent by the UI)."""
    effect = int(p.get("effect", 0))
    if effect not in EFFECTS:
        raise ValueError(f"unknown effect {effect}")
    _, etype, allowed = EFFECTS[effect]
    direction = int(p.get("direction", 0))
    if etype == 1:
        direction = direction if direction in SPACING else 0
    elif direction not in DIRECTIONS:
        # Keep any valid direction (some saved library patterns use directions the
        # app's effect list doesn't offer for that effect); the editor limits choices.
        direction = allowed[0]
    colors = []
    for c in (p.get("colors") or [])[:MAX_COLORS]:
        c = list(c) + [0, 0, 0, 0, 255][len(c):]
        colors.append([clamp(x, 0, 255) for x in c[:5]])
    if not colors:
        colors = [[255, 255, 255, 0, 255]]
    bg = list(p.get("bg") or [0, 0, 0, 0]) + [0, 0, 0, 0]
    return {
        "effect": effect,
        "speed": clamp(p.get("speed", 5), 1, MAX_SPEED),
        "direction": direction,
        "brightness": clamp(p.get("brightness", 255), 0, 255),
        "bg": [clamp(x, 0, 255) for x in bg[:4]],
        "colors": colors,
    }


def scene_cmd(p: dict) -> str:
    """F6 'set scene' command for a pattern dict (see normalise())."""
    p = normalise(p)
    effect = p["effect"]
    mode = effect + 1
    etype = EFFECTS[effect][1]
    dir_byte = p["direction"]
    if mode == 21:                       # IsoFade: (on << 4) | off
        on, off = SPACING[p["direction"]]
        dir_byte = (on << 4) | off
    bg = p["bg"]
    content = (_b(mode) + _b(p["speed"]) + _b(etype) + _b(dir_byte) + _b(p["brightness"])
               + _b(len(p["colors"])) + _b(bg[0]) + _b(bg[1]) + _b(bg[2]) + _b(bg[3]))
    for r, g, b, w, bri in p["colors"]:
        k = bri / 255
        content += _b(r * k) + _b(g * k) + _b(b * k) + _b(w * k)
    return frame("F6", content)


def power_cmd(on: bool) -> str:
    return frame("F1", "01" if on else "00")


def rgbw_cmd(r, g, b, w=0) -> str:
    return frame("F2", _b(r) + _b(g) + _b(b) + _b(w))


def save_cmd() -> str:
    return frame("E5", "00")


# ---------------- general control / settings ----------------
# Command tags from the app's CmdGouly. All go to dp 101 like the scene command.
COLOUR_ORDERS = ["RGB", "RBG", "GRB", "GBR", "BRG", "BGR"]
IC_TYPES = ["WS2811", "UCS1903", "UCS2903", "UCS2904", "TM1812", "TM1814", "TM1914", "SK6812 (RGBW)",
            "SK6812", "GS8208", "SM16703", "WS2801", "DMX512", "DMX512 (RGBW)", "UCS7604", "WS2814", "WS2815"]
MAX_LAMPS = 2048
LAMP_CHUNK = 25          # the app sends at most 25 bulbs per packet


def _w(v) -> str:
    return format(max(0, min(0xFFFF, int(v))), "04x")


def brightness_cmd(v) -> str:          # overall brightness 0-255
    return frame("F3", _b(clamp(v, 0, 255)))


def speed_cmd(v) -> str:               # effect speed, same scale as patterns
    return frame("F4", _b(clamp(v, 1, MAX_SPEED)))


def colour_order_cmd(i) -> str:
    return frame("F7", _b(clamp(i, 0, len(COLOUR_ORDERS) - 1)))


def lamp_count_cmd(n) -> str:
    return frame("F8", _w(clamp(n, 1, MAX_LAMPS)))


def ic_type_cmd(i) -> str:
    return frame("FA", _b(clamp(i, 0, len(IC_TYPES) - 1)))


def query_status_cmd() -> str:
    return frame("FC", "00")


def query_version_cmd() -> str:
    return frame("EF", "00")


def restart_cmd() -> str:
    return frame("AF", "00")


def parse_status(h: str):
    """'bbfc' reply to FC: power, brightness, speed, colour order, count, white, IC type."""
    if not h or not h.lower().startswith("bbfc") or len(h) < 22:
        return None
    b = bytes.fromhex(h)
    return {"power": bool(b[2]), "brightness": b[3], "speed": b[4], "colour_order": b[5],
            "count": (b[6] << 8) | b[7], "white_channel": bool(b[8]), "ic_type": b[9],
            "password_set": bool(b[10]) if len(b) > 10 else False}


# ---------------- individual bulbs ("custom mode" in the app) ----------------
def _lamp_rgbw(c) -> str:
    """[r,g,b,w,brightness] -> 4 bytes, brightness folded in (as the app does)."""
    c = list(c) + [0, 0, 0, 0, 255][len(c):]
    k = clamp(c[4], 0, 255) / 255
    return "".join(_b(clamp(x, 0, 255) * k) for x in c[:4])


def enter_custom_cmd() -> str:         # E7 0000: switch the controller to per-bulb mode
    return frame("E7", _w(0))


def lamps_cmds(items):
    """E8 packets that set specific bulbs: items = [(index, [r,g,b,w,bri]), ...]."""
    items = [(clamp(i, 0, MAX_LAMPS - 1), c) for i, c in items]
    out = []
    for k in range(0, len(items), LAMP_CHUNK):
        out.append(frame("E8", "".join(_w(i) + _lamp_rgbw(c) for i, c in items[k:k + LAMP_CHUNK]), pad=False))
    return out


def layout_cmds(colors, save=False):
    """Whole-strip packets: EB (show) or E5 (store on controller) <start:2><n:1><rgbw * n>."""
    tag = "E5" if save else "EB"
    out = []
    for start in range(0, len(colors), LAMP_CHUNK):
        part = colors[start:start + LAMP_CHUNK]
        out.append(frame(tag, _w(start) + _b(len(part)) + "".join(_lamp_rgbw(c) for c in part), pad=False))
    return out
