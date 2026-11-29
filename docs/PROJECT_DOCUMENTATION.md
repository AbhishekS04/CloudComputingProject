# BIFROST (LoadFlow) — Complete Project Documentation

**BIFROST** is an interactive, real-time **Layer-7 Load Balancing Visualizer, Traffic Dispatcher, and Azure Multi-VM Telemetry Platform**. It combines a React/Three.js frontend with a live 5-VM Microsoft Azure cloud infrastructure (1 Load Balancer VM, 3 Backend Worker VMs, and 1 Coolify Deployment VM) accessible via **`http://bifrostt.duckdns.org`**.

---

## 1. High-Level System Architecture

```text
                    [ User Browser / Mobile / CLI ]
                                   │
          ┌────────────────────────┴────────────────────────┐
          │ Static Frontend (HTML/JS/CSS)                   │ API & SSE Traffic
          ▼                                                 ▼
┌────────────────────────────────────┐    ┌────────────────────────────────────────┐
│ Azure Deploy VM (40.81.232.231)    │    │ Azure LB-VM (20.244.34.101:5000)       │
│ - Coolify v4.7.9 (:8000)           │    │ - Flask L7 Load Balancer               │
│ - Traefik Reverse Proxy (:80)      │    │ - Priv IP: 172.16.0.4 (Central India)  │
│ - Nginx Alpine Container           │    │ - Algos: Round Robin, Least Conn,      │
│ - Domain: http://bifrostt.duckdns.org   │          IP Hash                       │
└────────────────────────────────────┘    │ - SSE Stream (/api/stream)             │
                                          │ - Health Checker (2.5s) / Rust Probe   │
                                          └──────┬────────────┬────────────┬───────┘
                                                 │            │            │
                                    HTTP POST    │  HTTP POST │  HTTP POST │
                                   /api/process  │/api/process│/api/process│
                                                 ▼            ▼            ▼
                                       ┌──────────────┐┌──────────────┐┌──────────────┐
                                       │ Backend VM 1 ││ Backend VM 2 ││ Backend VM 3 │
                                       │  (Server A)  ││  (Server B)  ││  (Server C)  │
                                       │52.172.229.225││20.193.245.71 ││52.172.255.132│
                                       │Priv:10.0.1.10││Priv:10.0.1.11││Priv:10.0.1.12│
                                       │  Port: 5001  ││  Port: 5001  ││  Port: 5001  │
                                       └──────────────┘└──────────────┘└──────────────┘
```

---

## 2. Azure Infrastructure & VM Inventory

All backend compute and gateway services run persistently on Microsoft Azure Linux VMs using `systemd` (`Restart=always`, `RestartSec=3`, `WantedBy=multi-user.target`), meaning they survive SSH disconnects and VM reboots.

### 2.1 Virtual Machine Specifications & Roles

| VM Role | Identifier | Public IP & Port | Private IP | SSH User | Persistent Service / Container |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Deploy VM** | `deploy` | `40.81.232.231` (Ports `80`, `443`, `8000`, `22`) | — | `azureuser` | Coolify v4.7.9 (`:8000`) + Traefik (`:80`) + Frontend `nginx:alpine` container (7.7 GiB RAM, 61 GiB disk) |
| **Load Balancer VM** | `lb-vm` | `20.244.34.101:5000` | `172.16.0.4` (`vnet-centralindia-2`) | `loadbalance` | `loadflow-lb.service` (Python Flask L7 Gateway) |
| **Backend VM 1** | `server-1` (Server A) | `52.172.229.225:5001` | `10.0.1.10` | `backendadmin` | `loadflow-backend.service` (Python Flask Worker) |
| **Backend VM 2** | `server-2` (Server B) | `20.193.245.71:5001` | `10.0.1.11` | `backendadmin1` | `loadflow-backend.service` (Python Flask Worker) |
| **Backend VM 3** | `server-3` (Server C) | `52.172.255.132:5001` | `10.0.1.12` | `backendadmin2` | `loadflow-backend.service` (Python Flask Worker) |

