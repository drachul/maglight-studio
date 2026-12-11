"""Talking to the controller over the local network (tinytuya, Tuya protocol 3.5)."""
import logging
import os
import threading
import time

from . import protocol

log = logging.getLogger("maglight.device")


class Device:
    def __init__(self):
        self.dev_id = os.environ.get("DEVICE_ID", "").strip()
        self.key = os.environ.get("DEVICE_KEY", "").strip()
        self.ip = os.environ.get("DEVICE_IP", "").strip()
        self.version = float(os.environ.get("DEVICE_VERSION", "3.5"))
        self.fake = os.environ.get("MAGLIGHT_FAKE", "") == "1"
        self.lock = threading.Lock()
        self.sent = []          # recent commands (for the UI / tests)
        self.fake_power = True  # test mode: remembers the last power command

    @property
    def configured(self):
        return self.fake or bool(self.dev_id and self.key and self.ip)

    def _device(self, persist=False):
        import tinytuya
        d = tinytuya.Device(self.dev_id, self.ip, self.key, version=self.version, persist=persist)
        d.set_socketTimeout(5)
        d.set_socketRetryLimit(2)
        return d

    def _set(self, dp, value):
        self.sent = (self.sent + [(dp, value)])[-20:]
        if self.fake:
            log.info("FAKE send dp %s = %s", dp, value)
            if dp == 20:
                self.fake_power = bool(value)
            return {"dps": {str(dp): value}}
        if not self.configured:
            raise RuntimeError("Device not configured: set DEVICE_ID, DEVICE_KEY and DEVICE_IP")
        with self.lock:
            r = self._device().set_value(dp, value)
        if isinstance(r, dict) and r.get("Error"):
            raise RuntimeError(f"Controller error: {r.get('Error')} ({r.get('Err')})")
        return r

    def send_command(self, cmd_hex, power_on=True):
        if power_on:
            self._set(20, True)
        return self._set(101, protocol.to_raw(cmd_hex))

    def save(self):
        """Store what the lights are showing now on the controller (E5 00). Until this is
        sent, a restart or power dip brings back whatever was stored before, including
        deleted timers."""
        return self._set(101, protocol.to_raw(protocol.save_cmd()))

    def send_many(self, cmds, gap=0.3):
        """Send several dp 101 packets on one connection, spaced like the app does."""
        self.sent = (self.sent + [(101, c) for c in cmds])[-20:]
        if self.fake:
            for c in cmds:
                log.info("FAKE send dp 101 = %s", c)
            return
        if not self.configured:
            raise RuntimeError("Device not configured: set DEVICE_ID, DEVICE_KEY and DEVICE_IP")
        with self.lock:
            d = self._device(persist=True)
            try:
                for n, c in enumerate(cmds):
                    if n:
                        time.sleep(gap)
                    r = d.set_value(101, protocol.to_raw(c))
                    if isinstance(r, dict) and r.get("Error"):
                        raise RuntimeError(f"Controller error: {r.get('Error')} ({r.get('Err')})")
            finally:
                d.close()

    def query(self, cmd_hex, prefix, wait=4.0):
        """Send a query on dp 101 and wait for the reply that starts with prefix (hex)."""
        if not self.configured or self.fake:
            return None
        with self.lock:
            d = self._device(persist=True)
            try:
                r, end = d.set_value(101, protocol.to_raw(cmd_hex)), time.time() + wait
                while True:
                    v = ((r or {}).get("dps") or {}).get("101") if isinstance(r, dict) else None
                    h = protocol.from_raw(v) if v else ""
                    if h.lower().startswith(prefix):
                        return h
                    if time.time() > end:
                        return None
                    r = d.receive()
            finally:
                d.close()

    def settings(self):
        """Controller settings from the FC status reply (None fields if it doesn't answer)."""
        if self.fake:
            return {"online": True, "fake": True, "power": self.fake_power, "brightness": 255, "speed": 5,
                    "colour_order": 2, "count": 150, "white_channel": True, "ic_type": 3, "version": None}
        if not self.configured:
            return {"online": False, "error": "not configured"}
        try:
            st = protocol.parse_status(self.query(protocol.query_status_cmd(), "bbfc"))
        except Exception as e:  # noqa: BLE001
            return {"online": False, "error": str(e)}
        if not st:
            return {"online": False, "error": "no status reply from the controller"}
        try:
            v = self.query(protocol.query_version_cmd(), "bbee", wait=2)   # BBEE vid:2 pid:2 fw:2
            st["version"] = int(v[12:16], 16) if v and len(v) >= 16 else None
        except Exception:  # noqa: BLE001
            st["version"] = None
        return {"online": True, **st}

    def play(self, pattern):
        cmd = protocol.scene_cmd(pattern)
        self.send_command(cmd)
        return cmd

    def power(self, on):
        return self._set(20, bool(on))

    def status(self):
        if self.fake:
            return {"online": True, "fake": True, "dps": {"20": self.fake_power}}
        if not self.configured:
            return {"online": False, "error": "not configured"}
        try:
            with self.lock:
                r = self._device().status()
        except Exception as e:  # noqa: BLE001
            return {"online": False, "error": str(e)}
        if not r or "Error" in r:
            return {"online": False, "error": (r or {}).get("Error", "no response")}
        return {"online": True, "dps": r.get("dps", {})}
