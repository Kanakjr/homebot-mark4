"""What a live connection does not need to hear again. Most polls find what the last one found.

Only the socket and the event stream use this: the state bus, its history and the metrics see every update.
"""
import time
from typing import Any, Dict, Tuple

# Say "still the same" once a minute. Nothing waits for it: pongs keep the app connected, the first update after
# an action always passes, and what really changes (a plug's power) is sent as it does.
REPEAT_S = 60.0


def _what(state: Dict[str, Any]) -> str:
    """A copy as text, so a change made inside a list or dict is seen. last_updated alone is no news."""
    return repr((state.get("state"), state.get("name"), state.get("attributes")))


class Repeats:
    """One per connection. acted is the bus's record of when something was last done to each entity."""

    def __init__(self, acted: Dict[str, str]):
        self._acted = acted
        self._sent: Dict[str, Tuple[str, float, str]] = {}      # entity -> what, when sent, the update's time

    def sent(self, entity_id: str, state: Dict[str, Any], at: str) -> None:
        self._sent[entity_id] = (_what(state), time.monotonic(), at)

    def wanted(self, event: Dict[str, Any]) -> bool:
        """True when the event should be sent, and then remembers it as sent."""
        entity_id, state = event.get("entity_id"), event.get("new_state") or {}
        at = event.get("timestamp") or ""
        had = self._sent.get(entity_id)
        if (had and had[0] == _what(state) and time.monotonic() - had[1] < REPEAT_S
                # the first word after an action is always passed on, even "nothing changed"
                and not had[2] < self._acted.get(entity_id, "") <= at):
            return False
        self.sent(entity_id, state, at)
        return True
