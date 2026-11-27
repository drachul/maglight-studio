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


def frame(tag: str, content_hex: str = "") -> str:
    if len(content_hex) < 16:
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
