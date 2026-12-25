"""
HomeBot Base Plugin Architecture
Unified abstract base class for all hardware and service plugins.
"""

from abc import ABC, abstractmethod
from typing import Any, Callable, Dict, List, Optional


class BasePlugin(ABC):
    """Abstract base class that all HomeBot plugins must inherit from."""

    id: str = "base_plugin"
    name: str = "Base Plugin"
    description: str = "Base plugin template"
    version: str = "2.0.0"
    icon: str = "plug"
    poll_interval: int = 15  # Default polling interval in seconds
    camera: str = ""  # "room" or "printer" when the plugin has that camera; see camera_jpeg

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        self.config = config or {}
        self.is_ready = False
        self._entities: Dict[str, Dict[str, Any]] = {}

    @abstractmethod
    async def setup(self) -> bool:
        """Initialize connections, authenticate, and register initial entities."""
        pass

    async def teardown(self) -> None:
        """Clean up active network connections, sockets, and timers."""
        pass

    @abstractmethod
    async def poll(self) -> List[Dict[str, Any]]:
        """
        Periodically called by the poller loop.
        Returns a list of metric dictionaries:
        [
            {
                "entity_id": "light.ceiling",
                "metric_name": "state",
                "value": 1.0,
                "unit": None,
                "attributes": {"brightness": 255, "colortemp": 2200}
            }, ...
        ]
        """
        pass

    def get_entities(self) -> List[Dict[str, Any]]:
        """Return all managed entity descriptors for UI and dashboard rendering."""
        return list(self._entities.values())

    def register_entity(
        self,
        entity_id: str,
        name: str,
        domain: str,
        state: str = "off",
        attributes: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Helper to register or update an entity descriptor."""
        entity = {
            "entity_id": entity_id,
            "name": name,
            "domain": domain,
            "plugin": self.id,
            "state": state,
            "attributes": attributes or {},
        }
        self._entities[entity_id] = entity
        return entity

    async def handle_action(
        self,
        entity_id: str,
        action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Any:
        """Execute a direct device action (e.g. toggle, set_brightness, set_speed)."""
        raise NotImplementedError(f"Plugin {self.id} does not support action '{action}' on {entity_id}")

    async def camera_jpeg(self) -> Optional[bytes]:
        """The newest picture of the plugin's camera, or None. It must not raise."""
        return None

    def get_tools(self) -> List[Callable]:
        """Return list of typed, docstring-annotated callables for AI Agent tool binding."""
        return []

    async def health_check(self) -> Dict[str, Any]:
        """Return plugin operational status and health metrics."""
        return {
            "id": self.id,
            "name": self.name,
            "status": "healthy" if self.is_ready else "unhealthy",
            "entity_count": len(self._entities),
        }
