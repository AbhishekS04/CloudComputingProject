import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ProgressiveBlur } from '@/components/ui/progressive-blur';
import { RailToc } from '@/components/ui/rail-toc';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChartBar,
  Check,
  CodeSquare,
  Copy,
  Layers,
  Server,
  TerminalSquare,
  Users,
} from 'reicon-react';

/* ─────────────────────────── Verified Project Data ─────────────────────────── */

const TOC_ITEMS = [
  { id: 'overview', label: 'Overview', depth: 0 },
  { id: 'topology', label: 'Cluster Topology', depth: 0 },
  { id: 'azure-nodes', label: '5-VM Inventory', depth: 1 },
  { id: 'algorithms', label: 'Routing Algorithms', depth: 0 },
  { id: 'failover', label: 'Health Checks & Failover', depth: 0 },
  { id: 'api', label: 'Gateway API', depth: 0 },
  { id: 'setup', label: 'Local Setup & Gateway', depth: 0 },
  { id: 'env-vars', label: 'Environment Variables', depth: 1 },
  { id: 'repo-docs', label: 'Repository Guides', depth: 1 },
  { id: 'stack', label: 'Tech Stack', depth: 0 },
  { id: 'contributors', label: 'Contributors', depth: 0 },
];

const AZURE_NODES = [
  {
    id: 'deploy-vm',
    name: 'Deploy VM (deploy)',
    role: 'Coolify v4.7.9 + Traefik (:80) + Nginx Alpine',
    publicEndpoint: '40.81.232.231',
    privateIp: '—',
    serviceUnit: 'Coolify / Docker (bifrostt.duckdns.org)',
    proxyPath: 'http://bifrostt.duckdns.org',
  },
  {
    id: 'lb-vm',
    name: 'LB-VM Gateway (lb-vm)',
    role: 'Flask L7 Load Balancer & SSE Gateway',
    publicEndpoint: '20.244.34.101:5000',
    privateIp: '172.16.0.4',
    serviceUnit: 'loadflow-lb.service',
    proxyPath: '/lb-api',
  },
  {
    id: 'server-1',
    name: 'Server A (server-1)',
    role: 'Ubuntu Flask Backend Worker',
    publicEndpoint: '52.172.229.225:5001',
    privateIp: '10.0.1.10',
    serviceUnit: 'loadflow-backend.service',
    proxyPath: '/vm-api/server-1',
  },
  {
    id: 'server-2',
    name: 'Server B (server-2)',
    role: 'Ubuntu Flask Backend Worker',
    publicEndpoint: '20.193.245.71:5001',
    privateIp: '10.0.1.11',
    serviceUnit: 'loadflow-backend.service',
    proxyPath: '/vm-api/server-2',
  },
  {
    id: 'server-3',
    name: 'Server C (server-3)',
    role: 'Ubuntu Flask Backend Worker',
    publicEndpoint: '52.172.255.132:5001',
    privateIp: '10.0.1.12',
    serviceUnit: 'loadflow-backend.service',
    proxyPath: '/vm-api/server-3',
  },
];

const TOPOLOGY_ASCII = `                    [ User Browser / Mobile / CLI ]
                                   │
          ┌────────────────────────┴────────────────────────┐
          │ Static Frontend (HTML/JS/CSS)                   │ API & SSE Traffic
          ▼                                                 ▼
┌────────────────────────────────────┐    ┌────────────────────────────────────────┐
│ Azure Deploy VM (40.81.232.231)    │    │ Azure LB-VM (20.244.34.101:5000)       │
│ - Coolify v4.7.9 (:8000)           │    │ - Flask L7 Load Balancer               │
│ - Traefik Reverse Proxy (:80)      │    │ - Priv IP: 172.16.0.4 (Central India)  │
│ - Nginx Alpine Container           │    │ - Algos: Round Robin, Least Conn       │
│ - Domain: http://bifrostt.duckdns.org   │ - SSE Stream (/api/stream)             │
└────────────────────────────────────┘    │ - Health Checker (2.5s) / Rust Probe   │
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
                                       └──────────────┘└──────────────┘└──────────────┘`;

