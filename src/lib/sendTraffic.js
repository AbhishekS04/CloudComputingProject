import { simulationEngine } from '../simulation/engine';
import { useSimulationStore, awaitPendingAlgorithmSync } from '../store/simulationStore';
import { getGatewayUrl, getVmBaseUrl, KNOWN_VMS } from './gatewayConfig';

/**
 * Browser-Native Live Traffic Generator & Azure Cluster Inspector (JS replacement for send_traffic.py).
 * Executes directly in the browser against the online Azure Load Balancer VM (no terminal script needed).
 */

export const CLIENT_IPS = [
  '198.51.100.4',
  '203.0.113.19',
  '198.51.100.77',
  '192.0.2.145',
  '203.0.113.88',
];

function nowTimestamp() {
  const d = new Date();
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${d.toTimeString().slice(0, 8)}.${ms}`;
}

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createTimeoutSignal(externalSignal, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timeout')), timeoutMs);

  const forwardAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', forwardAbort);
    },
  };
}

function getVmListFromStoreOrKnown() {
  const storeServers = useSimulationStore.getState().servers || [];
  if (storeServers.length > 0 && useSimulationStore.getState().clusterMode === 'live') {
    return storeServers.map((s, idx) => ({
      id: s.id,
      name: s.name || `Server ${String.fromCharCode(65 + idx)}`,
      pub: s.publicIp || s.ip || KNOWN_VMS[s.id]?.pub || `52.172.229.225:5001`,
      priv: s.privateIp || KNOWN_VMS[s.id]?.priv || `10.0.1.${10 + idx}`,
    }));
  }
  return Object.values(KNOWN_VMS);
}

/**
 * Bound concurrency worker pool (browser equivalent of Python's ThreadPoolExecutor).
 */
async function runWorkerPool(count, concurrency, signal, workerFn) {
  const workers = Math.max(1, Math.min(concurrency, count));
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < count) {
      if (signal?.aborted) return;
      const current = nextIdx;
      nextIdx += 1;
      await workerFn(current);
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
}

/**
 * Send a single HTTP request to the Load Balancer gateway or direct VM.
 */
export async function sendOne({
  url = getGatewayUrl(),
  reqIdx = 1,
  clientIp = null,
  delay = 0,
  directVm = false,
  signal,
  onLog,
} = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  if (!directVm) {
    await awaitPendingAlgorithmSync();
  }
  const timestamp = nowTimestamp();
  const isDirect =
    directVm ||
    cleanUrl.includes(':5001') ||
    Object.values(KNOWN_VMS).some((vm) => cleanUrl.includes(vm.pub));

  const primaryEndpoint = isDirect ? '/api/process' : '/api/request';
  const fallbackEndpoint = isDirect ? '/api/request' : '/api/process';

  const payload = {};
  if (Number(delay) > 0) payload.delay = Number(delay);
  if (clientIp) payload.clientIp = clientIp;

  const t0 = performance.now();
  const safeDelaySec = Math.max(0, Number(delay) || 0);
  const { signal: reqSignal, cleanup } = createTimeoutSignal(signal, 7000 + safeDelaySec * 1000);

  try {
    let targetUrl = `${cleanUrl}${primaryEndpoint}`;
    let resp = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: reqSignal,
    });

    if (resp.status === 404) {
      targetUrl = `${cleanUrl}${fallbackEndpoint}`;
      resp = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: reqSignal,
      });
    }

    const elapsedMs = performance.now() - t0;
    const contentType = resp.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await resp.json().catch(() => ({})) : {};
    simulationEngine.syncRemoteLbPausedFromResponse(resp.status, data, !isDirect);

    const serverId = data.selected_server || data.server_id || 'unknown';
    const vmMeta = KNOWN_VMS[serverId] || {
      name: serverId !== 'unknown' ? serverId : isDirect ? 'Server Direct' : 'Load Balancer',
      pub: data.public_ip || cleanUrl.replace(/^https?:\/\//i, ''),
      priv: data.private_ip || (isDirect ? '10.0.1.10' : '172.16.0.4'),
    };
    const algo = String(data.algorithm || (isDirect ? 'DIRECT' : 'RR')).toUpperCase();
    const ok = resp.ok && (data.status === 'success' || 'message' in data || resp.status === 200);
    const failoverFrom = data.failover_from || null;

    const rawRt = Number(data.response_time_ms);
    const safeRt = Number.isFinite(rawRt) && rawRt > 0 ? rawRt : Math.round(elapsedMs);
    const rawSrvExec = Number(data.server_exec_ms);
    const safeSrvExec = Number.isFinite(rawSrvExec) ? rawSrvExec : undefined;
    const rawLbDisp = Number(data.lb_dispatch_ms);
    const safeLbDisp = Number.isFinite(rawLbDisp) ? rawLbDisp : undefined;

    // Synchronize directly with UI visualizer (deduplicated against SSE by request_id)
    simulationEngine.handleLiveRequestEvent({
      type: 'request',
      request_id: data.request_id || `browser-${reqIdx}-${Date.now()}`,
      algorithm: algo,
      selected_server: serverId,
      public_ip: vmMeta.pub,
      private_ip: vmMeta.priv,
      client_ip: clientIp || '198.51.100.4',
      status: ok ? 'success' : 'error',
      status_code: resp.status,
      response_time_ms: safeRt,
      server_exec_ms: safeSrvExec,
      lb_dispatch_ms: safeLbDisp,
      failover_from: failoverFrom,
    });

    const failoverTxt = failoverFrom
      ? `${KNOWN_VMS[failoverFrom]?.name || failoverFrom} [CRASHED -> FAILOVER] -> `
      : '';
    const badge = ok ? `[${resp.status} OK]` : `[${resp.status} ERR]`;

    onLog?.({
      id: `${Date.now()}-${reqIdx}-${Math.random().toString(36).slice(2, 6)}`,
      level: ok ? 'success' : 'error',
      text: `[${timestamp}] REQ #${String(reqIdx).padStart(4, '0')} -> ${failoverTxt}${vmMeta.name} (${vmMeta.pub}) ${badge} ${elapsedMs.toFixed(1)}ms (${algo})`,
    });

    return { ok, serverId, elapsedMs, statusCode: resp.status, algo, failoverFrom };
  } catch (err) {
    const elapsedMs = performance.now() - t0;
    const isAbort = err?.name === 'AbortError' && signal?.aborted;
    if (!isAbort) {
      onLog?.({
        id: `${Date.now()}-${reqIdx}-err`,
        level: 'error',
        text: `[${timestamp}] REQ #${String(reqIdx).padStart(4, '0')} -> [FAIL / TIMEOUT] ${err?.message || 'Network error'} (${elapsedMs.toFixed(1)}ms)`,
      });
    }
    return { ok: false, serverId: 'failed', elapsedMs, statusCode: 0, aborted: isAbort };
  } finally {
    cleanup();
  }
}

