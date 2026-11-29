import { create } from 'zustand';
import { DEFAULT_SERVERS, DUMMY_SERVERS, GATEWAY_METADATA, createNewServer } from '../simulation/serverManager';
import { MOCK_CLIENTS } from '../simulation/trafficGenerator';
import { ALGORITHM_INFO, algorithmManager } from '../simulation/loadBalancingAlgorithms';
import { calculateServerLatency } from '../utils/calculations';
import { getGatewayUrl } from '../lib/gatewayConfig';

let lastAlgorithmSyncAt = 0;
let pendingAlgorithmSync = null;

export function getLastAlgorithmSyncAt() {
  return lastAlgorithmSyncAt;
}

export async function awaitPendingAlgorithmSync() {
  if (pendingAlgorithmSync) {
    try {
      await pendingAlgorithmSync;
    } catch {
      // ignore network error; caller will still proceed
    }
  }
}

function syncRemoteAlgorithm(algorithm) {
  const baseUrl = getGatewayUrl();
  if (!baseUrl) return null;
  const backendAlgo = algorithm.toLowerCase();
  if (!['round_robin', 'least_connections'].includes(backendAlgo)) {
    return null;
  }
  lastAlgorithmSyncAt = Date.now();
  const req = fetch(`${baseUrl}/api/algorithm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ algorithm: backendAlgo })
  })
    .catch(() => {})
    .finally(() => {
      if (pendingAlgorithmSync === req) {
        pendingAlgorithmSync = null;
      }
    });
  pendingAlgorithmSync = req;
  return req;
}

const initDefaultDarkMode = () => {
  if (typeof document === 'undefined') return true;
  const root = document.documentElement;
  if (!root.hasAttribute('data-theme') && !root.classList.contains('dark')) {
    root.classList.add('dark');
    root.setAttribute('data-theme', 'dark');
  }
  return root.classList.contains('dark');
};

export const useSimulationStore = create((set, get) => ({
  // Core simulation state
  isRunning: true,
  lbOnline: true,
  lbPaused: false,
  lbBypassed: false,
  recoveryVersion: 0,
  clusterMode: import.meta.env.VITE_CLUSTER_MODE || 'live', // 'live' | 'dummy'
  targetRps: 6, // Requests per second
  algorithm: 'ROUND_ROBIN',
  visualizerMode: '3D', // '2D' | '3D'
  selectedNode: { type: 'lb', id: 'load-balancer' }, // Default selection
  isDarkMode: initDefaultDarkMode(),

  // Hard Mode ("Cisco Packet Tracer" interactive lab, strictly Dummy Sim only)
  hardMode: false,
  hardModeWifi: false,
  hardModeSsid: 'Bifrost-Net',
  hardModePlugged: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
  hardModeConnected: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
  hardModeTerminalOpen: false,
  hardModeTerminalTarget: 'client', // 'client' | 'lb' | 'dummy-1' | 'dummy-2' | 'dummy-3'

  // Infrastructure
  servers: DEFAULT_SERVERS,
  clients: MOCK_CLIENTS,
  gateway: GATEWAY_METADATA,

  // Active in-flight visual packets (shared by 2D & 3D visualizers)
  activePackets: [],

  // Live Metrics
  metrics: {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    currentRps: 0,
    avgLatency: 22,
    peakRps: 6,
    activeConnectionsTotal: 0
  },

  // Rolling time series metrics for Recharts
  trafficHistory: Array.from({ length: 20 }, (_, i) => ({
    time: `${String(12 + Math.floor(i / 2)).padStart(2, '0')}:${String((i * 3) % 60).padStart(2, '0')}`,
    timestamp: Date.now() - (20 - i) * 3000,
    rps: 4 + Math.floor(Math.sin(i) * 2),
    latency: 22 + Math.floor(Math.cos(i) * 4),
    success: 4,
    failed: 0,
    srv1Cpu: 28,
    srv2Cpu: 34,
    srv3Cpu: 22
  })),

  // Logs & Audits (strictly isolated per clusterMode)
  requestLogs: [],
  requestLogsByMode: {
    live: [],
    dummy: [],
  },
  events: [
    {
      id: 'evt-init',
      timestamp: Date.now() - 60000,
      type: 'info',
      title: 'Cluster Initialized',
      description: '3 backend Azure VMs connected and ready. Load balancer online.'
    }
  ],
  eventsByMode: {
    live: [
      {
        id: 'evt-init-live',
        timestamp: Date.now() - 60000,
        type: 'info',
        title: 'Azure Cluster Ready',
        description: '3 backend Azure VMs connected and ready. Load balancer online.'
      }
    ],
    dummy: [
      {
        id: 'evt-init-dummy',
        timestamp: Date.now() - 60000,
        type: 'info',
        title: 'Dummy Sandbox Ready',
        description: 'Local simulation cluster initialized.'
      }
    ],
  },

  // Actions
  setClusterMode: (mode) => {
    const isLive = mode === 'live';
    const prevMode = get().clusterMode;
    const serverPool = isLive ? DEFAULT_SERVERS : DUMMY_SERVERS;
    algorithmManager.reset();
    set((state) => {
      const nextRequestLogsByMode = {
        ...state.requestLogsByMode,
        [prevMode]: state.requestLogs,
      };
      const nextEventsByMode = {
        ...state.eventsByMode,
        [prevMode]: state.events,
      };
      return {
        clusterMode: mode,
        lbBypassed: false,
        hardMode: false,
        hardModeWifi: false,
        hardModeTerminalOpen: false,
        hardModeTerminalTarget: 'client',
        hardModePlugged: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
        hardModeConnected: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
        activePackets: [],
        requestLogsByMode: nextRequestLogsByMode,
        eventsByMode: nextEventsByMode,
        requestLogs: nextRequestLogsByMode[mode] || [],
        events: nextEventsByMode[mode] || [],
        servers: serverPool.map((s) => ({
          ...s,
          status: 'healthy',
          activeConnections: 0,
          totalRequests: 0,
          successfulRequests: 0,
          failedRequests: 0,
        })),
        metrics: {
          ...state.metrics,
          totalRequests: 0,
          successfulRequests: 0,
          failedRequests: 0,
          currentRps: 0,
          activeConnectionsTotal: 0,
        },
        selectedNode: { type: 'lb', id: 'load-balancer' }
      };
    });
    if (isLive) {
      syncRemoteAlgorithm(get().algorithm);
    }
    get().addEvent({
      type: isLive ? 'success' : 'info',
      title: isLive ? 'Real-Time Azure Mode Activated' : 'Dummy Simulation Mode Activated',
      description: isLive
        ? 'Connected to live 4-VM Azure cluster (VM 1 Load Balancer + 3 Backend Nodes).'
        : 'Operating in local sandbox simulation mode with dummy IPs.'
    });
  },

  enterHardMode: () => {
    if (get().clusterMode !== 'dummy') return false;
    set({
      hardMode: true,
      lbBypassed: false,
      hardModeWifi: false,
      hardModePlugged: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
      hardModeConnected: { lb: false, 'dummy-1': false, 'dummy-2': false, 'dummy-3': false },
      hardModeTerminalOpen: false,
      hardModeTerminalTarget: 'client',
      servers: DUMMY_SERVERS.map((s) => ({
        ...s,
        status: 'disabled',
        cpu: 0,
        activeConnections: 0,
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
      })),
    });
    get().addEvent({
      type: 'warning',
      title: 'IT Lab Hard Mode Engaged',
      description: 'All nodes powered down & unplugged. Patch cables, bring up Wi-Fi, and connect VMs via CLI.'
    });
    return true;
  },

  exitHardMode: () => {
    const isLive = get().clusterMode === 'live';
    const pool = isLive ? DEFAULT_SERVERS : DUMMY_SERVERS;
    set({
      hardMode: false,
      lbBypassed: false,
      hardModeWifi: false,
      hardModeTerminalOpen: false,
      servers: pool.map((s) => ({
        ...s,
        status: 'healthy',
        cpu: s.cpu ?? 25,
        activeConnections: 0,
      })),
    });
    get().addEvent({
      type: 'info',
      title: 'Standard Sandbox Restored',
      description: 'Exited IT Lab Hard Mode. All dummy nodes restored online.'
    });
  },

  setHardModeTerminal: (open, target = null) => {
    set((state) => ({
      hardModeTerminalOpen: Boolean(open),
      hardModeTerminalTarget: target || state.hardModeTerminalTarget,
    }));
  },

  toggleHardModePlug: (nodeId) => {
    const st = get();
    if (!st.hardMode || st.clusterMode !== 'dummy') return false;
    const nextPlugged = !st.hardModePlugged[nodeId];
    set((state) => {
      const updatedPlugged = { ...state.hardModePlugged, [nodeId]: nextPlugged };
      const updatedConnected = {
        ...state.hardModeConnected,
        [nodeId]: nextPlugged ? state.hardModeConnected[nodeId] : false,
      };
      const updatedServers = state.servers.map((s) => {
        if (s.id !== nodeId) return s;
        if (!nextPlugged) {
          return { ...s, status: 'disabled', cpu: 0, activeConnections: 0 };
        }
        return s;
      });
      return {
        hardModePlugged: updatedPlugged,
        hardModeConnected: updatedConnected,
        servers: updatedServers,
      };
    });
    return nextPlugged;
  },

  setHardModeWifi: (connected) => {
    const nextWifi = Boolean(connected);
    set((state) => ({
      hardModeWifi: nextWifi,
      hardModeConnected: {
        ...state.hardModeConnected,
        lb: nextWifi && Boolean(state.hardModePlugged.lb) ? state.hardModeConnected.lb : false,
      },
    }));
    return nextWifi;
  },

  connectHardModeNode: (nodeId, connected = true) => {
    const st = get();
    if (!st.hardMode || st.clusterMode !== 'dummy') return { ok: false, reason: 'inactive' };
    if (connected && !st.hardModePlugged[nodeId]) {
      return { ok: false, reason: 'unplugged' };
    }
    if (connected && !st.hardModeWifi) {
      return { ok: false, reason: 'nowifi' };
    }
    set((state) => ({
      hardModeConnected: { ...state.hardModeConnected, [nodeId]: Boolean(connected) },
      servers: state.servers.map((s, idx) =>
        s.id === nodeId
          ? {
              ...s,
              status: connected ? 'healthy' : 'disabled',
              cpu: connected ? 22 + idx * 4 : 0,
              activeConnections: connected ? 0 : 0,
            }
          : s
      ),
    }));
    return { ok: true };
  },

  toggleClusterMode: () => {
    const next = get().clusterMode === 'live' ? 'dummy' : 'live';
    get().setClusterMode(next);
  },

  setRemoteLbPaused: async (paused) => {
    const nextPaused = Boolean(paused);
    const prevPaused = get().lbPaused;
    set({ lbPaused: nextPaused });
    const baseUrl = getGatewayUrl();
    if (!baseUrl) return false;
    try {
      const res = await fetch(`${baseUrl}/api/lb/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: nextPaused })
      });
      if (!res.ok) {
        set({ lbPaused: prevPaused });
        return false;
      }
      const data = await res.json().catch(() => null);
      if (data && typeof data.paused === 'boolean') {
        set({ lbPaused: data.paused });
      }
      return true;
    } catch {
      set({ lbPaused: prevPaused });
      return false;
    }
  },
  setIsRunning: (isRunning) => {
    set({ isRunning });
    if (get().clusterMode === 'live') {
      get().setRemoteLbPaused(!isRunning);
    }
  },

  setDarkMode: (isDarkMode) => {
    set({ isDarkMode });
    if (typeof document !== 'undefined') {
      if (isDarkMode) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  },

  toggleDarkMode: () => {
    const next = !get().isDarkMode;
    get().setDarkMode(next);
  },

  toggleSimulation: () => {
    const next = !get().isRunning;
    set({ isRunning: next });
    if (get().clusterMode === 'live') {
      get().setRemoteLbPaused(!next);
    }
    get().addEvent({
      type: next ? 'success' : 'warning',
      title: next ? 'Traffic Resumed' : 'Traffic Paused',
      description: `Traffic generation is now ${next ? 'active' : 'halted'}.`
    });
  },

  setTargetRps: (targetRps) => {
    const bounded = Math.max(1, Math.min(5000, Number(targetRps)));
    set({ targetRps: bounded });
    get().addEvent({
      type: 'info',
      title: 'Traffic Rate Adjusted',
      description: `Target throughput set to ${bounded} requests/sec.`
    });
  },

  triggerTrafficSpike: () => {
    const oldRps = get().targetRps;
    const spikeRps = Math.min(35, oldRps + 18);
    set({ targetRps: spikeRps });
    get().addEvent({
      type: 'warning',
      title: 'Traffic Surge Injected',
      description: `Sudden spike to ${spikeRps} RPS! Backend servers adjusting.`
    });

    setTimeout(() => {
      set({ targetRps: oldRps });
      get().addEvent({
        type: 'info',
        title: 'Traffic Spike Subsided',
        description: `Returned to baseline ${oldRps} requests/sec.`
      });
    }, 7000);
  },

  setAlgorithm: (algorithm) => {
    if (ALGORITHM_INFO[algorithm]) {
      algorithmManager.reset();
      set({ algorithm });
      if (get().clusterMode === 'live') {
        syncRemoteAlgorithm(algorithm);
      }
      get().addEvent({
        type: 'info',
        title: `Algorithm Switched: ${ALGORITHM_INFO[algorithm].name}`,
        description: ALGORITHM_INFO[algorithm].tagline
      });
    }
  },

  setVisualizerMode: (visualizerMode) => set({ visualizerMode }),

  setSelectedNode: (node) => set({ selectedNode: node }),

  addServer: (customProps = {}) => {
    const servers = get().servers;
    const newServer = createNewServer(servers.length, customProps);
    set({ servers: [...servers, newServer] });
    get().addEvent({
      type: 'success',
      title: `Server Added: ${newServer.name}`,
      description: `Joined cluster at ${newServer.publicIp || newServer.ip}. Weight: ${newServer.weight}.`
    });
  },

  removeServer: (serverId) => {
    const servers = get().servers;
    if (servers.length <= 1) {
      get().addEvent({
        type: 'error',
        title: 'Cannot Remove Server',
        description: 'Cluster requires at least 1 backend server.'
      });
      return;
    }
    const target = servers.find((s) => s.id === serverId);
    set({
      servers: servers.filter((s) => s.id !== serverId),
      selectedNode: get().selectedNode?.id === serverId ? null : get().selectedNode
    });
    get().addEvent({
      type: 'warning',
      title: `Server Removed: ${target ? target.name : serverId}`,
      description: 'Node gracefully drained and detached from load balancer pool.'
    });
  },

  toggleServer: (serverId) => get().toggleServerStatus(serverId),

  crashRandomServer: () => {
    const healthyServers = get().servers.filter((s) => s.status === 'healthy' || s.healthy);
    if (healthyServers.length === 0) {
      get().addEvent({
        type: 'warning',
        title: 'All Servers Down',
        description: 'No active backend server remaining to crash.'
      });
      return;
    }
    const victim = healthyServers[Math.floor(Math.random() * healthyServers.length)];
    get().failServer(victim.id);
  },

  recoverAllServers: () => {
    const baseUrl = getGatewayUrl();
    if (baseUrl && get().clusterMode === 'live') {
      fetch(`${baseUrl}/api/servers/recover`, { method: 'POST' }).catch(() => {});
    }
    const servers = get().servers.map((s) => ({
      ...s,
      status: 'healthy',
      cpu: 24,
      memory: 40,
      activeConnections: 0,
      crashReason: null
    }));
    set((state) => ({ servers, lbBypassed: false, recoveryVersion: state.recoveryVersion + 1 }));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bifrost-cluster-recover', { detail: { serverId: null } }));
    }
    get().addEvent({
      type: 'success',
      title: 'Cluster Fleet Restored',
      description: 'All backend Azure VMs returned to service. Traffic rebalanced.'
    });
  },

  toggleServerStatus: (serverId) => {
    const baseUrl = getGatewayUrl();
    if (baseUrl && get().clusterMode === 'live') {
      fetch(`${baseUrl}/api/servers/${serverId}/toggle`, { method: 'POST' }).catch(() => {});
    }
    const servers = get().servers.map((s) => {
      if (s.id === serverId) {
        const nextStatus = s.status === 'healthy' ? 'disabled' : 'healthy';
        return {
          ...s,
          status: nextStatus,
          activeConnections: nextStatus === 'disabled' ? 0 : 0,
          cpu: nextStatus === 'disabled' ? 0 : 25
        };
      }
      return s;
    });
    set({ servers });
    const target = servers.find((s) => s.id === serverId);
    if (target?.status === 'healthy' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bifrost-cluster-recover', { detail: { serverId } }));
    }
    get().addEvent({
      type: target?.status === 'healthy' ? 'success' : 'warning',
      title: `${target?.name || serverId} ${target?.status === 'healthy' ? 'Enabled' : 'Disabled'}`,
      description: target?.status === 'healthy'
        ? 'Restored into rotation. Health checks passing.'
        : 'Traffic draining. No new requests will route to this node.'
    });
  },

  failServer: (serverId, reason = 'Host unreachable (503 Service Unavailable). Failing over active traffic.') => {
    const crashTime = Date.now();
    const servers = get().servers.map((s) => {
      if (s.id === serverId) {
        return {
          ...s,
          status: 'failed',
          activeConnections: 0,
          cpu: 0,
          memory: Math.round(s.memory * 0.3),
          crashReason: reason,
          failedRequests: (s.failedRequests || 0) + 1,
        };
      }
      return s;
    });
    const target = servers.find((s) => s.id === serverId);
    const crashLog = {
      id: `crash-${serverId}-${crashTime}`,
      timestamp: crashTime,
      client: { id: 'health-monitor', name: 'Cluster Monitor', ip: '172.16.0.4' },
      server: target || { id: serverId, name: serverId, color: '#ef4444' },
      serverName: `${target?.name || serverId} (${target?.publicIp || target?.ip || serverId})`,
      endpoint: '/health (NODE CRASHED)',
      method: 'ALERT',
      latency: 0,
      status: 503,
      statusText: 'CRASHED',
      error: reason,
    };
    set((state) => ({
      servers,
      requestLogs: [crashLog, ...state.requestLogs].slice(0, 200),
    }));
    get().addEvent({
      type: 'error',
      title: `Server Outage: ${target?.name || serverId}`,
      description: reason,
    });
  },

  recoverServer: (serverId) => {
    const servers = get().servers.map((s) => {
      if (s.id === serverId) {
        return {
          ...s,
          status: 'healthy',
          cpu: 24,
          memory: 40,
          activeConnections: 0,
          crashReason: null,
        };
      }
      return s;
    });
    set((state) => ({ servers, lbBypassed: false, recoveryVersion: state.recoveryVersion + 1 }));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bifrost-cluster-recover', { detail: { serverId } }));
    }
    const target = servers.find((s) => s.id === serverId);
    get().addEvent({
      type: 'success',
      title: `Server Recovered: ${target?.name || serverId}`,
      description: 'System restarted and passed consecutive health checks.'
    });
  },

  setLbBypassed: (lbBypassed) => set({ lbBypassed: Boolean(lbBypassed) }),

  updateServerWeight: (serverId, weight) => {
    const servers = get().servers.map((s) => {
      if (s.id === serverId) {
        return { ...s, weight: Math.max(1, Math.min(10, weight)) };
      }
      return s;
    });
    set({ servers });
  },

  resetSimulation: () => {
    algorithmManager.reset();
    const isLive = get().clusterMode === 'live';
    const serverPool = isLive ? DEFAULT_SERVERS : DUMMY_SERVERS;
    set({
      isRunning: true,
      lbOnline: true,
      lbPaused: false,
      lbBypassed: false,
      targetRps: 6,
      algorithm: 'ROUND_ROBIN',
      servers: serverPool.map((s) => ({
        ...s,
        status: 'healthy',
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        activeConnections: 10,
        cpu: 25,
        memory: 40
      })),
      activePackets: [],
      metrics: {
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        currentRps: 0,
        avgLatency: 22,
        peakRps: 6,
        activeConnectionsTotal: 30
      },
      requestLogs: [],
      events: [
        {
          id: `evt-${Date.now()}`,
          timestamp: Date.now(),
          type: 'info',
          title: 'Simulation Reset',
          description: 'Metrics, packet queues, and server counters flushed to zero.'
        }
      ]
    });
  },

  addEvent: (event) => {
    const newEvent = {
      id: `evt-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      timestamp: Date.now(),
      ...event
    };
    set((state) => {
      const nextEvents = [newEvent, ...state.events.slice(0, 49)];
      return {
        events: nextEvents,
        eventsByMode: {
          ...state.eventsByMode,
          [state.clusterMode]: nextEvents,
        },
      };
    });
  },

  clearLogs: () =>
    set((state) => ({
      requestLogs: [],
      requestLogsByMode: {
        ...state.requestLogsByMode,
        [state.clusterMode]: [],
      },
    })),

  addPacket: (packet) => {
    set((state) => ({
      activePackets: [...state.activePackets.slice(-20), packet]
    }));
  },

  removePacket: (packetId) => {
    set((state) => ({
      activePackets: state.activePackets.filter((p) => p.id !== packetId)
    }));
  },

  updatePacketProgress: (packetId, progress, phase) => {
    set((state) => ({
      activePackets: state.activePackets.map((p) => {
        if (p.id === packetId) {
          return { ...p, progress, phase };
        }
        return p;
      })
    }));
  }
}));