const ALGORITHMS = [
  {
    key: 'round_robin',
    name: 'Round Robin',
    complexity: 'O(1)',
    affinity: 'None',
    scope: 'Live LB + Studio',
    behavior: 'Cycles sequentially through healthy workers using a thread-safe rotating index.',
  },
  {
    key: 'least_connections',
    name: 'Least Connections',
    complexity: 'O(N)',
    affinity: 'Dynamic',
    scope: 'Live LB + Studio',
    behavior: 'Atomically selects the healthy worker with fewest real-time active_connections (with round-robin tie-breaking) and decrements in a finally block.',
  },
  {
    key: 'weighted_round_robin',
    name: 'Weighted Round Robin',
    complexity: 'O(N)',
    affinity: 'Proportional',
    scope: 'Simulation Studio',
    behavior: 'Distributes requests in proportion to configured per-server capacity weights.',
  },
  {
    key: 'random',
    name: 'Random',
    complexity: 'O(1)',
    affinity: 'None',
    scope: 'Simulation Studio',
    behavior: 'Uniform random selection across healthy servers with zero routing state.',
  },
];

const API_ENDPOINTS = [
  { method: 'GET', path: '/health', desc: 'Gateway status, active algorithm, healthy/total counts, and VNet metadata.' },
  { method: 'GET', path: '/gateway-health', desc: 'Lightweight gateway health and pause state check.' },
  { method: 'POST', path: '/api/request', desc: 'Routes a request to a healthy backend worker (/api/process, /api/data, /request aliases). Accepts { clientIp, delay }.' },
  { method: 'GET', path: '/api/servers', desc: 'Lists all registered backend VMs, health status, active connections, and latency stats (POST registers new nodes).' },
  { method: 'DELETE', path: '/api/servers/<id>', desc: 'Removes a registered backend server from the active pool.' },
  { method: 'POST', path: '/api/servers/<id>/toggle', desc: 'Drains or restores a specific backend worker node from the active pool.' },
  { method: 'POST', path: '/api/servers/recover', desc: 'Recovers all disabled or circuit-broken backend nodes back into rotation.' },
  { method: 'POST', path: '/api/algorithm', desc: 'Gets or switches the active routing algorithm (round_robin, least_connections).' },
  { method: 'POST', path: '/api/lb/toggle', desc: 'Pauses or resumes request routing on the gateway (returns 503 while paused).' },
  { method: 'GET', path: '/api/stats', desc: 'Cluster-wide totals (/api/metrics alias): requests, successes, failures, average latency, and lb_paused.' },
  { method: 'GET', path: '/api/logs?limit=100', desc: 'Recent request dispatch log entries (ring buffer capped at 500 records).' },
  { method: 'GET', path: '/api/stream', desc: 'Server-Sent Events (SSE) stream emitting request, server_update, algorithm, and lb_toggle events.' },
  { method: 'GET', path: '/cluster-status', desc: 'Combined snapshot returning { servers, stats } for gateway inspection.' },
];

const ENV_VARS = [
  { scope: 'Frontend (.env)', name: 'VITE_API_BASE_URL', defaultVal: 'http://20.244.34.101:5000', desc: 'Target Load Balancer gateway URL (direct HTTP on localhost / Coolify, or /lb-api proxy on HTTPS).' },
  { scope: 'Frontend (.env)', name: 'VITE_CLUSTER_MODE', defaultVal: 'live', desc: 'Default cluster mode on load: live (Azure VMs) or dummy (in-browser simulation).' },
  { scope: 'Load Balancer', name: 'LB_HOST / LB_PORT', defaultVal: '0.0.0.0 : 5000', desc: 'Network bind interface and HTTP/SSE listening port for the Flask L7 gateway.' },
  { scope: 'Load Balancer', name: 'GATEWAY_PUBLIC_IP', defaultVal: '20.244.34.101:5000', desc: 'Public endpoint reported by /health, /gateway-health, and /api/stats.' },
  { scope: 'Load Balancer', name: 'GATEWAY_PRIVATE_IP', defaultVal: '172.16.0.4', desc: 'Azure VNet private IP (vnet-centralindia-2) reported in gateway metadata.' },
  { scope: 'Load Balancer', name: 'BACKEND_SERVERS', defaultVal: 'server-1=...,server-2=...,server-3=...', desc: 'Comma-separated worker ID=URL pairs for the backend pool.' },
  { scope: 'Load Balancer', name: 'HEALTH_CHECK_INTERVAL', defaultVal: '2.5', desc: 'Seconds between background GET /health probes across workers.' },
  { scope: 'Load Balancer', name: 'REQUEST_TIMEOUT', defaultVal: '4.0', desc: 'Upstream POST /api/process timeout (seconds) before marking a worker timed out.' },
  { scope: 'Load Balancer', name: 'OVERLOAD_MAX_CONNS', defaultVal: '12', desc: 'Active socket threshold that trips the circuit breaker when another healthy node exists.' },
  { scope: 'Load Balancer', name: 'OVERLOAD_COOLDOWN_SEC', defaultVal: '20.0', desc: 'Cooldown duration (seconds) after a circuit-breaker or request-timeout crash.' },
  { scope: 'Load Balancer', name: 'BIFROST_USE_RUST_PROBE', defaultVal: '1', desc: 'Uses compiled Rust bifrost-probe binary for concurrent health checks when present.' },
  { scope: 'Worker VM', name: 'SERVER_ID / PORT', defaultVal: 'server-1 : 5001', desc: 'Worker identifier and Flask listening port on Backend VMs 1–3.' },
];