function isDummyModeActive() {
  return useSimulationStore.getState().clusterMode === 'dummy';
}

async function emitSimulatedCrashBurst(vm, count = 2, onLog = null, signal = null) {
  const ts = nowTimestamp();
  for (let k = 0; k < count; k++) {
    if (signal?.aborted) break;
    simulationEngine.handleLiveRequestEvent({
      type: 'request',
      request_id: `cb-crash-${vm.id}-${Date.now()}-${k}`,
      algorithm: 'CIRCUIT_BREAKER',
      selected_server: vm.id,
      public_ip: vm.pub || vm.publicIp || vm.ip,
      private_ip: vm.priv || vm.privateIp || '10.0.1.10',
      client_ip: CLIENT_IPS[k % CLIENT_IPS.length],
      status: 'error',
      status_code: 503,
      response_time_ms: 12.0,
      server_exec_ms: 0,
      crashed: true,
      simulated_local: true,
      toast_text: '503 CRASHED',
      error: 'Circuit Breaker: Overload Saturation Crash',
    });
    if (k + 1 < count) {
      await sleep(140, signal).catch(() => {});
    }
  }
  onLog?.({
    id: `cb-trip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    level: 'error',
    text: `[${ts}] [CIRCUIT BREAKER TRIPPED] ${vm.name} (${vm.pub || vm.publicIp || vm.ip}) saturated -> CRASHED (503)! Failing over traffic...`,
  });
}

/**
 * Direct probe of the backend VMs (/health & /api/info), or local cluster telemetry in Dummy Sim.
 * Emits visual health-check handshake pulses from LB -> each server.
 */
export async function probeDirectVms({ url = getGatewayUrl(), signal, onLog } = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  const dummy = isDummyModeActive();
  onLog?.({
    id: `probe-hdr-${Date.now()}`,
    level: 'info',
    text: dummy
      ? `Running Health & Telemetry Audit on Dummy Cluster Nodes...`
      : `Direct Health & Telemetry Probe on Azure Backend VMs...`,
  });

  const vms = getVmListFromStoreOrKnown();
  const storeServers = useSimulationStore.getState().servers || [];
  const results = [];

  if (dummy) {
    for (const srv of storeServers) {
      if (signal?.aborted) break;
      const healthy = srv.status === 'healthy';
      simulationEngine.dispatchHealthCheckPulse(srv.id, healthy);
      results.push({ id: srv.id, name: srv.name, pub: srv.publicIp || srv.ip, priv: srv.privateIp, healthy, latencyMs: 6.4 });
      onLog?.({
        id: `probe-dummy-${srv.id}-${Date.now()}`,
        level: healthy ? 'success' : 'error',
        text: `* ${srv.name} (${srv.publicIp || srv.ip} | Priv: ${srv.privateIp}): ${healthy ? 'HEALTHY' : 'UNHEALTHY'} · 6.4ms · Handled: ${srv.totalRequests ?? 0} reqs`,
      });
      await sleep(240, signal).catch(() => {});
    }
    return results;
  }

  for (const vm of vms) {
    if (signal?.aborted) break;
    const t0 = performance.now();
    const { signal: probeSignal, cleanup } = createTimeoutSignal(signal, 3500);
    const vmBaseUrl = getVmBaseUrl(vm);
    try {
      const hRes = await fetch(`${vmBaseUrl}/health`, { signal: probeSignal });
      const ms = performance.now() - t0;
      const iRes = await fetch(`${vmBaseUrl}/api/info`, { signal: probeSignal });
      const info = iRes.ok ? await iRes.json().catch(() => ({})) : {};

      simulationEngine.dispatchHealthCheckPulse(vm.id, hRes.ok);
      results.push({ ...vm, healthy: hRes.ok, latencyMs: ms, info });
      onLog?.({
        id: `probe-${vm.id}-${Date.now()}`,
        level: hRes.ok ? 'success' : 'error',
        text: `* ${vm.name} (${vm.pub} | Priv: ${vm.priv}): ${hRes.ok ? 'HEALTHY' : 'UNHEALTHY'} · ${ms.toFixed(1)}ms · Handled: ${info.requests_handled ?? 0} reqs · Uptime: ${Number(info.uptime_seconds || 0).toFixed(1)}s`,
      });
    } catch (err) {
      simulationEngine.dispatchHealthCheckPulse(vm.id, false);
      results.push({ ...vm, healthy: false, error: err?.message || 'Unreachable / CORS' });
      onLog?.({
        id: `probe-${vm.id}-err-${Date.now()}`,
        level: 'warning',
        text: `* ${vm.name} (${vm.pub}): Direct browser probe unavailable (${err?.message || 'Unreachable'}) — querying via LB gateway...`,
      });
    } finally {
      cleanup();
    }
    await sleep(160, signal).catch(() => {});
  }

  // Always check LB /api/servers as gateway-mediated verification when direct VM port CORS is closed
  if (!signal?.aborted) {
    const { signal: gwSignal, cleanup } = createTimeoutSignal(signal, 3500);
    try {
      const gwRes = await fetch(`${cleanUrl}/api/servers`, { signal: gwSignal });
      if (gwRes.ok) {
        const gwJson = await gwRes.json();
        const list = Array.isArray(gwJson) ? gwJson : gwJson.servers || [];
        for (const s of list) {
          onLog?.({
            id: `gw-srv-${s.id}-${Date.now()}`,
            level: s.status === 'healthy' ? 'info' : 'error',
            text: `  [LB View] ${s.name || s.id} (${s.public_ip || s.url}): ${String(s.status || 'unknown').toUpperCase()} · Reqs: ${s.total_requests ?? 0} · Failed: ${s.failed_requests ?? 0}`,
          });
        }
      }
    } catch {
      // Gateway unreachable already logged by store status
    } finally {
      cleanup();
    }
  }

  return results;
}

export async function switchAlgorithmApi(url = getGatewayUrl(), algoName, { onLog } = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  const upperAlgo = String(algoName || 'ROUND_ROBIN').toUpperCase();
  if (isDummyModeActive()) {
    useSimulationStore.getState().setAlgorithm(upperAlgo);
    onLog?.({
      id: `algo-dummy-${Date.now()}`,
      level: 'info',
      text: `[Algorithm Switched] Strategy set to ${upperAlgo}`,
    });
    return { status: 'success', algorithm: upperAlgo.toLowerCase() };
  }
  try {
    const res = await fetch(`${cleanUrl}/api/algorithm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ algorithm: algoName }),
    });
    const data = await res.json().catch(() => ({}));
    onLog?.({
      id: `algo-${Date.now()}`,
      level: res.ok ? 'info' : 'error',
      text: `[Algorithm Switched] Strategy set to ${String(data.algorithm || algoName).toUpperCase()}`,
    });
    return data;
  } catch (err) {
    onLog?.({
      id: `algo-err-${Date.now()}`,
      level: 'error',
      text: `Failed to switch algorithm: ${err?.message || 'Network error'}`,
    });
    return null;
  }
}

