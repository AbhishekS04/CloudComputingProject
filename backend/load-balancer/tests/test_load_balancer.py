import os
import sys
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch, MagicMock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import pytest
import requests
from app import create_app


@pytest.fixture
def client():
    app = create_app(start_health_checker=False)
    app.config["TESTING"] = True
    with app.test_client() as test_client:
        yield test_client, app


def _mock_backend_post(url, json=None, timeout=15.0):
    resp = MagicMock()
    resp.status_code = 200
    if "5001" in url:
        sid = "server-1"
    elif "5002" in url:
        sid = "server-2"
    else:
        sid = "server-3"
    resp.json.return_value = {
        "server_id": sid,
        "status": "success",
        "message": f"Request processed successfully by {sid}",
    }
    return resp


def test_health_and_servers(client):
    test_client, _ = client
    res = test_client.get("/health")
    assert res.status_code == 200
    data = res.get_json()
    assert data["status"] == "healthy"
    assert data["healthy_servers"] == 3

    srv_res = test_client.get("/api/servers")
    assert srv_res.status_code == 200
    assert len(srv_res.get_json()["servers"]) == 3

    algo_res = test_client.get("/api/algorithm")
    assert algo_res.status_code == 200
    assert algo_res.get_json()["supported"] == ["round_robin", "least_connections"]

    bad_algo_res = test_client.post("/api/algorithm", json={"algorithm": "ip_hash"})
    assert bad_algo_res.status_code == 400


@patch("app.requests.post", side_effect=_mock_backend_post)
def test_round_robin_distribution(mock_post, client):
    test_client, _ = client
    selected = []
    for _ in range(6):
        res = test_client.post("/api/request", json={})
        assert res.status_code == 200
        selected.append(res.get_json()["selected_server"])

    assert selected == [
        "server-1", "server-2", "server-3",
        "server-1", "server-2", "server-3",
    ]


@patch("app.requests.post", side_effect=_mock_backend_post)
def test_least_connections_selection(mock_post, client):
    test_client, app = client
    res = test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    assert res.status_code == 200
    assert res.get_json()["algorithm"] == "least_connections"

    # Simulate active connections: server-1 has 4, server-2 has 2, server-3 has 1
    app.tracker._servers["server-1"]["active_connections"] = 4
    app.tracker._servers["server-2"]["active_connections"] = 2
    app.tracker._servers["server-3"]["active_connections"] = 1

    req_res = test_client.post("/api/request", json={})
    assert req_res.status_code == 200
    assert req_res.get_json()["selected_server"] == "server-3"


@patch("app.requests.post", side_effect=_mock_backend_post)
def test_least_connections_rotates_fairly_when_idle_and_after_ties_change(mock_post, client):
    test_client, app = client
    res = test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    assert res.status_code == 200

    # Sequential requests where every node finishes immediately (0 active_connections each)
    seq_picks = [
        test_client.post("/api/request", json={}).get_json()["selected_server"]
        for _ in range(6)
    ]
    assert seq_picks == [
        "server-1", "server-2", "server-3",
        "server-1", "server-2", "server-3",
    ]

    # When one node has higher load, tied idle nodes still rotate rather than sticking to server-1
    app.tracker._servers["server-2"]["active_connections"] = 3
    two_way_picks = [
        test_client.post("/api/request", json={}).get_json()["selected_server"]
        for _ in range(4)
    ]
    assert two_way_picks == ["server-1", "server-3", "server-1", "server-3"]


@patch("app.requests.post", side_effect=_mock_backend_post)
def test_skips_unhealthy_server(mock_post, client):
    test_client, app = client
    app.tracker.update_health("server-2", False)

    selected = []
    for _ in range(4):
        res = test_client.post("/api/request", json={})
        assert res.status_code == 200
        selected.append(res.get_json()["selected_server"])

    assert "server-2" not in selected
    assert selected == ["server-1", "server-3", "server-1", "server-3"]


@patch("app.requests.post", side_effect=_mock_backend_post)
def test_stats_and_logs_recorded(mock_post, client):
    test_client, _ = client
    test_client.post("/api/request", json={})
    test_client.post("/api/request", json={})

    stats = test_client.get("/api/stats").get_json()
    assert stats["total_requests"] == 2
    assert stats["successful_requests"] == 2

    logs = test_client.get("/api/logs").get_json()["logs"]
    assert len(logs) == 2


def test_least_connections_uses_realtime_active_connections_not_cumulative_counts(client):
    test_client, app = client
    res = test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    assert res.status_code == 200

    # server-1 has the highest cumulative total_requests (100), but 0 real-time active connections.
    app.tracker._servers["server-1"]["total_requests"] = 100
    app.tracker._servers["server-1"]["active_connections"] = 0
    app.tracker._servers["server-2"]["total_requests"] = 1
    app.tracker._servers["server-2"]["active_connections"] = 2
    app.tracker._servers["server-3"]["total_requests"] = 2
    app.tracker._servers["server-3"]["active_connections"] = 3

    with patch("app.requests.post", side_effect=_mock_backend_post):
        req_res = test_client.post("/api/request", json={})

    assert req_res.status_code == 200
    assert req_res.get_json()["selected_server"] == "server-1"