### 2.2 Azure Network Security Group (NSG) Rules
- **`deploy` VM (`deploy-nsg`):** Inbound TCP allowed on ports `22` (SSH), `80` (HTTP), `443` (HTTPS), `8000` (Coolify Dashboard).
- **`lb-vm`:** Inbound TCP allowed on port `5000` (HTTP API + SSE `/api/stream`) and `22` (SSH).
- **Backend VMs 1–3:** Inbound TCP allowed on port `5001` (Flask Worker API + `/health`) and `22` (SSH).

---

## 3. Frontend Architecture, Tabs & UI Controls

The frontend is built with **React 18**, **Vite 8**, **Tailwind CSS**, **Zustand** (state management), **Three.js / React Three Fiber** (3D isometric topology), **Framer Motion / Motion**, **Recharts**, and **Barba.js** page transitions.

### 3.1 Top Navigation Bar (`SystemDesignNavbar.jsx`)
The persistent floating header provides navigation across the 3 main application tabs plus global utility toggles:

| Tab / Control | Route | Purpose |
| :--- | :--- | :--- |
| **BIFROST Logo** | `/` | Returns to the primary Studio visualizer. |
| **Studio** | `/` | Interactive 3D/2D Load Balancer Visualizer, Browser Traffic Dispatcher, and Live Console. |
| **Monitoring** | `/monitoring` | Full-stack observability dashboard with KPI cards, charts, heatmaps, and VM Fleet table. |
| **About** | `/about` | Architecture reference, algorithm breakdown, cluster inventory, API specs, and tech stack. |
| **Sound Toggle** | *(Top-right icon)* | Mutes or unmutes synthesized UI click & packet-arrival audio feedback (`initSoundSystem()`). |
| **Theme Toggle** | *(Top-right icon)* | Switches between Light Mode (`#FAF7F0`) and Dark Mode (`#121212`) using `BlurFadeThemeTransition`. |
| **Mobile Menu** | *(Small screens)* | Collapses the 3 tabs + Sound/Theme toggles into a floating hamburger menu (`FloatingMenu`). |

*(Legacy routes `/visualizer`, `/servers`, `/analytics`, `/algorithms`, `/logs`, and `/settings` also exist under `MainLayout.jsx`.)*

---

### 3.2 Tab 1: Studio (`/`) — Visualizer & Traffic Controls

The Studio tab (`MainPlatformPage.jsx` → `Visualizer.jsx`) features an interactive **3D / 2D Network Topology Canvas** showing Client nodes, the Azure LB-VM Gateway, and the 3 Backend VMs with real-time animated packet beams.

#### A. Status Banners (Conditional)
- **Remote LB-VM Unreachable Banner:** Appears in `Azure Live` mode if `lbOnline` is false.
  - **`Change VM IP`**: Opens the Gateway Editor drawer to enter a custom LB-VM URL.
  - **`Dummy Sim`**: Switches immediately to local in-browser simulation mode.
- **Remote Azure LB-VM Paused Banner:** Appears when the LB-VM is reachable (`/health` returns `200 OK`) but paused (returning `503`).
  - **`Resume LB-VM`**: Sends `POST /api/lb/toggle` to resume traffic routing.

#### B. Bottom Docked Dispatcher & Telemetry Bar (`Visualizer.jsx`)

**Left Group (View, Mode, Algorithm):**
- **`3D` / `2D` Switcher:** Toggles between `Visualizer3D` (Three.js/React Three Fiber isometric scene) and `Visualizer2D` (HTML5/SVG 2D topology view).
- **`Azure Live` / `Dummy Sim` Toggle:**
  - **`Azure Live`**: Sends real HTTP requests from the browser to `http://20.244.34.101:5000`, receives live Server-Sent Events (`/api/stream`), and disables synthetic fake traffic.
  - **`Dummy Sim`**: Runs an in-memory JavaScript simulation (`simulationEngine`) with adjustable synthetic traffic.
