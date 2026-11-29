import threading
import time
from collections import deque
from datetime import datetime, timezone


class RequestTracker:
    def __init__(self, initial_servers, max_logs=500):
        self._lock = threading.Lock()
        self._servers = {}
        for srv in initial_servers:
            srv_id = srv["id"]
            url = srv["url"]
            # Extract public host:port from url
            public_ip = srv.get("public_ip") or url.replace("http://", "").replace("https://", "").rstrip("/")
            private_ip = srv.get("private_ip") or {
                "server-1": "10.0.1.10",
                "server-2": "10.0.1.11",
                "server-3": "10.0.1.12",
            }.get(srv_id, f"10.0.1.{10 + len(self._servers)}")

            self._servers[srv_id] = {
                "id": srv_id,
                "name": srv.get("name", srv_id),
                "url": url,
                "public_ip": public_ip,
                "private_ip": private_ip,
                "status": "healthy",
                "enabled": True,
                "active_connections": 0,
                "total_requests": 0,
                "failed_requests": 0,
                "total_response_time_ms": 0.0,
                "avg_response_time_ms": 0.0,
                "last_checked": None,
                "crashed_until": 0.0,
                "crash_reason": None,
            }
        self._logs = deque(maxlen=max_logs)
        self._request_counter = 0
        self._total_requests = 0
        self._successful_requests = 0
        self._failed_requests = 0
        self._total_latency_ms = 0.0

    def get_all_servers(self):
        with self._lock:
            return [self._serialize_server(s) for s in self._servers.values()]

    def get_healthy_servers(self):
        with self._lock:
            return [
                self._serialize_server(s)
                for s in self._servers.values()
                if s["enabled"] and s["status"] == "healthy"
            ]

    def get_server(self, server_id):
        with self._lock:
            srv = self._servers.get(server_id)
            return self._serialize_server(srv) if srv else None

    def add_server(self, server_id, url, name=None, public_ip=None, private_ip=None):
        with self._lock:
            pub = public_ip or url.replace("http://", "").replace("https://", "").rstrip("/")
            priv = private_ip or f"10.0.1.{10 + len(self._servers)}"
            self._servers[server_id] = {
                "id": server_id,
                "name": name or server_id,
                "url": url.rstrip("/"),
                "public_ip": pub,
                "private_ip": priv,
                "status": "healthy",
                "enabled": True,
                "active_connections": 0,
                "total_requests": 0,
                "failed_requests": 0,
                "total_response_time_ms": 0.0,
                "avg_response_time_ms": 0.0,
                "last_checked": None,
                "crashed_until": 0.0,
                "crash_reason": None,
            }
            return self._serialize_server(self._servers[server_id])

    def remove_server(self, server_id):
        with self._lock:
            return self._servers.pop(server_id, None) is not None

    def toggle_server(self, server_id):
        with self._lock:
            srv = self._servers.get(server_id)
            if not srv:
                return None
            # If node was crashed/unhealthy while enabled, restoring brings it back healthy
            if srv["enabled"] and srv["status"] == "unhealthy":
                srv["status"] = "healthy"
                srv["crashed_until"] = 0.0
                srv["crash_reason"] = None
                return self._serialize_server(srv)

            srv["enabled"] = not srv["enabled"]
            if not srv["enabled"]:
                srv["status"] = "offline"
                srv["crashed_until"] = 0.0
                srv["crash_reason"] = None
            else:
                srv["status"] = "healthy"
                srv["crashed_until"] = 0.0
                srv["crash_reason"] = None
            return self._serialize_server(srv)

    def mark_crashed(self, server_id, cooldown_seconds=0.0, reason="Connection Failed"):
        with self._lock:
            srv = self._servers.get(server_id)
            if not srv:
                return None
            srv["status"] = "unhealthy"
            srv["crashed_until"] = (time.time() + cooldown_seconds) if cooldown_seconds > 0 else 0.0
            srv["crash_reason"] = reason
            srv["last_checked"] = datetime.now(timezone.utc).isoformat()
            return self._serialize_server(srv)

    def recover_server(self, server_id):
        with self._lock:
            srv = self._servers.get(server_id)
            if not srv:
                return None
            srv["enabled"] = True
            srv["status"] = "healthy"
            srv["crashed_until"] = 0.0
            srv["crash_reason"] = None
            srv["last_checked"] = datetime.now(timezone.utc).isoformat()
            return self._serialize_server(srv)

    def update_health(self, server_id, is_healthy):
        with self._lock:
            srv = self._servers.get(server_id)
            if not srv:
                return False, None
            prev_status = srv["status"]
            now = time.time()
            srv["last_checked"] = datetime.now(timezone.utc).isoformat()
            if not srv["enabled"]:
                srv["status"] = "offline"
            elif srv.get("crashed_until", 0.0) > now:
                srv["status"] = "unhealthy"
            else:
                if is_healthy:
                    srv["status"] = "healthy"
                    srv["crashed_until"] = 0.0
                    srv["crash_reason"] = None
                else:
                    srv["status"] = "unhealthy"
                    if not srv.get("crash_reason"):
                        srv["crash_reason"] = "Health Check Failed"
            return (srv["status"] != prev_status), self._serialize_server(srv)

    def acquire_connection(self, selector_fn, exclude_ids=None):
        """Atomically select a healthy candidate and increment its active connections."""
        excluded = exclude_ids or set()
        with self._lock:
            candidates = [
                self._serialize_server(s)
                for s in self._servers.values()
                if s["enabled"] and s["status"] == "healthy" and s["id"] not in excluded
            ]
            if not candidates:
                return None, None, 0

            selected = selector_fn(candidates)
            if not selected:
                return None, None, len(candidates)

            srv_id = selected["id"]
            self._request_counter += 1
            req_id = f"req-{self._request_counter:04d}"
            srv = self._servers.get(srv_id)
            if srv:
                srv["active_connections"] += 1
            return selected, req_id, len(candidates)

    def start_connection(self, server_id):
        with self._lock:
            self._request_counter += 1
            req_id = f"req-{self._request_counter:04d}"
            srv = self._servers.get(server_id)
            if srv:
                srv["active_connections"] += 1
            return req_id

    def end_connection(self, server_id, req_id, algorithm, success, response_time_ms, status_code=200, error=None):
        with self._lock:
            srv = self._servers.get(server_id)
            if srv:
                srv["active_connections"] = max(0, srv["active_connections"] - 1)
                srv["total_requests"] += 1
                if success:
                    srv["total_response_time_ms"] += response_time_ms
                    completed = srv["total_requests"] - srv["failed_requests"]
                    if completed > 0:
                        srv["avg_response_time_ms"] = round(srv["total_response_time_ms"] / completed, 2)
                else:
                    srv["failed_requests"] += 1

            self._total_requests += 1
            if success:
                self._successful_requests += 1
                self._total_latency_ms += response_time_ms
            else:
                self._failed_requests += 1

            log_entry = {
                "id": req_id,
                "request_id": req_id,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "algorithm": algorithm,
                "server_id": server_id,
                "selected_server": server_id,
                "status": "success" if success else "error",
                "status_code": status_code,
                "response_time_ms": round(response_time_ms, 2),
                "error": error,
            }
            self._logs.appendleft(log_entry)
            return log_entry

    def get_logs(self, limit=100):
        with self._lock:
            return list(self._logs)[:limit]

    def get_stats(self, current_algorithm):
        with self._lock:
            servers_list = list(self._servers.values())
            healthy_count = sum(1 for s in servers_list if s["enabled"] and s["status"] == "healthy")
            active_conns = sum(s["active_connections"] for s in servers_list)
            avg_latency = (
                round(self._total_latency_ms / self._successful_requests, 2)
                if self._successful_requests > 0
                else 0.0
            )
            return {
                "algorithm": current_algorithm,
                "total_requests": self._total_requests,
                "successful_requests": self._successful_requests,
                "failed_requests": self._failed_requests,
                "active_connections": active_conns,
                "avg_response_time_ms": avg_latency,
                "healthy_servers": healthy_count,
                "total_servers": len(servers_list),
                "servers": [self._serialize_server(s) for s in servers_list],
            }

    @staticmethod
    def _serialize_server(srv):
        return {
            "id": srv["id"],
            "name": srv["name"],
            "url": srv["url"],
            "public_ip": srv.get("public_ip") or srv["url"].replace("http://", "").replace("https://", "").rstrip("/"),
            "private_ip": srv.get("private_ip") or "10.0.1.10",
            "status": srv["status"],
            "enabled": srv["enabled"],
            "active_connections": srv["active_connections"],
            "total_requests": srv["total_requests"],
            "failed_requests": srv["failed_requests"],
            "avg_response_time_ms": srv["avg_response_time_ms"],
            "last_checked": srv["last_checked"],
            "crash_reason": srv.get("crash_reason"),
        }