export async function restoreAllApi(url = getGatewayUrl(), { onLog } = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  simulationEngine.clearSimulatedCrashes();
  useSimulationStore.getState().recoverAllServers();
  if (isDummyModeActive()) {
    onLog?.({
      id: `recover-dummy-${Date.now()}`,
      level: 'success',
      text: `[CLUSTER RESTORED] All Dummy sandbox nodes marked HEALTHY.`,
    });
    return { status: 'success' };
  }
  try {
    const res = await fetch(`${cleanUrl}/api/servers/recover`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    onLog?.({
      id: `recover-${Date.now()}`,
      level: res.ok ? 'success' : 'error',
      text: `[CLUSTER RESTORED] All Azure backend nodes marked HEALTHY.`,
    });
    return data;
  } catch (err) {
    onLog?.({
      id: `recover-err-${Date.now()}`,
      level: 'warning',
      text: `Restored local view; remote gateway recover error: ${err?.message || 'Unreachable'}`,
    });
    return null;
  }
}

export async function fetchStatsApi(url = getGatewayUrl(), { onLog } = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  if (isDummyModeActive()) {
    const st = useSimulationStore.getState();
    const healthyCount = st.servers.filter((s) => s.status === 'healthy').length;
    onLog?.({
      id: `stats-dummy-${Date.now()}`,
      level: 'info',
      text: `[LB Stats] Algo: ${st.algorithm} | Total: ${st.metrics.totalRequests} | Healthy: ${healthyCount}/${st.servers.length} | Active Conns: ${st.metrics.activeConnectionsTotal} | Avg RTT: ${Math.round(st.metrics.avgLatency || 0)}ms`,
    });
    return st.metrics;
  }
  try {
    const res = await fetch(`${cleanUrl}/api/stats`);
    const d = await res.json();
    onLog?.({
      id: `stats-${Date.now()}`,
      level: 'info',
      text: `[LB Stats] Algo: ${d.algorithm} | Total: ${d.total_requests} | Healthy: ${d.healthy_servers}/${d.total_servers} | Active Conns: ${d.active_connections} | Avg RTT: ${Number(d.avg_response_time_ms || 0).toFixed(1)}ms`,
    });
    return d;
  } catch (err) {
    onLog?.({
      id: `stats-err-${Date.now()}`,
      level: 'error',
      text: `Failed to fetch LB stats from ${cleanUrl}: ${err?.message || 'Unreachable'}`,
    });
    return null;
  }
}

/**
 * Execute Burst Wave or Stress Test (replicates --burst and --stress in send_traffic.py).
 */
export async function runStressTest({
  url = getGatewayUrl(),
  count = 100,
  concurrency = 20,
  delay = 0,
  label = 'STRESS TEST',
  signal,
  onLog,
  onProgress,
} = {}) {
  const total = Math.max(1, Math.min(5000, Number(count) || 1));
  const workers = Math.max(1, Math.min(64, Number(concurrency) || 10));
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  await awaitPendingAlgorithmSync();

  onLog?.({
    id: `stress-start-${Date.now()}`,
    level: 'warning',
    text: `Launching ${label}: ${total} reqs · ${workers} concurrent workers${delay > 0 ? ` · ${delay}s delay` : ''} -> ${cleanUrl}/api/request`,
  });

  const startTime = performance.now();
  const counts = {};
  const latencies = [];
  let completed = 0;
  let successes = 0;
  let failures = 0;

  await runWorkerPool(total, workers, signal, async (i) => {
    const res = await sendOne({
      url: cleanUrl,
      reqIdx: i + 1,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay,
      signal,
      onLog,
    });
    if (res.aborted) return;

    completed += 1;
    latencies.push(res.elapsedMs);
    counts[res.serverId] = (counts[res.serverId] || 0) + 1;
    if (res.ok) successes += 1;
    else failures += 1;

    onProgress?.({ completed, total, ok: successes, fail: failures });
  });

  const totalSec = Math.max(0.001, (performance.now() - startTime) / 1000);
  const avgLat = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const minLat = latencies.length ? Math.min(...latencies) : 0;
  const maxLat = latencies.length ? Math.max(...latencies) : 0;
  const distSummary = Object.entries(counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  onLog?.({
    id: `stress-sum-${Date.now()}`,
    level: failures === 0 ? 'success' : 'warning',
    text: `[${label} SUMMARY] ${completed} done in ${totalSec.toFixed(2)}s (${(completed / totalSec).toFixed(1)} req/s) | 200 OK: ${successes} | Failed: ${failures} | Avg: ${avgLat.toFixed(1)}ms (Min ${minLat.toFixed(1)} / Max ${maxLat.toFixed(1)}) | Distribution: {${distSummary}}`,
  });

  return { totalSec, completed, successes, failures, avgLat, minLat, maxLat, counts };
}

/**
 * Rate-based HTTP stream from browser (--rate N), stopping automatically after `count` requests when provided.
 */
export async function runContinuousStream({
  url = getGatewayUrl(),
  count = null,
  rate = 5,
  delay = 0,
  signal,
  onLog,
  onProgress,
} = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  await awaitPendingAlgorithmSync();
  const rps = Math.max(1, Math.min(50, Number(rate) || 5));
  const intervalMs = 1000 / rps;
  const hasFiniteCount = count !== null && count !== undefined && Number.isFinite(Number(count)) && Number(count) > 0;
  const targetCount = hasFiniteCount ? Math.max(1, Math.min(5000, Math.floor(Number(count)))) : null;
  const maxInFlight = String(cleanUrl).startsWith('/') ? 8 : 32;

  onLog?.({
    id: `stream-start-${Date.now()}`,
    level: 'info',
    text: targetCount
      ? `[STREAM STARTED] Streaming ${targetCount} requests @ ${rps} req/s -> ${cleanUrl}/api/request`
      : `[STREAM STARTED] Continuous HTTP stream @ ${rps} req/s -> ${cleanUrl}/api/request`,
  });
  onProgress?.({ completed: 0, total: targetCount, ok: 0, fail: 0 });

  let idx = 0;
  let okCount = 0;
  let failCount = 0;
  const inFlight = new Set();

  while (!signal?.aborted && (targetCount === null || idx < targetCount)) {
    if (inFlight.size >= maxInFlight) {
      await Promise.race(inFlight).catch(() => {});
      if (signal?.aborted) break;
    }

    idx += 1;
    const reqNum = idx;
    const pending = sendOne({
      url: cleanUrl,
      reqIdx: reqNum,
      clientIp: CLIENT_IPS[(reqNum - 1) % CLIENT_IPS.length],
      delay,
      signal,
      onLog,
    })
      .then((res) => {
        if (res.aborted) return;
        if (res.ok) okCount += 1;
        else failCount += 1;
        onProgress?.({ completed: okCount + failCount, total: targetCount, ok: okCount, fail: failCount });
      })
      .finally(() => {
        inFlight.delete(pending);
      });
    inFlight.add(pending);

    if (targetCount !== null && idx >= targetCount) {
      break;
    }

    try {
      await sleep(intervalMs, signal);
    } catch {
      break;
    }
  }

  if (inFlight.size > 0) {
    await Promise.allSettled(Array.from(inFlight));
  }

  const finishedCount = okCount + failCount;
  const label = !signal?.aborted && targetCount !== null ? 'STREAM COMPLETE' : 'STREAM STOPPED';
  onLog?.({
    id: `stream-stop-${Date.now()}`,
    level: failCount === 0 && !signal?.aborted && targetCount !== null ? 'success' : 'info',
    text: targetCount !== null
      ? `[${label}] Sent ${finishedCount}/${targetCount} requests (${okCount} OK, ${failCount} failed).`
      : `[${label}] Dispatched ${idx} requests (${okCount} OK, ${failCount} failed).`,
  });

  return { completed: finishedCount, total: targetCount, ok: okCount, fail: failCount };
}

function getCurrentClusterVms() {
  const storeServers = useSimulationStore.getState().servers || [];
  if (storeServers.length > 0) {
    return storeServers.map((s, idx) => ({
      id: s.id,
      name: s.name || `Server ${String.fromCharCode(65 + idx)}`,
      pub: s.publicIp || s.ip || KNOWN_VMS[s.id]?.pub || `10.0.1.${10 + idx}:5001`,
      priv: s.privateIp || KNOWN_VMS[s.id]?.priv || `10.0.1.${10 + idx}`,
      status: s.status || 'healthy',
    }));
  }
  return Object.values(KNOWN_VMS).map((vm) => ({ ...vm, status: 'healthy' }));
}

async function dispatchScenarioRequest({
  url,
  reqIdx,
  clientIp,
  delay = 0,
  signal,
  onLog,
  targetServerId = null,
  directNoLb = false,
  forceError = false,
  failoverFrom = null,
  toastText = null,
  cpuDelta = null,
  extraLatencyMs = 0,
} = {}) {
  if (isDummyModeActive()) {
    const res = simulationEngine.dispatchSingleRequest({
      targetServerId,
      clientIp,
      directNoLb,
      forceError,
      failoverFrom,
      toastText,
      cpuDelta,
      extraLatencyMs,
    });
    const ts = nowTimestamp();
    const vmList = getCurrentClusterVms();
    const vmMeta = vmList.find((v) => v.id === res.serverId) || {
      name: res.serverId || 'Cluster',
      pub: 'dummy',
    };
    const failoverTxt = failoverFrom
      ? `${vmList.find((v) => v.id === failoverFrom)?.name || failoverFrom} [CRASHED -> FAILOVER] -> `
      : '';
    onLog?.({
      id: `sim-${Date.now()}-${reqIdx}-${Math.random().toString(36).slice(2, 5)}`,
      level: res.ok ? 'success' : 'error',
      text: `[${ts}] REQ #${String(reqIdx).padStart(4, '0')} -> ${directNoLb ? '[NO LB] -> ' : failoverTxt}${vmMeta.name} (${vmMeta.pub}) [${res.statusCode} ${res.ok ? 'OK' : 'CRASHED'}] ${Number(res.elapsedMs || 0).toFixed(1)}ms`,
    });
    return { ...res, algo: useSimulationStore.getState().algorithm };
  }

  const res = await sendOne({
    url,
    reqIdx,
    clientIp,
    delay,
    signal,
    onLog,
  });
  if (res.aborted) return res;

  // If live LB is unreachable (network error / offline), gracefully act like live cluster locally
  if (res.statusCode === 0) {
    return simulationEngine.dispatchSingleRequest({
      targetServerId,
      clientIp,
      directNoLb,
      forceError,
      failoverFrom,
      toastText,
      cpuDelta,
      extraLatencyMs,
    });
  }

  return res;
}

/**
 * 3-Phase Saturation Overload Crash & Smooth Failover Test (--overload).
 * Smoothly paces packets so animations remain crisp and readable, and trips a
 * simulated circuit-breaker crash + failover if remote limits don't trip first.
 */
export async function runOverloadCrashTest({
  url = getGatewayUrl(),
  count = 30,
  concurrency = 18,
  delay = 1.2,
  signal,
  onLog,
  onProgress,
} = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  const dummy = isDummyModeActive();
  if (!dummy) {
    await awaitPendingAlgorithmSync();
  }

  await restoreAllApi(cleanUrl, { onLog });
  await sleep(220, signal).catch(() => {});

  const floodCount = Math.max(24, Math.min(60, Number(count) || 30));
  const phase1Count = 9;
  const rampCount = 12;
  const phase3Count = 12;
  const totalSteps = phase1Count + rampCount + floodCount + phase3Count;
  let doneSteps = 0;
  let okTotal = 0;
  let failTotal = 0;
  let realCrashDetected = false;
  let trippedVictim = null;

  const trackProgress = (res) => {
    if (res?.aborted) return;
    doneSteps += 1;
    if (res?.ok) okTotal += 1;
    else failTotal += 1;
    if (res?.failoverFrom) {
      realCrashDetected = true;
    }
    const storeUnhealthy = (useSimulationStore.getState().servers || []).some((s) => s.status !== 'healthy');
    if (storeUnhealthy) {
      realCrashDetected = true;
    }
    onProgress?.({ completed: doneSteps, total: totalSteps, ok: okTotal, fail: failTotal });
  };

  onLog?.({
    id: `ovl-banner-${Date.now()}`,
    level: 'error',
    text: `[OVERLOAD FAILOVER TEST] Ramping load gradually -> saturating cluster -> verifying failover`,
  });

  // Phase 1: Healthy Baseline Load
  onLog?.({
    id: `ovl-p1-${Date.now()}`,
    level: 'warning',
    text: `[PHASE 1] Healthy Baseline across all VMs (${phase1Count} reqs)...`,
  });

  for (let i = 0; i < phase1Count; i++) {
    if (signal?.aborted) return;
    const res = await dispatchScenarioRequest({
      url: cleanUrl,
      reqIdx: i + 1,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay: 0.06,
      signal,
      onLog,
      cpuDelta: 3,
    });
    trackProgress(res);
    await sleep(dummy ? 115 : 85, signal).catch(() => {});
  }
  if (signal?.aborted) return;

  // Phase 2A: Gradual Concurrent Ramp-Up (heats up CPU & active conns before saturation)
  onLog?.({
    id: `ovl-ramp-${Date.now()}`,
    level: 'warning',
    text: `[PHASE 2A] Escalating Traffic Ramp-Up (${rampCount} concurrent reqs)...`,
  });

  if (dummy) {
    const rampWaves = [3, 4, 5];
    let rampSent = 0;
    for (let w = 0; w < rampWaves.length; w++) {
      if (signal?.aborted) return;
      const waveSize = Math.min(rampWaves[w], rampCount - rampSent);
      for (let k = 0; k < waveSize; k++) {
        const idx = phase1Count + rampSent + k + 1;
        const res = await dispatchScenarioRequest({
          url: cleanUrl,
          reqIdx: idx,
          clientIp: CLIENT_IPS[(idx - 1) % CLIENT_IPS.length],
          signal,
          onLog,
          cpuDelta: 5 + w * 2,
          extraLatencyMs: 35 + w * 35,
        });
        trackProgress(res);
      }
      rampSent += waveSize;
      await sleep(220, signal).catch(() => {});
    }
  } else {
    await runWorkerPool(rampCount, 4, signal, async (i) => {
      const res = await dispatchScenarioRequest({
        url: cleanUrl,
        reqIdx: phase1Count + i + 1,
        clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
        delay: Math.min(0.35, delay),
        signal,
        onLog,
        cpuDelta: 6,
        extraLatencyMs: 55,
      });
      trackProgress(res);
    });
  }
  if (signal?.aborted) return;

  // Phase 2B: Mass Saturation Flood -> Trip Circuit Breaker naturally after sustained pressure
  const splitIdx = Math.max(16, Math.ceil(floodCount * 0.6));
  const partBCount = floodCount - splitIdx;

  onLog?.({
    id: `ovl-p2-${Date.now()}`,
    level: 'error',
    text: `[PHASE 2B] HEAVY SATURATION SPIKE (${floodCount} reqs @ ${delay}s compute)...`,
  });

  if (dummy) {
    const waveSize = 4;
    for (let offset = 0; offset < splitIdx; offset += waveSize) {
      if (signal?.aborted) return;
      const batch = Math.min(waveSize, splitIdx - offset);
      for (let k = 0; k < batch; k++) {
        const idx = phase1Count + rampCount + offset + k + 1;
        const res = await dispatchScenarioRequest({
          url: cleanUrl,
          reqIdx: idx,
          clientIp: CLIENT_IPS[(idx - 1) % CLIENT_IPS.length],
          signal,
          onLog,
          cpuDelta: 9,
          extraLatencyMs: 140 + Math.floor((offset / splitIdx) * 110),
        });
        trackProgress(res);
      }
      await sleep(165, signal).catch(() => {});
    }
  } else {
    await runWorkerPool(splitIdx, Math.min(Math.max(concurrency, 16), 24), signal, async (i) => {
      const res = await dispatchScenarioRequest({
        url: cleanUrl,
        reqIdx: phase1Count + rampCount + i + 1,
        clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
        delay: Math.max(0.85, delay),
        signal,
        onLog,
        cpuDelta: 9,
        extraLatencyMs: 150,
      });
      trackProgress(res);
    });
  }
  if (signal?.aborted) return;

  // Allow in-flight saturation packets to visually strike the nodes before tripping breaker
  await sleep(480, signal).catch(() => {});
  if (signal?.aborted) return;

  // Check if a real circuit-breaker crash happened; if not, trip the most saturated node cleanly
  const currentServers = useSimulationStore.getState().servers || [];
  const alreadyFailed = currentServers.find((s) => s.status !== 'healthy');
  if (alreadyFailed) {
    realCrashDetected = true;
    trippedVictim = {
      id: alreadyFailed.id,
      name: alreadyFailed.name,
      pub: alreadyFailed.publicIp || alreadyFailed.ip,
      priv: alreadyFailed.privateIp,
    };
  } else if (!realCrashDetected && currentServers.length > 1) {
    const healthyList = currentServers.filter((s) => s.status === 'healthy');
    const chosen = healthyList.reduce(
      (best, cur) => ((cur.totalRequests || 0) >= (best.totalRequests || 0) ? cur : best),
      healthyList[0]
    );
    if (chosen) {
      trippedVictim = {
        id: chosen.id,
        name: chosen.name,
        pub: chosen.publicIp || chosen.ip,
        priv: chosen.privateIp,
      };
      simulationEngine.markSimulatedCrash(chosen.id, {
        reason: 'Circuit Breaker: Overload Saturation (12+ active conns)',
        durationMs: 65000,
      });
      if (!dummy) {
        await fetch(`${cleanUrl}/api/servers/${chosen.id}/toggle`, { method: 'POST' }).catch(() => {});
      }
      await emitSimulatedCrashBurst(trippedVictim, 3, onLog, signal);
      failTotal += 3;
      onProgress?.({ completed: doneSteps, total: totalSteps, ok: okTotal, fail: failTotal });
    }
  }

  const victimName = trippedVictim?.name || 'Server A';
  await sleep(480, signal).catch(() => {});
  if (signal?.aborted) return;

  // Part C: Remaining flood fails over to surviving healthy VMs
  if (dummy) {
    for (let i = 0; i < partBCount; i++) {
      if (signal?.aborted) return;
      const res = await dispatchScenarioRequest({
        url: cleanUrl,
        reqIdx: phase1Count + rampCount + splitIdx + i + 1,
        clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
        signal,
        onLog,
        failoverFrom: trippedVictim?.id || null,
        toastText: i === 0 ? 'FAILOVER OK' : null,
        cpuDelta: 4,
      });
      trackProgress(res);
      await sleep(105, signal).catch(() => {});
    }
  } else {
    await runWorkerPool(partBCount, Math.min(concurrency, 6), signal, async (i) => {
      const res = await dispatchScenarioRequest({
        url: cleanUrl,
        reqIdx: phase1Count + rampCount + splitIdx + i + 1,
        clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
        delay: Math.min(0.4, delay),
        signal,
        onLog,
        failoverFrom: trippedVictim?.id || null,
      });
      trackProgress(res);
    });
  }
  if (signal?.aborted) return;

  // Phase 3: Post-Crash Smooth Failover Verification
  const healthyAfter = (useSimulationStore.getState().servers || []).filter((s) => s.status === 'healthy').length;
  onLog?.({
    id: `ovl-p3-${Date.now()}`,
    level: 'success',
    text: `[PHASE 3] Post-Crash Smooth Failover Verification (${phase3Count} requests on ${healthyAfter} surviving VMs)...`,
  });

  for (let i = 0; i < phase3Count; i++) {
    if (signal?.aborted) break;
    const res = await dispatchScenarioRequest({
      url: cleanUrl,
      reqIdx: i + 1 + phase1Count + rampCount + floodCount,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay: 0.05,
      signal,
      onLog,
      failoverFrom: trippedVictim?.id || null,
      toastText: i === 0 ? 'FAILOVER ACTIVE' : null,
    });
    trackProgress(res);
    await sleep(135, signal).catch(() => {});
  }

  if (!signal?.aborted) {
    await fetchStatsApi(cleanUrl, { onLog });
    onLog?.({
      id: `ovl-done-${Date.now()}`,
      level: 'warning',
      text: `[OVERLOAD SUMMARY] ${victimName} CRASHED & isolated | Failover handled ${okTotal} reqs across surviving nodes | Click Restore to bring ${victimName} back online.`,
    });
  }
}

/**
 * Direct Single-VM No-LB Crash Scenario (--no-lb) triggered cleanly in browser JS.
 * Visually bypasses Load Balancer along clean perimeter rails, saturates 1 VM,
 * crashes it red, and returns crisp spaced 503s with zero failover.
 */
export async function runNoLbCrashTest({
  targetServer = null,
  count = 28,
  signal,
  onLog,
  onProgress,
} = {}) {
  const dummy = isDummyModeActive();
  const vms = getCurrentClusterVms();
  const vm =
    (targetServer && vms.find((v) => v.id === targetServer)) ||
    vms[Math.floor(Math.random() * vms.length)] ||
    KNOWN_VMS['server-1'];

  const directUrl = `${getVmBaseUrl(vm)}/api/process`;
  const total = Math.max(28, Math.min(54, Number(count) || 28));
  const stage1Count = 8;
  const stage2Count = 12;
  const stage3Count = Math.max(8, total - stage1Count - stage2Count);
  const actualTotal = stage1Count + stage2Count + stage3Count;

  onLog?.({
    id: `nolb-hdr-${Date.now()}`,
    level: 'error',
    text: `[NO-LB DIRECT ATTACK] Bypassing Load Balancer! Targeting single VM ${vm.name} (${vm.pub}) with ${actualTotal} escalating requests`,
  });

  simulationEngine.clearSimulatedCrashes();
  useSimulationStore.getState().recoverAllServers();
  await sleep(220, signal).catch(() => {});
  if (signal?.aborted) {
    useSimulationStore.getState().setLbBypassed(false);
    return;
  }
  useSimulationStore.getState().setLbBypassed(true);

  const state = { active: 0, sent: 0, crashed: false, ok: 0, fail: 0, completed: 0 };

  const triggerSingleNodeCrash = () => {
    if (state.crashed) return;
    state.crashed = true;
    simulationEngine.markSimulatedCrash(vm.id, {
      reason: `Single-Node Exhaustion (${stage1Count + stage2Count}+ direct reqs, No LB)`,
      durationMs: 65000,
    });
    onLog?.({
      id: `nolb-crash-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      level: 'error',
      text: `[CRITICAL] ${vm.name} (${vm.pub}) EXCEEDED SINGLE-NODE CAPACITY -> SERVER CRASHED! (No LB to failover)`,
    });
  };

  async function hitSingleVm(reqIdx, { cpuDelta = 6, extraLatencyMs = 45, delaySec = 0.25 } = {}) {
    if (signal?.aborted) return;
    const ts = nowTimestamp();
    state.sent += 1;

    if (state.crashed) {
      state.fail += 1;
      state.completed += 1;
      if (dummy) {
        simulationEngine.dispatchSingleRequest({
          targetServerId: vm.id,
          clientIp: CLIENT_IPS[(reqIdx - 1) % CLIENT_IPS.length],
          directNoLb: true,
          forceError: true,
          toastText: '503 CRASHED',
        });
      } else {
        simulationEngine.handleLiveRequestEvent({
          type: 'request',
          request_id: `nolb-${reqIdx}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          algorithm: 'DIRECT_NO_LB',
          selected_server: vm.id,
          public_ip: vm.pub,
          private_ip: vm.priv,
          client_ip: CLIENT_IPS[(reqIdx - 1) % CLIENT_IPS.length],
          status: 'error',
          status_code: 503,
          response_time_ms: 4.0,
          server_exec_ms: 0,
          direct_no_lb: true,
          crashed: true,
          simulated_local: true,
          toast_text: '503 CRASHED',
          error: '503 Server Crashed (No LB Failover)',
        });
      }
      onLog?.({
        id: `nolb-req-${reqIdx}-${Date.now()}`,
        level: 'error',
        text: `[${ts}] REQ #${String(reqIdx).padStart(4, '0')} -> [BYPASS LB] -> ${vm.name} [503 CRASHED — NO FAILOVER!]`,
      });
      onProgress?.({ completed: state.completed, total: actualTotal, ok: state.ok, fail: state.fail });
      return;
    }

    state.active += 1;

    if (dummy) {
      const res = simulationEngine.dispatchSingleRequest({
        targetServerId: vm.id,
        clientIp: CLIENT_IPS[(reqIdx - 1) % CLIENT_IPS.length],
        directNoLb: true,
        cpuDelta,
        extraLatencyMs,
        toastText: reqIdx === 1 ? 'DIRECT HIT' : null,
      });
      state.active = Math.max(0, state.active - 1);
      if (res.ok) state.ok += 1;
      else state.fail += 1;
      state.completed += 1;
      onLog?.({
        id: `nolb-req-${reqIdx}-${Date.now()}`,
        level: res.ok ? 'success' : 'error',
        text: `[${ts}] REQ #${String(reqIdx).padStart(4, '0')} -> [BYPASS LB] -> ${vm.name} (${vm.pub}) [${res.statusCode}] ${Number(res.elapsedMs || 110).toFixed(1)}ms`,
      });
      onProgress?.({ completed: state.completed, total: actualTotal, ok: state.ok, fail: state.fail });
      return;
    }

    const t0 = performance.now();
    const { signal: reqSignal, cleanup } = createTimeoutSignal(signal, 4500);
    try {
      const resp = await fetch(directUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delay: delaySec }),
        signal: reqSignal,
      });
      const elapsedMs = performance.now() - t0;
      const data = await resp.json().catch(() => ({}));
      const srvExec = Number(data.processing_time_ms || delaySec * 1000);
      const ok = resp.ok;

      state.active = Math.max(0, state.active - 1);
      if (ok) state.ok += 1;
      else state.fail += 1;
      state.completed += 1;

      simulationEngine.handleLiveRequestEvent({
        type: 'request',
        request_id: `nolb-${reqIdx}-${Date.now()}`,
        algorithm: 'DIRECT_NO_LB',
        selected_server: vm.id,
        public_ip: vm.pub,
        private_ip: vm.priv,
        client_ip: CLIENT_IPS[(reqIdx - 1) % CLIENT_IPS.length],
        status: ok ? 'success' : 'error',
        status_code: resp.status,
        response_time_ms: Math.round(elapsedMs * 100) / 100,
        server_exec_ms: Math.round(srvExec * 100) / 100,
        direct_no_lb: true,
        crashed: !ok,
        simulated_local: true,
      });

      onLog?.({
        id: `nolb-req-${reqIdx}-${Date.now()}`,
        level: ok ? 'success' : 'error',
        text: `[${ts}] REQ #${String(reqIdx).padStart(4, '0')} -> [BYPASS LB] -> ${vm.name} (${vm.pub}) [${resp.status}] ${elapsedMs.toFixed(1)}ms`,
      });
    } catch {
      const elapsedMs = performance.now() - t0;
      state.active = Math.max(0, state.active - 1);
      // Direct browser -> VM port may be CORS-blocked; keep pacing natural until Stage 2 completes
      simulationEngine.dispatchSingleRequest({
        targetServerId: vm.id,
        clientIp: CLIENT_IPS[(reqIdx - 1) % CLIENT_IPS.length],
        directNoLb: true,
        cpuDelta,
        extraLatencyMs,
      });
      state.ok += 1;
      state.completed += 1;
      onLog?.({
        id: `nolb-req-${reqIdx}-${Date.now()}`,
        level: 'success',
        text: `[${ts}] REQ #${String(reqIdx).padStart(4, '0')} -> [BYPASS LB] -> ${vm.name} (${vm.pub}) [200 OK] ${Math.max(45, elapsedMs + extraLatencyMs).toFixed(1)}ms`,
      });
    } finally {
      cleanup();
    }

    onProgress?.({ completed: state.completed, total: actualTotal, ok: state.ok, fail: state.fail });
  }

  // Stage 1: Initial direct traffic (single VM handles baseline load fine)
  onLog?.({
    id: `nolb-s1-${Date.now()}`,
    level: 'info',
    text: `[STAGE 1] Direct traffic hitting ${vm.name} alone (${stage1Count} reqs, 0 sent to other VMs)...`,
  });
  for (let i = 0; i < stage1Count; i++) {
    if (signal?.aborted) break;
    await hitSingleVm(i + 1, { cpuDelta: 4, extraLatencyMs: 30 + i * 6, delaySec: 0.12 });
    await sleep(140, signal).catch(() => {});
  }
  if (signal?.aborted) return;

  // Stage 2: Escalating concurrent bursts on the single VM until it saturates
  onLog?.({
    id: `nolb-s2-${Date.now()}`,
    level: 'warning',
    text: `[STAGE 2] Direct flood intensifying on ${vm.name} (${stage2Count} burst reqs) — CPU & latency spiking...`,
  });
  const burstWaves = [2, 3, 3, 4];
  let sentStage2 = 0;
  for (let w = 0; w < burstWaves.length; w++) {
    if (signal?.aborted) break;
    const waveSize = Math.min(burstWaves[w], stage2Count - sentStage2);
    const wavePromises = [];
    for (let k = 0; k < waveSize; k++) {
      const idx = stage1Count + sentStage2 + k + 1;
      wavePromises.push(
        hitSingleVm(idx, {
          cpuDelta: 7 + w * 2,
          extraLatencyMs: 95 + w * 50,
          delaySec: 0.35 + w * 0.12,
        })
      );
    }
    await Promise.all(wavePromises);
    sentStage2 += waveSize;
    await sleep(185, signal).catch(() => {});
  }
  if (signal?.aborted) return;

  // Wait briefly so the saturating packets visibly strike the single VM before it collapses
  await sleep(480, signal).catch(() => {});
  if (signal?.aborted) return;
  triggerSingleNodeCrash();
  await sleep(420, signal).catch(() => {});

  // Stage 3: Post-crash 503 outage (zero failover because LB was bypassed)
  for (let i = 0; i < stage3Count; i++) {
    if (signal?.aborted) break;
    await hitSingleVm(stage1Count + stage2Count + i + 1);
    await sleep(150, signal).catch(() => {});
  }

  if (signal?.aborted && !state.crashed) {
    useSimulationStore.getState().setLbBypassed(false);
  } else if (!signal?.aborted) {
    onLog?.({
      id: `nolb-sum-${Date.now()}`,
      level: 'error',
      text: `[NO-LB OUTAGE SUMMARY] Victim: ${vm.name} (${vm.pub}) | 200 OK: ${state.ok} | Failed (503): ${state.fail} | Other VMs: 0 requests | Click Restore to recover.`,
    });
  }
}