- **Routing Algorithm Dropdown:** Switches between `Round Robin` (`ROUND_ROBIN`), `Least Conn` (`LEAST_CONNECTIONS`), and `IP Hash` (`IP_HASH`). In `Azure Live` mode, this syncs directly with the LB-VM via `POST /api/algorithm`.

**Center Group (Traffic Dispatching):**
- **`reqs` Number Input:** Sets the number of requests to send (`1` to `2000`, default `30`).
- **`Stream` / `Pause` / `Stop` Button:**
  - In `Azure Live` mode: Streams `reqs` HTTP requests at the configured `Rate/s` (`runContinuousStream`). Turns into a red **`Stop`** button while streaming.
  - In `Dummy Sim` mode: Acts as **`Pause` / `Resume`** for the local simulation loop.
- **`Burst` / `Stop` Button:**
  - In `Azure Live` mode: Fires `reqs` concurrent requests simultaneously using a browser worker pool (`runStressTest`, concurrency up to 60 workers).
  - In `Dummy Sim` mode: Injects a burst of simulated packets (up to 200).
- **`1 Req` Button:** Dispatches a single live HTTP request (`sendOne`) to the LB-VM (or 1 simulated packet in Dummy mode) and logs the selected backend server and latency.

**Right Group (Scenarios, Recovery, Config, Console):**
- **`Scenarios` Popover Menu** *(Azure Live mode)*:
  - **No-LB Target Picker (`Any`, `A`, `B`, `C`):** Selects which backend VM to target directly during a `No-LB Attack`.
  - **`Overload Crash`:** Floods the LB-VM with high concurrency (`>= 35` workers) and compute delay (`>= 1.5s`) to trigger the LB's **Circuit Breaker** (`OVERLOAD_MAX_CONNS = 12`), crashing an overloaded node and demonstrating automatic failover.
  - **`No-LB Attack`:** Bypasses the Load Balancer and sends requests directly to a single backend VM (`52.172.229.225:5001`, etc.) to demonstrate single-node saturation.
  - **`With-LB Protect`:** Sends the same heavy workload *through* the Load Balancer so it spreads safely across all healthy VMs.
  - **`Stress Test`:** Runs a high-concurrency wave (`parsedCount` requests across `parsedConcurrency` workers).
  - **`4-Act Live Demo`:** Automated showcase (`runShowcaseDemo`) demonstrating Health Probe → Round Robin distribution → Node Crash/Failover → Recovery.
  - **`Probe VMs`:** Directly queries `GET /health` and `GET /api/info` on all 3 backend VMs (`probeDirectVms`) to show real VM uptime and `requests_handled` counters.
  - **`LB Stats`:** Fetches and prints live cluster metrics from `GET /api/stats` (`fetchStatsApi`).
- **`Restore` Button:** Calls `POST /api/servers/recover` on the LB-VM to restore all crashed/disabled backend VMs back to `healthy` state. Highlights green when any VM is unhealthy.
- **Settings Gear (`⚙`) Button:** Opens the **Collapsible Parameters & Gateway Drawer**:
  - **`Rate/s`:** Sets stream rate (`1–50 req/s` in Live mode; `1–5000` in Dummy mode).
  - **`Workers`:** Sets concurrent worker pool size (`1–60`, Live mode).
  - **`Delay(s)`:** Sets simulated backend compute sleep delay (`0–5s`, Live mode).
  - **`LB-VM` Input + `Save` / `Reset`:** Updates the remote Load Balancer URL in `localStorage` (`bifrost-gateway-url`) or resets to `http://20.244.34.101:5000`.
- **`Log` Button:** Toggles the expandable **Traffic Console** (`#111216` terminal drawer) showing live request outcomes, latencies, and server assignments. When collapsed, a 1-line status ticker shows `Expand` and `Clear`.

