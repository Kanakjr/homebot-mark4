# How it works

![The apps talk to the core; the core reaches devices, the database and a model](images/flow.svg)

| Part | Where | Job |
|---|---|---|
| Core | `core/` | The API, modes, routines, timers, chat and talk |
| Plugins | `plugins/` | The only code that knows a brand |
| Dashboard | `dashboard/` | Next.js. Adds the key on the server, so browsers never see it |
| iPad app | `apple/` | SwiftUI |
| Android app | `android/` | Kotlin and Jetpack Compose |
| Database | `db/schema.sql` | Readings, chats and memories |

## Five ideas

1. **Roles, not names.** The core asks for "the bedside light", never for a device of one home. `config/home_devices.yaml` says which device that is.
2. **Apps ask what exists.** `GET /api/home-layout` lists the lamps, plugs, sensors and parts of this home. What is not listed is not shown.
3. **One tool list.** Talking, chat and Telegram share the tools in `core/toolbox/`, so a new one works everywhere.
4. **Simple things need no model.** "Turn off the table lamp" is understood and done locally.
5. **Some plugs never go off.** Every way of switching passes `core/protected.py`.

## Fast on every screen

- Readings that are slow to work out are kept by the core (`core/kept.py`) and made again in the background (`core/rewarm.py`), so a page seldom waits for them.
- The apps show what they last saw at once, then what is new. A reading that is too old is not shown as current.
- `core/watchdog.py` ends a core that is stuck, so that Docker starts it again.

## API

All of it needs the header `X-API-Key`, except the health check.

| Call | Gives |
|---|---|
| `GET /api/health` | Whether it runs |
| `GET /api/home-layout` | What this home has |
| `GET /api/entities` | Every device and its state |
| `GET /api/modes` | Room modes |
| `GET /api/history/energy?range=week` | Power, with the period before |
| `GET /api/plugins` | Every plugin, and what it still needs |

The full list is at `/docs` on the core.

A device can have its own key with fewer rights: `scripts/device_keys.py`.

## Tests

```bash
pip install pytest && python -m pytest tests/core # core and plugins
cd dashboard && npm test                          # dashboard
sh apple/shots.sh /tmp/shots                      # iPad app, on a Mac; also draws every screen
cd android && ./gradlew testDebugUnitTest          # Android app
```
