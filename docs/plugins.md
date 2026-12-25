# Plugins

Each plugin is one folder in `plugins/`. Switch on the ones you use in `config/plugins.yaml`; the rest are never loaded.

| Plugin | Section | What you get | Connection |
|---|---|---|---|
| **WiZ** | `wiz` | Lamps and smart sockets | Home network |
| **Tapo** | `tapo` | Plugs with power readings, bulbs, sensor hub, camera | Home network |
| **Xiaomi air purifier** | `xiaomi_miio` | Smart Air Purifier 4: mode, dust, filter | Home network |
| **Bambu Lab** | `bambu` | Printer status, controls, camera, recent prints | Home network, or Bambu cloud |
| **Deco Wi-Fi** | `deco` | Who is connected, and how fast | Home network |
| **Mac monitor** | `monitor` | Brightness, volume, input, power | Cable (Apple silicon, without Docker) |
| **Spotify** | `spotify` | What is playing, control, speakers | Spotify |
| **Transmission** | `transmission` | Download speed and active torrents | Home network |
| **Alexa** | `alexa` | Echo speakers. Experimental: an unofficial login that can stop working | Amazon |

What each one can be told is in its `plugin.json`, and there is an example of all of them in [`config/plugins.example.yaml`](../config/plugins.example.yaml).

## Write your own

Two files. `plugins/my_lamp/plugin.json`:

```json
{
  "id": "my_lamp",
  "name": "My lamp",
  "description": "A lamp of my own.",
  "configKey": "my_lamp",
  "entry": "plugin:MyLamp",
  "requirements": [],
  "settings": {"host": {"required": true, "about": "its address"}}
}
```

`plugins/my_lamp/plugin.py`:

```python
from core.plugin_base import BasePlugin


class MyLamp(BasePlugin):
    id = "my_lamp"
    name = "My lamp"
    poll_interval = 30

    async def setup(self) -> bool:
        self.host = self.config["host"]
        self.register_entity("light.my_lamp", "My lamp", "light", state="off")
        return True

    async def poll(self):
        return []       # new readings, if there are any

    async def handle_action(self, entity_id, action, params):
        ...             # turn_on, turn_off: talk to the lamp here
        return {"success": True}
```

Add its section, restart, and it appears in every app, in chat and by voice. Nothing in the core changes.

- `GET /api/plugins` says why one is not running. A broken plugin never stops HomeBot.
- `capabilities`, `routes` and the rest are described at the top of [`core/plugin_loader.py`](../core/plugin_loader.py).