#### C. Studio Right Panel (`StudioRightPanel.jsx` — Inspector / Control Panel)
When rendered alongside the stage, it also provides:
- **Server Node Cards (`ServerNodeCard`):** Lists Server A, B, and C with public/private IPs, active connections, latency, and a health toggle button (`POST /api/servers/<id>/toggle`) to drain/crash or restore individual VMs.
- **Dummy Sim Controls:** `Ingress Target` segmented presets (`12/s`, `45/s`, `180/s`, `1K/s`, `5K/s`), `Traffic Generators` client stepper (`1–6` clients), and `Surge` / `Pause` / `Inject` buttons.

---

### 3.3 Tab 2: Monitoring (`/monitoring`)

The Monitoring Dashboard (`MonitoringDashboardPage.jsx`) uses lazy-loaded sections and skeleton shimmers (`SkulletProvider`) to display cluster telemetry:

1. **Section A — 4 KPI Stat Cards (`StatGrid`):**
   - `TOTAL INGRESS RATE` (req/s & total requests)
   - `P95 CLUSTER LATENCY` (ms vs `<50ms` SLA target)
   - `ACTIVE TCP SOCKETS` (total active connections across fleet)
   - `90-DAY SLA AVAILABILITY` (`99.98%` availability & MTTR)
2. **Section B — Ingress & Gateway Hero:**
   - `TrafficCard` (`INGRESS TRAFFIC` breakdown by channel & timeframe)
   - `EdgeGatewayTelemetryCard` (Edge Ingress Gateway VIP telemetry)
3. **Section C — Primary Telemetry:**
   - `MultiSeriesLineChart` (`AZURE LOAD BALANCER GATEWAY INGRESS & LATENCY` with timeframe selector)
   - `DonutChart` (Backend Node Distribution across Server A, Server B, Server C, and Azure LB Health Probes)
4. **Section D — Activity & Diurnal Clock:**
   - `ContributionHeatmapCard` (Hourly request density heatmap)
   - `RadialChart` (24-hour diurnal traffic polar clock)
5. **Section E — Latency & Status:**
   - `Ridgeline` (Per-node latency distribution Joy plot)
   - `StatusBars` (60-day uptime/incident strips for Backend Nodes 1–3 and Azure LB-VM)
6. **Section F — Fleet Table & Equalization:**
   - `NodeFleetTable` (`Backend VM Fleet` with `All` / `Active` / `Offline` filter pills, search input for VM/IP, CPU/RAM/latency/connections columns, and per-node toggle actions)
   - `SlopeChart` (Raw ingress imbalance vs equalized load balancer output)
7. **Section G — Diagnostic Audit Trail:**
   - `AuditTrailPanel` (Real-time diagnostic event ticker)

---

### 3.4 Tab 3: About (`/about`)

The About page (`AboutPage.jsx`) provides an editorial technical reference with a sticky right-side Table of Contents (`RailToc`):
- **Overview & Cluster Topology:** ASCII network diagram and `AZURE_NODES` inventory table.
- **Routing Algorithms:** Complexity, affinity, and behavior for Round Robin, Least Connections, and IP Hash.
- **Health Checks & Failover:** Details on the `2.5s` probe interval, `4.0s` timeout, and Circuit Breaker (`12` max connections).
- **Gateway API & Environment Variables:** Endpoint table, `.env` reference, and repository guide links.
- **Tech Stack & Contributors.**

---

## 4. Backend Architecture & Configuration

The backend consists of **3 components** under `backend/`:

### 4.1 Load Balancer Gateway (`backend/load-balancer/`)
Runs on **LB-VM (`20.244.34.101:5000`)** via Flask (`threaded=True`, `flask==3.1.0`, `flask-cors==5.0.1`, `requests==2.32.3`).