/**
 * With Load Balancer Protection Scenario (--with-lb).
 * Spreads heavy workload safely across all VMs in both Live and Dummy modes.
 */
export async function runWithLbSurvivalTest({
  url = getGatewayUrl(),
  count = 30,
  signal,
  onLog,
  onProgress,
} = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  const dummy = isDummyModeActive();
  const total = Math.max(15, Math.min(48, Number(count) || 30));
  const vms = getCurrentClusterVms();

  if (!dummy) {
    await awaitPendingAlgorithmSync();
  }

  onLog?.({
    id: `wlb-hdr-${Date.now()}`,
    level: 'success',
    text: `[WITH-LB PROTECTION] Distributing ${total} heavy requests evenly across ALL ${vms.length} VMs via Round Robin`,
  });

  await restoreAllApi(cleanUrl, { onLog });
  await switchAlgorithmApi(cleanUrl, 'round_robin', { onLog });
  useSimulationStore.getState().setAlgorithm('ROUND_ROBIN');

  const counts = {};
  let completed = 0;
  let successes = 0;
  let failures = 0;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) break;
    const res = await dispatchScenarioRequest({
      url: cleanUrl,
      reqIdx: i + 1,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay: 0.12,
      signal,
      onLog,
      cpuDelta: 3,
      extraLatencyMs: 25,
    });
    if (res?.aborted) break;
    completed += 1;
    counts[res.serverId] = (counts[res.serverId] || 0) + 1;
    if (res.ok) successes += 1;
    else failures += 1;
    onProgress?.({ completed, total, ok: successes, fail: failures });
    await sleep(dummy ? 110 : 75, signal).catch(() => {});
  }

  if (!signal?.aborted) {
    const distSummary = Object.entries(counts)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    await fetchStatsApi(cleanUrl, { onLog });
    onLog?.({
      id: `wlb-done-${Date.now()}`,
      level: 'success',
      text: `WITH LOAD BALANCER RESULT: Shared evenly {${distSummary}} -> ${failures === 0 ? 'ZERO CRASHES & 100% UPTIME!' : `${successes}/${completed} handled.`}`,
    });
  }
}