def test_least_connections_increments_before_forwarding_and_decrements_after_completion(client):
    test_client, app = client
    test_client.post("/api/algorithm", json={"algorithm": "least_connections"})

    observed_in_flight = {}

    def _inspecting_post(url, json=None, timeout=15.0):
        stats = app.tracker.get_stats("least_connections")
        observed_in_flight["total_active"] = stats["active_connections"]
        observed_in_flight["per_server"] = {
            s["id"]: s["active_connections"] for s in stats["servers"]
        }
        return _mock_backend_post(url, json=json, timeout=timeout)

    with patch("app.requests.post", side_effect=_inspecting_post):
        res = test_client.post("/api/request", json={})

    assert res.status_code == 200
    selected = res.get_json()["selected_server"]
    assert observed_in_flight["total_active"] == 1
    assert observed_in_flight["per_server"][selected] == 1

    post_stats = test_client.get("/api/stats").get_json()
    assert post_stats["active_connections"] == 0
    assert post_stats["total_requests"] == 1
    assert post_stats["successful_requests"] == 1
    assert all(s["active_connections"] == 0 for s in post_stats["servers"])


def test_least_connections_decrements_active_connections_on_failure_and_timeout(client):
    test_client, app = client
    test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    server1_url = app.tracker.get_server("server-1")["url"]

    # 1) Timeout on server-1 fails over to server-2 and decrements server-1 in finally
    def _timeout_server1(url, json=None, timeout=15.0):
        if url.startswith(server1_url):
            srv = app.tracker.get_server("server-1")
            assert srv["active_connections"] == 1
            raise requests.exceptions.Timeout("timed out")
        return _mock_backend_post(url, json=json, timeout=timeout)

    with patch("app.requests.post", side_effect=_timeout_server1):
        res = test_client.post("/api/request", json={})

    assert res.status_code == 200
    assert res.get_json()["selected_server"] == "server-2"
    stats = test_client.get("/api/stats").get_json()
    assert stats["active_connections"] == 0
    assert stats["total_requests"] == 2
    assert stats["successful_requests"] == 1
    assert stats["failed_requests"] == 1
    assert all(s["active_connections"] == 0 for s in stats["servers"])

    # 2) ConnectionError on all remaining servers still decrements active_connections to 0
    def _conn_error(url, json=None, timeout=15.0):
        raise requests.exceptions.ConnectionError("connection refused")

    with patch("app.requests.post", side_effect=_conn_error):
        fail_res = test_client.post("/api/request", json={})

    assert fail_res.status_code == 502
    stats_after = test_client.get("/api/stats").get_json()
    assert stats_after["active_connections"] == 0
    assert all(s["active_connections"] == 0 for s in stats_after["servers"])

    # 3) Recover servers and verify non-JSON response / HTTP 500 error also decrements active_connections
    test_client.post("/api/servers/recover")

    def _bad_json_then_500(url, json=None, timeout=15.0):
        resp = MagicMock()
        if url.startswith(server1_url):
            resp.status_code = 502
            resp.json.side_effect = ValueError("invalid json")
            return resp
        resp.status_code = 500
        resp.json.return_value = {"status": "error", "processing_time_ms": 2.0}
        return resp

    with patch("app.requests.post", side_effect=_bad_json_then_500):
        err_res = test_client.post("/api/request", json={})

    assert err_res.status_code == 500
    stats_final = test_client.get("/api/stats").get_json()
    assert stats_final["active_connections"] == 0
    assert all(s["active_connections"] == 0 for s in stats_final["servers"])


def test_least_connections_concurrent_requests_atomic_and_tie_broken(client):
    test_client, app = client
    test_client.post("/api/algorithm", json={"algorithm": "least_connections"})

    barrier = threading.Barrier(9, timeout=5.0)
    in_flight_snapshots = []
    snap_lock = threading.Lock()

    def _barrier_post(url, json=None, timeout=15.0):
        barrier.wait()
        stats = app.tracker.get_stats("least_connections")
        with snap_lock:
            in_flight_snapshots.append({
                "total": stats["active_connections"],
                "per_server": {s["id"]: s["active_connections"] for s in stats["servers"]},
            })
        return _mock_backend_post(url, json=json, timeout=timeout)

    def _send_one():
        with app.test_client() as tc:
            return tc.post("/api/request", json={})

    with patch("app.requests.post", side_effect=_barrier_post):
        with ThreadPoolExecutor(max_workers=9) as pool:
            responses = list(pool.map(lambda _: _send_one(), range(9)))

    assert all(r.status_code == 200 for r in responses)
    picks = Counter(r.get_json()["selected_server"] for r in responses)
    assert picks == {"server-1": 3, "server-2": 3, "server-3": 3}

    # While all 9 were in flight simultaneously, each server held exactly 3 active connections
    assert any(
        snap["total"] == 9 and snap["per_server"] == {"server-1": 3, "server-2": 3, "server-3": 3}
        for snap in in_flight_snapshots
    )

    final_stats = test_client.get("/api/stats").get_json()
    assert final_stats["active_connections"] == 0
    assert final_stats["total_requests"] == 9
    assert final_stats["successful_requests"] == 9
    assert final_stats["failed_requests"] == 0
    assert all(s["active_connections"] == 0 for s in final_stats["servers"])