#### Configuration (`backend/load-balancer/config.py`)
| Environment Variable | Default Value | Description |
| :--- | :--- | :--- |
| `LB_HOST` | `0.0.0.0` | Network interface binding |
| `LB_PORT` | `5000` | HTTP & SSE listening port |
| `GATEWAY_PUBLIC_IP` | `20.244.34.101:5000` | Public endpoint reported in `/health` and `/api/stats` |
| `GATEWAY_PRIVATE_IP` | `172.16.0.4` | Azure VNet private IP (`vnet-centralindia-2`) |
| `BACKEND_SERVERS` | `server-1=http://52.172.229.225:5001,server-2=http://20.193.245.71:5001,server-3=http://52.172.255.132:5001` | Initial backend worker pool |
| `HEALTH_CHECK_INTERVAL` | `2.5` (seconds) | Background health probe interval |
| `REQUEST_TIMEOUT` | `4.0` (seconds) | Upstream `POST /api/process` timeout |
| `OVERLOAD_MAX_CONNS` | `12` | Circuit breaker threshold: if a selected node has `>= 12` active connections (and another healthy node exists), it is marked crashed for `OVERLOAD_COOLDOWN_SEC` and traffic fails over |
| `OVERLOAD_COOLDOWN_SEC` | `20.0` (seconds) | Cooldown duration after a circuit-breaker or timeout crash |

#### Algorithms (`backend/load-balancer/algorithms/`)
- **`round_robin.py` (`RoundRobinBalancer`):** Thread-safe cyclic rotation across healthy servers.
- **`least_connections.py` (`LeastConnectionsBalancer`):** Picks the healthy server with the lowest `active_connections`.
- **`ip_hash.py` (`IPHashBalancer`):** Deterministically hashes `client_ip` to pin clients to a consistent backend VM.
*(Also present in repo: `random_balancer.py`, `weighted_round_robin.py`.)*

#### Load Balancer API Endpoints (`backend/load-balancer/app.py`)
| Method & Path | Purpose |
| :--- | :--- |
| `GET /health` & `GET /gateway-health` | Returns gateway status (`healthy` or `paused`), algorithm, healthy/total server counts, and IPs. |
| `GET /api/stream` | **Server-Sent Events (SSE)** stream (`text/event-stream`) pushing real-time `request`, `server_update`, `algorithm`, and `lb_toggle` events to the visualizer. |
| `GET / POST /api/request` (aliases: `/api/process`, `/request`, `/api/data`, `/`) | Routes incoming traffic to a healthy backend VM using the active algorithm, applies the Circuit Breaker & automatic failover loop, and returns `200` (or `503`/`502` if all fail). |
| `GET / POST /api/algorithm` | Gets or switches the active balancing algorithm (`round_robin`, `least_connections`, `ip_hash`). |
| `PUT / POST /api/simulation/config` | Updates simulation/balancer algorithm config. |
| `GET / POST /api/servers` | Lists all backend servers or dynamically registers a new server (`id`, `url`). |
| `DELETE /api/servers/<server_id>` | Removes a backend server from the pool. |
| `POST /api/servers/<server_id>/toggle` | Toggles a server between enabled/healthy and offline/drained (or restores a crashed node). |
| `GET / POST /api/servers/recover` | Restores all backend VMs to `healthy` state. |
| `POST /api/lb/toggle` | Pauses or resumes the Load Balancer (`503` when paused). |
| `GET /api/stats` & `GET /api/metrics` | Returns aggregated request counts, average latency, per-server metrics, and gateway info. |
| `GET /api/logs` | Returns up to `500` recent request log entries (`?limit=100`). |
| `GET /cluster-status` | Returns `{ servers, stats }` snapshot. |

---

### 4.2 Backend Worker Server (`backend/backend-server/`)
Runs identically on **Backend VMs 1, 2, and 3** (`port 5001`, `threaded=True`).

#### Configuration (`backend/backend-server/config.py`)
| Environment Variable | VM 1 Default | VM 2 Value | VM 3 Value |
| :--- | :--- | :--- | :--- |
| `SERVER_ID` | `server-1` | `server-2` | `server-3` |
| `HOST` | `0.0.0.0` | `0.0.0.0` | `0.0.0.0` |
| `PORT` | `5001` | `5001` | `5001` |

