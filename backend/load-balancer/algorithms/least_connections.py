import threading


class LeastConnectionsBalancer:
    """Least-connections load balancer with round-robin tie-breaking.

    Reads real-time ``active_connections`` from the candidate snapshots supplied
    under ``RequestTracker._lock`` and breaks ties in round-robin order using a
    monotonic per-server pick sequence.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._seq = 0
        self._last_picked: dict[str, int] = {}

    def select_server(self, healthy_servers: list) -> dict | None:
        """Select the healthy server with the fewest real-time active connections.

        Args:
            healthy_servers: Serialised server dicts from RequestTracker
                             (must include ``"id"`` and ``"active_connections"``).

        Returns:
            The selected server dict, or ``None`` if the list is empty.
        """
        if not healthy_servers:
            return None

        with self._lock:
            pick = min(
                healthy_servers,
                key=lambda s: (
                    s.get("active_connections", 0),
                    self._last_picked.get(s["id"], 0),
                ),
            )
            self._seq += 1
            self._last_picked[pick["id"]] = self._seq
            return pick

    def reset(self) -> None:
        """Reset tie-breaking state (used for testing)."""
        with self._lock:
            self._seq = 0
            self._last_picked.clear()