const REPO_DOCS = [
  {
    file: 'docs/PROJECT_DOCUMENTATION.md',
    title: 'Complete System & Deployment Reference',
    desc: 'Full 5-VM Azure inventory, Coolify + Traefik + DuckDNS setup, gateway routing, and API specs.',
    href: 'https://github.com/AbhishekS04/CloudComputingProject/blob/main/docs/PROJECT_DOCUMENTATION.md',
  },
  {
    file: 'docs/azure-cluster-guide.md',
    title: 'Azure Multi-VM Cluster & Developer Guide',
    desc: 'VNet IP layout, Live vs Simulation behavior, NSG firewall rules, and failover demo scenarios.',
    href: 'https://github.com/AbhishekS04/CloudComputingProject/blob/main/docs/azure-cluster-guide.md',
  },
  {
    file: 'docs/azure-backend-integration.md',
    title: 'Azure Backend Integration Guide',
    desc: 'Reverse proxy setup, telemetry headers, CORS configuration, and systemd worker service setup.',
    href: 'https://github.com/AbhishekS04/CloudComputingProject/blob/main/docs/azure-backend-integration.md',
  },
  {
    file: 'docs/demo-commands.md',
    title: 'Cluster Commands & Demo Playbook',
    desc: 'Stress testing, overload failover, and manual Azure VM shutdown verification steps.',
    href: 'https://github.com/AbhishekS04/CloudComputingProject/blob/main/docs/demo-commands.md',
  },
];

const TECH_STACK = [
  {
    group: 'Frontend & State',
    items: [
      ['React 18.3 + Vite 8.4', 'SPA build, /lb-api & /vm-api dev proxies, and route code-splitting'],
      ['Tailwind CSS 3.4', 'Design tokens, dark mode transitions, and responsive layout'],
      ['Zustand 5.0', 'Cluster fleet, telemetry metrics, and persistent traffic runner stores'],
      ['React Router 6.28 + Barba.js', 'Client-side routing and smooth page transitions'],
    ],
  },
  {
    group: '3D, Motion & Telemetry UI',
    items: [
      ['Three.js 0.169 + R3F / Drei', 'Isometric 3D topology scene with live packet beams in Studio'],
      ['Custom SVG 2D Topology', 'Interactive 2D routing schematic with Hard Mode CLI terminal'],
      ['Recharts 2.13 + Custom Charts', 'Throughput, latency ridgeline, diurnal clock, and heatmap plots'],
      ['Motion / Framer + Lenis + Reicon', 'Spring UI transitions, smooth scrolling, and duotone iconography'],
    ],
  },
  {
    group: 'Backend, Probe & Cloud Infra',
    items: [
      ['Python Flask 3.1 + flask-cors + requests', 'Threaded L7 gateway (lb-vm) and 3 worker microservices (:5001)'],
      ['Rust bifrost-probe (Edition 2021)', 'Zero-dependency concurrent TcpStream health probe binary'],
      ['Azure Central India (5 VMs) + systemd', 'Persistent loadflow-lb & loadflow-backend services on vnet-centralindia-2'],
      ['Coolify v4.7.9 + Traefik + DuckDNS', 'Dockerized nginx:alpine frontend at http://bifrostt.duckdns.org (+ GitHub Actions CI)'],
    ],
  },
];

