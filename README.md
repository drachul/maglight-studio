# Maglight Studio

A small web app for designing, testing and saving patterns for Magnificent Lighting
permanent lights (Tuya controller, product `pcklfzfkw0ooyc4j`), with export to
Home Assistant through Tuya Local.

> An independent, unofficial project. It isn't affiliated with, endorsed by, or supported
> by Magnificent Lighting or Tuya. See [Disclaimer](#disclaimer).

The UI has three tabs:

- **Control** (default): power, overall brightness, effect speed, solid colour with presets, the controller's
  live settings (bulb count, colour order, chip type, firmware), controller setup and restart.
- **Individual lights:** select bulbs (click, Shift+click range, drag, "every N on/M off", typed ranges,
  same colour), colour them, blend across a selection, undo/redo. Save selections as named **groups**, and
  every bulb's colour as named **layouts**. **Live** sends each change straight away; a layout can also be
  stored on the controller so it survives a power cycle.
- **Patterns:** the pattern library and editor described below. On load, the roofline preview shows what
  the lights are probably doing. The controller can't report its current effect, so this is whichever is
  newer: what Studio last sent, or the pattern last chosen in Home Assistant's Saved pattern select (needs
  `HA_URL` + `HA_TOKEN`). Power, brightness and speed come live from the controller.

Pattern features:

- **Library:** your own patterns, plus the saved patterns from the Magnificent app if you import your copy of its library, organised in folders.
- **Editor:** effect, direction or spacing, speed (1–10), brightness, background, and up to 16 colours (RGB + white channel + per-colour brightness), with an animated roofline preview in the browser. The preview approximates the effect; the real controller may differ.
- **Try on house:** sends the pattern straight to the controller without saving it.
- **Play:** plays any saved pattern from the library list.
- **Home Assistant export:** only the patterns or folders you tick are exported. One button writes the Tuya Local device config and an HA package (folder + pattern dropdowns), then reloads HA if a token is set.

## Setup

1. Copy `DEFAULT-DB-xx.db` (from the Magnificent app data you pulled) into `./data/`.
   It's imported on first start. You can also import it later from the Home Assistant panel.
2. Create the controller settings file: `cp .env.sample .env`, then edit `.env`:
   - `DEVICE_ID`, `DEVICE_KEY`: from tinytuya's `devices.json` (`id`, `key`). The key changes every time the controller is re-paired.
   - `DEVICE_IP`: the controller's address (give it a DHCP reservation).
   - `DEVICE_VERSION`: leave at `3.5`.
3. Edit `docker-compose.yml`:
   - The `/ha-config` volume: point it at your Home Assistant config folder. Remove it if HA runs on another machine; use the download buttons instead.
   - `HA_URL` + `HA_TOKEN` (optional): a long-lived access token lets the tool reload HA after export.
   - `HA_SAVED_PATTERN_ENTITY`, `HA_RELOAD_ENTITY`: your Tuya Local entity ids. Use the lights' `light.` entity for reload; it exists even before the first export.
4. `docker compose up -d --build`, then open `http://<host>:8099`.

The HA package needs packages enabled in `configuration.yaml`:

```yaml
homeassistant:
  packages: !include_dir_named packages
```

## What the export writes

- `custom_components/tuya_local/devices/magnificent_lighting_permanent.yaml`: light (power, brightness, colour), the controller's built-in named patterns (dp 21), and a **Saved pattern** select (dp 101) with one option per exported pattern, labelled `Folder / Name`.
- `packages/maglight.yaml`: `input_select.maglight_folder` and `input_select.maglight_pattern`, plus two automations. Choosing a folder refills the pattern list; choosing a pattern plays it.

Both files are regenerated on every export, so don't hand-edit them. HACS updates of Tuya Local replace its devices folder, so export again after updating Tuya Local.

## Notes

- There's no login. Run it on your home network only.
- Commands go to Tuya dp 101 as base64-encoded raw bytes (`AA F6 …` + CRC-8/MAXIM); see `app/protocol.py`.
  Individual bulbs use the app's "custom mode" commands: `E7` enter, `E8` set listed bulbs, `EB` show a
  whole layout, `E5` store it (25 bulbs per packet). Settings use `F3` brightness, `F4` speed, `F7` colour
  order, `F8` bulb count, `FA` chip type, `FC` status query, `AF` restart.
- `MAGLIGHT_FAKE=1` runs the UI without a controller (commands are only logged).

## Running without Docker

```bash
pip install -r requirements.txt
set -a; . ./.env; set +a          # load the controller settings
DATA_DIR=./data uvicorn app.main:app --port 8099
```

## Disclaimer

Maglight Studio is an independent, unofficial project. It is not affiliated with,
endorsed by, or supported by Magnificent Lighting or Tuya. Product names and
trademarks belong to their owners and are used here only to describe compatibility.

This repository doesn't include Magnificent Lighting's app, pattern library or branding.
To import the app's saved patterns, you need to supply your own copy of the library
database (`DEFAULT-DB-xx.db`) from the Magnificent app on your own device.

The controller commands were worked out for interoperability with lights the author owns.
Use this at your own risk: changing controller settings or sending unexpected commands could
affect how your lights behave, and may affect any warranty or support from your installer.
