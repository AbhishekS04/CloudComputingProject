import threading


class LeastConnectionsBalancer:
    def __init__(self):
        self._seq = 0
        self._last_picked = {}
        self._lock = threading.Lock()

    def select_server(self, healthy_servers):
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
