# Rules for coding agents

## Privacy
- Never commit a key, password, home address on the network, or a person's name. They live only in ignored files: `.env`, `config/plugins.yaml`, `config/home_devices.yaml`, `config/personas.yaml`, `config/*.local.yaml`.
- A new setting also goes into the matching example file, with a made-up value.

## Devices
- Everything goes through a plugin in `plugins/`. The core never imports or names one; `core/plugin_loader.py` finds them.
- Never name a device of one home in `core/`. Ask `core/roles.py` (`roles.get("bedside_light")`, `roles.lamps()`) and expect an empty answer.
- What a plugin's devices can do is `capabilities` in its `plugin.json`, never a check on the plugin's name.
- Every way of switching passes `core/protected.py`. Without the list in `config/home_devices.yaml`, no plug can be switched off.

## Tools (`core/toolbox/`)
- Voice, chat and Telegram share one list. Add a module and mark its functions with `@tool`.
- Keep it short: add an `action` to an existing tool before adding a tool. `home_state` and `home_control` already work for any new device.
- `confirm=` for what costs money or cannot be undone, `chat_only=` for what a voice must never do, `voice=False` for what should not reach a cloud model.

## Apps
- The dashboard, the iPad app and the Android app ask `GET /api/home-layout` what this home has. What is not listed is left out; what is listed but silent is shown as not answering.
- A new page goes into all three. The Android app follows the iPad app; what differs on purpose is in [android/README.md](android/README.md).
- Charts use `isAnimationActive={false}`, or they stay blank in snapshots.

## Before you finish
- Tests: see [docs/architecture.md](docs/architecture.md#tests). `test_roles.py` and `test_nothing_private.py` check the rules above.
- Changed `docs/` or `site/`? `python site/build.py`, then look at it.