def test_least_connections_routes_away_from_slow_server_under_concurrency(client):
    test_client, app = client
    test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    server1_url = app.tracker.get_server("server-1")["url"]

    def _heterogeneous_post(url, json=None, timeout=15.0):
        if url.startswith(server1_url):
            time.sleep(0.06)
        else:
            time.sleep(0.005)
        return _mock_backend_post(url, json=json, timeout=timeout)

    def _send_one():
        with app.test_client() as tc:
            return tc.post("/api/request", json={})

    with patch("app.requests.post", side_effect=_heterogeneous_post):
        with ThreadPoolExecutor(max_workers=9) as pool:
            responses = list(pool.map(lambda _: _send_one(), range(30)))

    assert all(r.status_code == 200 for r in responses)
    picks = Counter(r.get_json()["selected_server"] for r in responses)
    assert picks["server-2"] > picks["server-1"]
    assert picks["server-3"] > picks["server-1"]

    final_stats = test_client.get("/api/stats").get_json()
    assert final_stats["active_connections"] == 0
    assert final_stats["total_requests"] == 30
    assert final_stats["successful_requests"] == 30
    assert final_stats["failed_requests"] == 0


@pytest.mark.parametrize("request_count", [30, 50, 100, 150, 200, 250, 350])
def test_least_connections_sequential_distribution_across_three_servers(client, request_count):
    test_client, _ = client
    res = test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    assert res.status_code == 200

    counts = Counter()
    with patch("app.requests.post", side_effect=_mock_backend_post):
        for _ in range(request_count):
            req_res = test_client.post("/api/request", json={})
            assert req_res.status_code == 200
            counts[req_res.get_json()["selected_server"]] += 1

    expected_min = request_count // 3
    expected_max = (request_count + 2) // 3
    for srv_id in ("server-1", "server-2", "server-3"):
        assert expected_min <= counts[srv_id] <= expected_max

    stats = test_client.get("/api/stats").get_json()
    assert stats["total_requests"] == request_count
    assert stats["successful_requests"] == request_count
    assert stats["failed_requests"] == 0
    assert stats["active_connections"] == 0
    assert stats["healthy_servers"] == 3
    assert sum(s["total_requests"] for s in stats["servers"]) == request_count
    assert all(s["active_connections"] == 0 for s in stats["servers"])


@pytest.mark.parametrize("request_count", [30, 50, 100, 150, 200, 250, 350])
def test_least_connections_concurrent_distribution_across_three_servers(client, request_count):
    test_client, app = client
    res = test_client.post("/api/algorithm", json={"algorithm": "least_connections"})
    assert res.status_code == 200

    def _uniform_post(url, json=None, timeout=15.0):
        time.sleep(0.001)
        return _mock_backend_post(url, json=json, timeout=timeout)

    def _send_one():
        with app.test_client() as tc:
            return tc.post("/api/request", json={})

    with patch("app.requests.post", side_effect=_uniform_post):
        with ThreadPoolExecutor(max_workers=12) as pool:
            responses = list(pool.map(lambda _: _send_one(), range(request_count)))

    assert len(responses) == request_count
    assert all(r.status_code == 200 for r in responses)

    counts = Counter(r.get_json()["selected_server"] for r in responses)
    assert sum(counts.values()) == request_count
    # Under equal latencies and round-robin tie-breaking, all 3 servers stay balanced
    for srv_id in ("server-1", "server-2", "server-3"):
        assert counts[srv_id] >= int(request_count * 0.25)
        assert counts[srv_id] <= int(request_count * 0.42) + 1

    stats = test_client.get("/api/stats").get_json()
    assert stats["total_requests"] == request_count
    assert stats["successful_requests"] == request_count
    assert stats["failed_requests"] == 0
    assert stats["active_connections"] == 0
    assert stats["healthy_servers"] == 3
    assert sum(s["total_requests"] for s in stats["servers"]) == request_count
    assert all(s["active_connections"] == 0 for s in stats["servers"])