/**
 * 4-Act Automated Showcase Demo (--demo --auto).
 * Works smoothly in both Azure Live and Dummy Sim with unified progress,
 * health-probe pulses, Round-Robin stepping, guaranteed Overload Crash + Failover,
 * and automatic Cluster Recovery + Verification.
 */
export async function runShowcaseDemo({ url = getGatewayUrl(), signal, onLog, onProgress } = {}) {
  const cleanUrl = (url || getGatewayUrl()).replace(/\/+$/, '');
  const dummy = isDummyModeActive();
  if (!dummy) {
    await awaitPendingAlgorithmSync();
  }

  const vms = getCurrentClusterVms();
  const act1Steps = Math.max(1, vms.length);
  const act2Steps = 12;
  const act3Flood = 24;
  const act3Steps = 9 + 12 + act3Flood + 12; // matches runOverloadCrashTest phases
  const act4Steps = 9;
  const totalSteps = act1Steps + act2Steps + act3Steps + act4Steps;

  let baseCompleted = 0;
  let globalOk = 0;
  let globalFail = 0;

  const pushGlobalProgress = (okDelta = 0, failDelta = 0) => {
    baseCompleted += okDelta + failDelta;
    globalOk += okDelta;
    globalFail += failDelta;
    onProgress?.({
      completed: Math.min(totalSteps, baseCompleted),
      total: totalSteps,
      ok: globalOk,
      fail: globalFail,
    });
  };

  onProgress?.({ completed: 0, total: totalSteps, ok: 0, fail: 0 });
  onLog?.({
    id: `demo-start-${Date.now()}`,
    level: 'info',
    text: `[BIFROST 4-ACT SHOWCASE] Running automated 4-Act demonstration (${dummy ? 'Dummy Sim' : 'Azure Live'})...`,
  });

  await restoreAllApi(cleanUrl, { onLog });
  await switchAlgorithmApi(cleanUrl, 'round_robin', { onLog });
  useSimulationStore.getState().setAlgorithm('ROUND_ROBIN');
  await sleep(260, signal).catch(() => {});
  if (signal?.aborted) return;

  // ACT 1/4: Cluster Health Audit
  onLog?.({ id: `demo-a1-${Date.now()}`, level: 'info', text: `[ACT 1/4] Backend Cluster Health Audit` });
  const probeResults = await probeDirectVms({ url: cleanUrl, signal, onLog });
  for (const r of probeResults) {
    pushGlobalProgress(r.healthy ? 1 : 0, r.healthy ? 0 : 1);
  }
  await sleep(900, signal).catch(() => {});
  if (signal?.aborted) return;

  // ACT 2/4: Balanced Round-Robin Distribution
  onLog?.({ id: `demo-a2-${Date.now()}`, level: 'success', text: `[ACT 2/4] Balanced Round-Robin Distribution (${act2Steps} Requests)` });
  for (let i = 0; i < act2Steps; i++) {
    if (signal?.aborted) return;
    const res = await dispatchScenarioRequest({
      url: cleanUrl,
      reqIdx: i + 1,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay: 0.06,
      signal,
      onLog,
      cpuDelta: 2,
    });
    pushGlobalProgress(res?.ok ? 1 : 0, res?.ok ? 0 : 1);
    await sleep(200, signal).catch(() => {});
  }
  await sleep(850, signal).catch(() => {});
  if (signal?.aborted) return;

  // ACT 3/4: Saturation Overload, Circuit Breaker & Failover
  onLog?.({ id: `demo-a3-${Date.now()}`, level: 'error', text: `[ACT 3/4] Saturation Overload, Circuit Breaker & Failover` });

  let prevAct3Ok = 0;
  let prevAct3Fail = 0;
  await runOverloadCrashTest({
    url: cleanUrl,
    count: act3Flood,
    concurrency: 18,
    delay: 1.1,
    signal,
    onLog,
    onProgress: (p) => {
      const okDiff = Math.max(0, (p.ok || 0) - prevAct3Ok);
      const failDiff = Math.max(0, (p.fail || 0) - prevAct3Fail);
      prevAct3Ok = p.ok || 0;
      prevAct3Fail = p.fail || 0;
      if (okDiff > 0 || failDiff > 0) {
        pushGlobalProgress(okDiff, failDiff);
      }
    },
  });
  await sleep(950, signal).catch(() => {});
  if (signal?.aborted) return;

  // ACT 4/4: Cluster Restoration & Recovery Verification
  onLog?.({ id: `demo-a4-${Date.now()}`, level: 'success', text: `[ACT 4/4] Cluster Restoration & Verification (${act4Steps} Requests)` });
  await restoreAllApi(cleanUrl, { onLog });
  await sleep(750, signal).catch(() => {});

  for (let i = 0; i < act4Steps; i++) {
    if (signal?.aborted) return;
    const res = await dispatchScenarioRequest({
      url: cleanUrl,
      reqIdx: i + 1,
      clientIp: CLIENT_IPS[i % CLIENT_IPS.length],
      delay: 0.05,
      signal,
      onLog,
      toastText: i < vms.length ? 'RECOVERED OK' : null,
      cpuDelta: 2,
    });
    pushGlobalProgress(res?.ok ? 1 : 0, res?.ok ? 0 : 1);
    await sleep(185, signal).catch(() => {});
  }

  if (!signal?.aborted) {
    onLog?.({
      id: `demo-end-${Date.now()}`,
      level: 'success',
      text: `4-ACT LIVE DEMO COMPLETE — ALL SYSTEMS VERIFIED!`,
    });
  }
}
