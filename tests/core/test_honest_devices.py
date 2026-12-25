import asyncio
from types import SimpleNamespace as NS

import pytest

from plugins.lan_tapo.plugin import _confirm, _online, _unavailable


def test_offline_sensor_drops_its_last_reading():
    child = NS(sys_info={"status": "offline"}, modules={"TemperatureSensor": 1})
    assert not _online(child)
    (m,) = _unavailable(child, "hall")
    assert m["state"] == "unavailable" and m["value"] is None and m["attributes"]["temperature"] is None


def test_action_the_device_ignored_is_an_error():
    async def update():
        pass
    with pytest.raises(RuntimeError):
        asyncio.run(_confirm(NS(alias="lamp", is_on=True, update=update), False))