const TEAM_MEMBERS = [
  {
    name: 'Abhishek Singh',
    role: 'Frontend Architecture, 3D/2D Studio & Deployment',
    status: 'active',
    githubUrl: 'https://github.com/AbhishekS04',
    avatarUrl: 'https://github.com/AbhishekS04.png?size=128',
  },
  {
    name: 'Sayan Mukherjee',
    role: 'Core Backend Engineering, Flask Gateway & Infrastructure',
    status: 'active',
    githubUrl: 'https://github.com/Sani05M',
    avatarUrl: 'https://github.com/Sani05M.png?size=128',
  },
  {
    name: 'Shyamsundar Barman',
    role: 'Load Balancing Algorithms & Core Routing Logic',
    status: 'active',
    githubUrl: 'https://github.com/shyamsundarbarman05',
    avatarUrl: 'https://github.com/shyamsundarbarman05.png?size=128',
  },
  {
    name: 'Samriddhi Sinha',
    role: 'UI Support & Visual Design Assistance',
    status: 'active',
    githubUrl: 'https://github.com/Samriddhie',
    avatarUrl: 'https://github.com/Samriddhie.png?size=128',
  },
  {
    name: 'Snehasish Mondal',
    role: 'Backend Support & Service Assistance',
    status: 'active',
    githubUrl: 'https://github.com/Snehasish321',
    avatarUrl: 'https://github.com/Snehasish321.png?size=128',
  },
  {
    name: 'Suvasree Sarkar',
    role: 'Documentation & Project Report Preparation',
    status: 'active',
    githubUrl: 'https://github.com/Suvasree76',
    avatarUrl: 'https://github.com/Suvasree76.png?size=128',
  },
  {
    name: 'Shreyali Guha',
    role: 'Project Report & Scenario Testing Support',
    status: 'active',
    githubUrl: 'https://github.com/Shreyali02',
    avatarUrl: 'https://github.com/Shreyali02.png?size=128',
  },
];

/* ─────────────────────────── Reusable UI Helpers ─────────────────────────── */

const METHOD_STYLES = {
  GET: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  POST: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20',
  DELETE: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
};

function TeamAvatar({ member }) {
  const [imgFailed, setImgFailed] = useState(false);
  const isNa = member.status === 'na';
  const initials = member.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  if (member.avatarUrl && !imgFailed) {
    return (
      <img
        src={member.avatarUrl}
        alt={`${member.name} GitHub avatar`}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-black/[0.08] dark:border-white/[0.12] bg-black/[0.04] dark:bg-white/[0.06]"
      />
    );
  }

  return (
    <div
      className={`w-9 h-9 rounded-lg flex items-center justify-center font-mono text-[11px] font-bold shrink-0 ${
        isNa
          ? 'bg-black/[0.04] dark:bg-white/[0.05] text-neutral-400 dark:text-neutral-500'
          : 'bg-blue-500/10 dark:bg-blue-400/15 text-blue-700 dark:text-blue-300 border border-blue-500/20'
      }`}
    >
      {initials}
    </div>
  );
}

function CopyButton({ value, label = 'Copy', darkSurface = false }) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const surfaceClass = darkSurface
    ? 'border-white/[0.12] bg-white/[0.06] hover:bg-white/[0.12] text-neutral-200'
    : 'border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] text-neutral-700 dark:text-neutral-300';

  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={`${label}: ${value}`}
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${surfaceClass}`}
    >
      <span>{copied ? 'Copied' : label}</span>
      {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} className="opacity-65" />}
    </button>
  );
}

function CodeBlock({ title, code }) {
  return (
    <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#16171C] text-neutral-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.08] bg-white/[0.03]">
        <span className="font-mono text-[11px] text-neutral-400">{title}</span>
        <CopyButton value={code} label="Copy" darkSurface />
      </div>
      <pre className="p-4 overflow-x-auto text-[12px] leading-relaxed font-mono text-neutral-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function DocSection({ id, index, title, subtitle, children }) {
  return (
    <section id={id} className="scroll-mt-24 pt-10 first:pt-0 border-t border-black/[0.07] dark:border-white/[0.08] first:border-t-0">
      <div className="mb-5">
        <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500 mb-1">
          {index}
        </div>
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-neutral-950 dark:text-white">
          {title}
        </h2>
        {subtitle && (
          <p className="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

/* ─────────────────────────── Page ─────────────────────────── */

export default function AboutPage() {
  const startCommands = `# 1. Install & run the Frontend Dev Server (port 5173 -> points to Azure LB or local LB)
npm ci
npm run dev

# 2. (Optional) Run the Python Flask L7 Load Balancer locally (port 5000)
pip install -r backend/load-balancer/requirements.txt
python backend/load-balancer/app.py

# 3. (Optional) Run local Backend Worker Nodes (or point BACKEND_SERVERS to 3 local ports)
pip install -r backend/backend-server/requirements.txt
SERVER_ID=server-1 PORT=5001 python backend/backend-server/app.py
SERVER_ID=server-2 PORT=5002 python backend/backend-server/app.py
SERVER_ID=server-3 PORT=5003 python backend/backend-server/app.py

# 4. (Optional) Compile the Rust Health Probe binary (bifrost-probe)
cd backend/health-probe && cargo build --release

