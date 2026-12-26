# Setup

## 1. Start the server

```bash
cp .env.example .env
```

Fill in two values. `openssl rand -hex 32` makes a good one.

| Setting | What it is |
|---|---|
| `HOMEBOT_API_KEY` | The key every app uses. Keep it private: it controls your home. |
| `DB_PASSWORD` | For the database. Choose it before the first start. |
| `GEMINI_API_KEY` | Optional. Talking and chat. |
| `TZ` | Your time zone, such as `Europe/Berlin`. |

```bash
docker compose up -d
docker compose logs -f core     # what it is doing
```

The dashboard is at <http://localhost:3001>, on this computer only. **It has no login of its own.** Put one in front of it, such as Cloudflare Access or Tailscale, before you open it to a network.

## 2. Add your devices

```bash
cp config/plugins.example.yaml config/plugins.yaml
```

Fill in the plugins you use, set `enabled: true` on them, then:

```bash
docker compose restart core
```

To see what is on, and what a plugin still needs:

```bash
curl -s -H "X-API-Key: YOUR_KEY" http://localhost:8321/api/plugins
```

More in [plugins](plugins.md).

## 3. Describe your home

HomeBot needs to know which lamp is which. Copy the example and use the ids shown on the **Devices** page:

```bash
cp config/home_devices.example.yaml config/home_devices.yaml
```

```yaml
room: Bedroom
protected: [switch.server_plug]     # never switched off, by anyone
roles:
  main_light: light.table_lamp
  bedside_light: light.bedside
energy_plugs: [switch.server_plug]
```

> [!IMPORTANT]
> Until `protected` is there, HomeBot switches off no plug at all. Write `protected: []` if any plug may go off.

Restart the core once more. Modes, colours and routines now appear.

## 4. The iPad app

You need a Mac with Xcode and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```bash
cd apple
cp Config/Private.xcconfig.example Config/Private.xcconfig     # your team id
xcodegen generate && open HomeBot.xcodeproj
```

Run it on the iPad. It asks once for the address, such as `my-mac.local:8321`, and a key. Give each device a key of its own, so you can take it back later:

```bash
docker compose exec core python scripts/device_keys.py add ipad app
```

## 5. The Android app

You need JDK 21 and the Android SDK, and a phone with Android 13 or later. Turn on USB debugging and connect it.

```bash
cd android
echo "sdk.dir=/path/to/your/android-sdk" > local.properties
./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

The app asks once for the address and a key, as on the iPad. Give the phone its own:

```bash
docker compose exec core python scripts/device_keys.py add phone app
```

An address without `https` works only inside your home network.

> [!IMPORTANT]
> `private.properties` can put the address and key into the app, so that it connects by itself. Never share an APK built that way: anyone who has it can read the key.

## 6. The Kitchen

It works without any setup. The recipes, fish and cooker settings are in `config/kitchen.json`, 28 dishes in all: 18 for a combi cooker that steams and crisps (4 of them also with a pan version), and 10 for a pan. Change them to what you cook, then restart the core.

## Optional

After a change in `.env`, run `docker compose up -d`: a restart does not read it again. For files in `config/`, `docker compose restart core` is enough.

| To get | Do this |
|---|---|
| Telegram | Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USERS` in `.env` |
| Electricity costs | Set `ELECTRICITY_RATE` and `ELECTRICITY_CURRENCY` |
| A camera | Copy `go2rtc.example.yaml` to `config/go2rtc.yaml` and set `camera_ip` for Tapo |
| Its own character | Copy `config/personas.example.yaml` to `personas.yaml`; for talking, `live.example.yaml` to `live.local.yaml` |
| A local model | Any OpenAI-style server: set `RAPID_MLX_URL`, `MODEL_NAME` and `BUSY_BACKUP=gemini`. From Docker, the computer itself is `host.docker.internal` |
| Your rooms on the home map | `PUT /api/floorplan/config`. `GET` it first; add `rooms`, each with `name`, `x`, `y`, `width`, `height` on a 1000 × 500 drawing |

## Without Docker

The monitor plugin talks to the Mac's own screen, so it needs HomeBot to run directly on the Mac:

Give the `db` service in `docker-compose.yml` a port, `ports: ["127.0.0.1:5432:5432"]`, and set `DATABASE_URL` in `.env`. Then:

```bash
docker compose up -d db
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m core.plugin_loader --requirements > plugin-requirements.txt && pip install -r plugin-requirements.txt
python run_server.py
```

## If something is off

| You see | Try |
|---|---|
| Core stops at once | `docker compose logs core` names the missing setting |
| A plugin is missing | `/api/plugins` (step 2) names the setting or package it needs |
| A plug will not switch off | It is in `protected`, or that list is missing |
| No costs | Both the rate and the currency must be set |