#### Worker API Endpoints (`backend/backend-server/app.py`)
- `GET /health`: Returns `200 OK` with `{"status": "healthy", "server_id": ..., "timestamp": ...}`.
- `GET /api/info`: Returns `server_id`, `host`, `port`, `uptime_seconds`, and thread-safe `requests_handled` counter.
- `GET / POST /api/process` (aliases: `/api/request`, `/request`, `/`): Optionally sleeps for `delay` seconds (`0.0` to `10.0`s) to simulate heavy compute, increments `request_count`, and returns `200 OK` with `processing_time_ms` and `request_number`.

---

### 4.3 Rust Health Probe (`backend/health-probe/`)
A standalone zero-dependency Rust binary (`bifrost-probe`, `src/main.rs`) used by `HealthChecker` (`services/health_check.py`) when compiled at `backend/health-probe/target/release/bifrost-probe` (controlled by `BIFROST_USE_RUST_PROBE=1`).
- Probes the LB and all backend `/health` endpoints concurrently using raw `TcpStream` connections (`--once` CLI mode or `--serve` HTTP server on port `5050`).
- Automatically falls back to Python `ThreadPoolExecutor` + `requests.get` if the binary is not built.

---

## 5. Gateway Routing & Why HTTP Deployment Matters (`src/lib/gatewayConfig.js`)

The frontend includes smart origin detection in `gatewayConfig.js`:
- **On `http://` origins** (e.g. `http://bifrostt.duckdns.org` or `http://localhost:5173`):
  - The browser calls `http://20.244.34.101:5000` (and direct VM endpoints `http://52.172.229.225:5001`, etc.) **directly**.
  - **Live SSE (`/api/stream`) is active**, and browser stress tests run at full concurrency (up to `60` workers) with zero serverless proxy timeouts.
- **On `https://` origins** (e.g. Vercel):
  - Browsers block plain `http://` calls from `https://` pages (Mixed Content policy).
  - `gatewayConfig.js` rewrites requests to same-origin `/lb-api` and `/vm-api/<id>` (`api/proxy.js`), which disables infinite SSE streams (`engine.js`) and introduces serverless timeouts.
  - **Hosting on Coolify over `http://`** eliminates these proxy bottlenecks completely.

---

## 6. Deployment: Coolify, Docker & DuckDNS

### 6.1 Coolify & Docker Container Architecture
- **Platform:** Coolify v4.7.9 installed on the Azure `deploy` VM (`40.81.232.231`).
- **Build Pipeline:**
  - Source: Public GitHub repository `https://github.com/AbhishekS04/CloudComputingProject` (branch `main`).
  - Build Strategy: **Railpack** (`Static` site type, `nginx:alpine` web server).
  - Install Command: `npm ci`
  - Build Command: `npm run build`
  - Publish Directory: `/dist`
  - `.dockerignore`: Excludes `.claude`, `.agents`, `.gemini`, `node_modules`, `.git`, `*.log`, `.env` to prevent BuildKit copy conflicts during image creation.
- **Container Isolation:**
  - Coolify itself runs in its own Docker containers (`coolify`, `coolify-db`, `coolify-redis`, `coolify-realtime`, `coolify-proxy` Traefik on port `80`).
  - The BIFROST frontend runs in its own separate `nginx:alpine` container.
  - Both run 24/7 inside Docker Engine (`/var/lib/docker/` and `/data/coolify/`) on the Azure `deploy` VM—independent of the user's laptop.

### 6.2 Why DuckDNS Was Used (`http://bifrostt.duckdns.org`)
- **Hiding the Raw IP:** Instead of sharing a raw IP (`http://40.81.232.231`) or an IP-embedded `sslip.io` URL (`http://bifrost.40.81.232.231.sslip.io`), **DuckDNS** provides a free, clean hostname (`bifrostt.duckdns.org` — `bifrost` was already claimed) with an `A` record pointing to `40.81.232.231`.
- **HTTP-Only Routing in Coolify:** Coolify's Domains tab is configured with `http://bifrostt.duckdns.org` and `http://www.bifrostt.duckdns.org` (Port `80`, **Redirect HTTP to HTTPS: Disabled**) so Traefik serves the frontend over plain HTTP without triggering browser Mixed Content blocks against the Azure LB-VM (`http://20.244.34.101:5000`).