# 5. Production Static Frontend Build (used by Coolify Railpack -> nginx:alpine /dist)
npm run build`;

  return (
    <div className="flex flex-col flex-1 min-h-[calc(100vh-4rem)] w-full bg-[#FAF7F0] dark:bg-[#121212] text-neutral-800 dark:text-neutral-100 font-sans transition-colors duration-200">
      <div className="w-full max-w-[1380px] mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-24 sm:pb-28">
        {/* Two-column Layout: Left Sticky RailToc (desktop only) + Documentation Content */}
        <div className="grid grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)] gap-10 xl:gap-14 items-start">
          {/* Left Sticky Table of Contents (hidden on mobile/tablet) */}
          <aside className="hidden lg:block sticky top-24 self-start pl-1">
            <RailToc items={TOC_ITEMS} offset={96} title="On this page" />
          </aside>

          <main className="min-w-0 max-w-4xl space-y-10">
            {/* Document Header */}
            <header className="pb-8 border-b border-black/[0.08] dark:border-white/[0.08]">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400 mb-3">
                <BookOpen size={13} />
                <span>Project Documentation · BIFROST / LoadFlow v1.0</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white">
                Architecture, API &amp; Contributors
              </h1>
              <p className="mt-3 max-w-3xl text-sm sm:text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                Technical reference for BIFROST — a Layer-7 HTTP load balancer written in Python Flask,
                deployed across a 5-VM infrastructure on Microsoft Azure Central India (1 Deploy VM,
                1 Load Balancer VM, and 3 Backend Worker VMs) and served live at{' '}
                <code className="font-mono text-[13px] px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">
                  http://bifrostt.duckdns.org
                </code>
                .
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <Link
                  to="/"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-neutral-950 text-xs font-semibold transition-colors"
                >
                  <Layers size={14} />
                  <span>Open Studio</span>
                  <ArrowRight size={13} />
                </Link>
                <Link
                  to="/monitoring"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-black/[0.1] dark:border-white/[0.12] bg-white/70 dark:bg-white/[0.03] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] text-xs font-medium text-neutral-700 dark:text-neutral-200 transition-colors"
                >
                  <ChartBar size={14} />
                  <span>Monitoring</span>
                </Link>
                <a
                  href="https://github.com/AbhishekS04/CloudComputingProject"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-black/[0.1] dark:border-white/[0.12] bg-white/70 dark:bg-white/[0.03] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] text-xs font-medium text-neutral-700 dark:text-neutral-200 transition-colors"
                >
                  <CodeSquare size={14} />
                  <span>GitHub Repository</span>
                  <ArrowUpRight size={12} />
                </a>
              </div>
            </header>
            <div className="space-y-10">
              {/* 01. Overview */}
              <DocSection
              id="overview"
              index="01 · Overview"
              title="System Overview"
              subtitle="How BIFROST operates across real Azure infrastructure and local browser simulation."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] p-4">
                  <div className="flex items-center gap-2 text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                    <Server size={13} />
                    <span>Azure Live Mode &amp; Gateway Routing</span>
                  </div>
                  <p className="text-xs sm:text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                    On HTTP origins (<code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">http://bifrostt.duckdns.org</code> via Coolify + Traefik, or{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">localhost:5173</code>),{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">gatewayConfig.js</code> connects directly to{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">20.244.34.101:5000</code> with live{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">/api/stream</code> SSE events and up to 60 concurrent workers. On HTTPS origins, requests fall back to same-origin{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">/lb-api/*</code> and{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">/vm-api/*</code> proxies to avoid mixed-content blocks.
                  </p>
                </div>

                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] p-4">
                  <div className="flex items-center gap-2 text-xs font-mono font-semibold text-blue-700 dark:text-blue-400 mb-2">
                    <TerminalSquare size={13} />
                    <span>Simulation Mode (Dummy Sim)</span>
                  </div>
                  <p className="text-xs sm:text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                    Runs an in-memory JavaScript simulation engine in{' '}
                    <code className="font-mono text-[11.5px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">
                      src/simulation/engine.js
                    </code>
                    . Supports Round Robin, Least Connections, Weighted Round Robin, and Random routing,
                    plus Packet Tracer Hard Mode CLI, simulated node crashes, and burst injection without
                    opening external network sockets.
                  </p>
                </div>
              </div>
            </DocSection>

            {/* 02. Cluster Topology */}
            <DocSection
              id="topology"
              index="02 · Infrastructure"
              title="Azure 5-VM Cluster Topology"
              subtitle="Five Linux virtual machines deployed in Microsoft Azure Central India (vnet-centralindia-2) running persistent systemd & Docker services."
            >
              <CodeBlock title="network-topology.txt" code={TOPOLOGY_ASCII} />

              <div id="azure-nodes" className="scroll-mt-24 rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                    <thead>
                      <tr className="border-b border-black/[0.07] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        <th className="py-2.5 px-4 font-medium">Node</th>
                        <th className="py-2.5 px-4 font-medium">Role</th>
                        <th className="py-2.5 px-4 font-medium">Private IP</th>
                        <th className="py-2.5 px-4 font-medium">Service / Route</th>
                        <th className="py-2.5 px-4 font-medium text-right">Public Endpoint</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {AZURE_NODES.map((node) => (
                        <tr key={node.id} className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
                          <td className="py-3 px-4 font-medium text-neutral-900 dark:text-white whitespace-nowrap">
                            {node.name}
                          </td>
                          <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                            {node.role}
                          </td>
                          <td className="py-3 px-4 font-mono text-[12px] text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                            {node.privateIp}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11.5px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                            <div>{node.serviceUnit}</div>
                            <div className="text-[10.5px] text-neutral-400 dark:text-neutral-500">{node.proxyPath}</div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <CopyButton value={node.publicEndpoint} label={node.publicEndpoint} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </DocSection>

            {/* 03. Routing Algorithms */}
            <DocSection
              id="algorithms"
              index="03 · Load Balancing"
              title="Routing Algorithms"
              subtitle="Implemented in backend/load-balancer/algorithms/ (Python) and src/simulation/loadBalancingAlgorithms.js (JS)."
            >
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                    <thead>
                      <tr className="border-b border-black/[0.07] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        <th className="py-2.5 px-4 font-medium">Strategy</th>
                        <th className="py-2.5 px-4 font-medium">Complexity</th>
                        <th className="py-2.5 px-4 font-medium">Affinity</th>
                        <th className="py-2.5 px-4 font-medium">Availability</th>
                        <th className="py-2.5 px-4 font-medium">Behavior</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {ALGORITHMS.map((algo) => (
                        <tr key={algo.key}>
                          <td className="py-3 px-4 align-top whitespace-nowrap">
                            <div className="font-medium text-neutral-900 dark:text-white">{algo.name}</div>
                            <code className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                              {algo.key}
                            </code>
                          </td>
                          <td className="py-3 px-4 align-top font-mono text-[12px] text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                            {algo.complexity}
                          </td>
                          <td className="py-3 px-4 align-top text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                            {algo.affinity}
                          </td>
                          <td className="py-3 px-4 align-top font-mono text-[11.5px] text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                            {algo.scope}
                          </td>
                          <td className="py-3 px-4 align-top text-neutral-600 dark:text-neutral-300 leading-relaxed min-w-[240px]">
                            {algo.behavior}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </DocSection>

            {/* 04. Health Checks & Failover */}
            <DocSection
              id="failover"
              index="04 · Reliability"
              title="Health Checks &amp; Failover"
              subtitle="Automatic worker eviction, circuit breaking, and frontend offline detection thresholds."
            >
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] p-5">
                <ul className="space-y-3 text-xs sm:text-[13.5px] leading-relaxed text-neutral-700 dark:text-neutral-300">
                  <li className="flex gap-3">
                    <span className="font-mono text-neutral-400 select-none">01</span>
                    <span>
                      <strong className="text-neutral-950 dark:text-white font-semibold">Active Worker Probes &amp; Rust Prober:</strong>{' '}
                      <code className="font-mono text-[12px]">HealthChecker</code> runs{' '}
                      <code className="font-mono text-[12px]">bifrost-probe</code> (concurrent Rust{' '}
                      <code className="font-mono text-[12px]">TcpStream</code> checks, falling back to Python{' '}
                      <code className="font-mono text-[12px]">ThreadPoolExecutor</code>) against{' '}
                      <code className="font-mono text-[12px]">GET /health</code> on every enabled VM every{' '}
                      <code className="font-mono text-[12px]">2.5s</code>. Status transitions broadcast a{' '}
                      <code className="font-mono text-[12px]">server_update</code> SSE event.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="font-mono text-neutral-400 select-none">02</span>
                    <span>
                      <strong className="text-neutral-950 dark:text-white font-semibold">Overload Circuit Breaker:</strong>{' '}
                      When a selected worker reaches{' '}
                      <code className="font-mono text-[12px]">12</code> concurrent active connections (
                      <code className="font-mono text-[12px]">OVERLOAD_MAX_CONNS</code>) while other healthy nodes exist,
                      the gateway places it into a <code className="font-mono text-[12px]">20s</code> cooldown and
                      transparently retries the next healthy worker.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="font-mono text-neutral-400 select-none">03</span>
                    <span>
                      <strong className="text-neutral-950 dark:text-white font-semibold">Request Timeout &amp; Retry:</strong>{' '}
                      Upstream <code className="font-mono text-[12px]">POST /api/process</code> calls time out after{' '}
                      <code className="font-mono text-[12px]">4.0s</code>. On timeout or connection error, the gateway
                      marks the node crashed and fails over across remaining candidates before returning{' '}
                      <code className="font-mono text-[12px]">502</code> or <code className="font-mono text-[12px]">503</code>.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="font-mono text-neutral-400 select-none">04</span>
                    <span>
                      <strong className="text-neutral-950 dark:text-white font-semibold">Client Sync Debounce:</strong>{' '}
                      The browser polls <code className="font-mono text-[12px]">/api/servers</code> and{' '}
                      <code className="font-mono text-[12px]">/api/stats</code> every{' '}
                      <code className="font-mono text-[12px]">2.5s</code> with a <code className="font-mono text-[12px]">12s</code>{' '}
                      abort timeout, requiring 3 consecutive failures before flagging the gateway offline.
                    </span>
                  </li>
                </ul>
              </div>
            </DocSection>

            {/* 05. Gateway API */}
            <DocSection
              id="api"
              index="05 · Endpoints"
              title="Gateway REST &amp; SSE API"
              subtitle="Exposed by backend/load-balancer/app.py on port 5000 (and proxied at /lb-api/* on HTTPS)."
            >
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                    <thead>
                      <tr className="border-b border-black/[0.07] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        <th className="py-2.5 px-4 font-medium w-20">Method</th>
                        <th className="py-2.5 px-4 font-medium">Path</th>
                        <th className="py-2.5 px-4 font-medium">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {API_ENDPOINTS.map((ep) => (
                        <tr key={`${ep.method}-${ep.path}`}>
                          <td className="py-2.5 px-4 align-top whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border font-mono text-[10.5px] font-semibold ${
                                METHOD_STYLES[ep.method] || ''
                              }`}
                            >
                              {ep.method}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 align-top font-mono text-[12px] text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                            {ep.path}
                          </td>
                          <td className="py-2.5 px-4 align-top text-neutral-600 dark:text-neutral-300 leading-relaxed min-w-[260px]">
                            {ep.desc}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </DocSection>

            {/* 06. Local Setup, Gateway & Docs */}
            <DocSection
              id="setup"
              index="06 · Setup &amp; Gateway"
              title="Local Setup, Gateway &amp; Documentation"
              subtitle="Local startup commands, gateway routing rules (Coolify HTTP vs HTTPS proxy), environment variables, and repository guides."
            >
              <CodeBlock title="quickstart.sh" code={startCommands} />

              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] p-4 space-y-2 text-xs sm:text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Gateway &amp; Coolify Deployment Notes
                </div>
                <p>
                  <strong className="text-neutral-900 dark:text-white">HTTP Production (Coolify + DuckDNS):</strong>{' '}
                  The frontend is built via Railpack (<code className="font-mono text-[11.5px]">npm ci &amp;&amp; npm run build</code>) into an isolated{' '}
                  <code className="font-mono text-[11.5px]">nginx:alpine</code> container on <code className="font-mono text-[11.5px]">40.81.232.231</code> behind Traefik (<code className="font-mono text-[11.5px]">:80</code>) at{' '}
                  <code className="font-mono text-[11.5px]">http://bifrostt.duckdns.org</code> with HTTPS redirect disabled. This allows direct browser connections to{' '}
                  <code className="font-mono text-[11.5px]">http://20.244.34.101:5000</code> and persistent <code className="font-mono text-[11.5px]">/api/stream</code> SSE updates without Mixed Content blocks.
                </p>
                <p>
                  <strong className="text-neutral-900 dark:text-white">Local Development &amp; Custom Gateway:</strong>{' '}
                  You can override the target gateway in the Studio Settings drawer (saved to{' '}
                  <code className="font-mono text-[11.5px]">localStorage</code> key <code className="font-mono text-[11.5px]">bifrost-gateway-url</code>) or via{' '}
                  <code className="font-mono text-[11.5px]">VITE_API_BASE_URL</code>. Backend VMs run persistently under{' '}
                  <code className="font-mono text-[11.5px]">systemd</code> (<code className="font-mono text-[11.5px]">loadflow-lb.service</code> &amp; <code className="font-mono text-[11.5px]">loadflow-backend.service</code>) with NSG inbound ports{' '}
                  <code className="font-mono text-[11.5px]">5000</code> (LB), <code className="font-mono text-[11.5px]">5001</code> (workers), and <code className="font-mono text-[11.5px]">80/8000</code> (Deploy VM).
                </p>
              </div>

              <div id="env-vars" className="scroll-mt-24 rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-black/[0.07] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Environment Variables
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {ENV_VARS.map((v) => (
                        <tr key={v.name}>
                          <td className="py-2.5 px-4 align-top whitespace-nowrap text-neutral-500 dark:text-neutral-400 font-mono text-[11px]">
                            {v.scope}
                          </td>
                          <td className="py-2.5 px-4 align-top whitespace-nowrap font-mono text-[12px] font-medium text-neutral-900 dark:text-white">
                            {v.name}
                          </td>
                          <td className="py-2.5 px-4 align-top whitespace-nowrap font-mono text-[11.5px] text-neutral-500 dark:text-neutral-400">
                            {v.defaultVal}
                          </td>
                          <td className="py-2.5 px-4 align-top text-neutral-600 dark:text-neutral-300 min-w-[220px]">
                            {v.desc}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div id="repo-docs" className="scroll-mt-24 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {REPO_DOCS.map((doc) => (
                  <a
                    key={doc.file}
                    href={doc.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] hover:border-black/20 dark:hover:border-white/20 p-4 transition-colors flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                          {doc.file}
                        </span>
                        <ArrowUpRight
                          size={13}
                          className="shrink-0 text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors"
                        />
                      </div>
                      <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">
                        {doc.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                        {doc.desc}
                      </p>
                    </div>
                  </a>
                ))}
              </div>
            </DocSection>

            {/* 07. Tech Stack */}
            <DocSection
              id="stack"
              index="07 · Stack"
              title="Technology Stack"
              subtitle="Libraries, runtime services, and CI/CD tooling verified in the repository."
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {TECH_STACK.map((group) => (
                  <div
                    key={group.group}
                    className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] p-4"
                  >
                    <h3 className="font-mono text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-3">
                      {group.group}
                    </h3>
                    <dl className="space-y-3">
                      {group.items.map(([name, desc]) => (
                        <div key={name}>
                          <dt className="text-xs sm:text-[13px] font-semibold text-neutral-900 dark:text-white">
                            {name}
                          </dt>
                          <dd className="text-[11.5px] text-neutral-600 dark:text-neutral-400 leading-snug mt-0.5">
                            {desc}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </DocSection>

            {/* 08. Team Members */}
            <DocSection
              id="contributors"
              index="08 · Team"
              title="Project Team &amp; Contributors"
              subtitle="Team members and responsibilities for CloudComputingProject."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {TEAM_MEMBERS.map((member) => {
                  const isNa = member.status === 'na';
                  const content = (
                    <>
                      <TeamAvatar member={member} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <h3 className="text-xs sm:text-[13px] font-semibold text-neutral-950 dark:text-white truncate">
                            {member.name}
                          </h3>
                          {member.githubUrl && (
                            <ArrowUpRight
                              size={12}
                              className="shrink-0 text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors"
                            />
                          )}
                        </div>
                        {member.role && (
                          <p
                            className={`mt-0.5 text-[11.5px] leading-snug ${
                              isNa
                                ? 'font-mono text-neutral-400 dark:text-neutral-500'
                                : 'text-neutral-600 dark:text-neutral-300'
                            }`}
                          >
                            {member.role}
                          </p>
                        )}
                      </div>
                    </>
                  );

                  if (member.githubUrl) {
                    return (
                      <a
                        key={member.name}
                        href={member.githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`group rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] hover:border-black/20 dark:hover:border-white/20 px-3.5 py-3 flex ${member.role ? 'items-start' : 'items-center'} gap-3 transition-colors`}
                      >
                        {content}
                      </a>
                    );
                  }

                  return (
                    <div
                      key={member.name}
                      className={`rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-white/[0.025] px-3.5 py-3 flex ${member.role ? 'items-start' : 'items-center'} gap-3`}
                    >
                      {content}
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.02] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600 dark:text-neutral-400">
                <div className="inline-flex items-center gap-2">
                  <Users size={14} className="shrink-0" />
                  <span>Full commit graph and contributor breakdown are maintained on GitHub.</span>
                </div>
                <a
                  href="https://github.com/AbhishekS04/CloudComputingProject/graphs/contributors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-neutral-800 dark:text-neutral-200 hover:underline"
                >
                  <span>View contributors graph</span>
                  <ArrowUpRight size={12} />
                </a>
              </div>
            </DocSection>
            </div>
          </main>
        </div>
      </div>

      <ProgressiveBlur className="fixed bottom-0 z-30" height="64px" position="bottom" />
    </div>
  );
}
