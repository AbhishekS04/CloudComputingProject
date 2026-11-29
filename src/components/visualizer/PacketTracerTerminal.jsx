import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSimulationStore } from '../../store/simulationStore';
import { simulationEngine } from '../../simulation/engine';
import { playCliSuccess, playHardModeWarning, playPlugSnap } from '../../lib/sound';
import { TerminalSquare, Wifi, Plug, Ghost, Trash } from 'reicon-react';

const NODE_TABS = [
  { id: 'client', label: 'wlan0', host: 'workstation', ip: '198.51.100.4' },
  { id: 'lb', label: 'LB Core', host: 'lb-gateway', ip: '198.51.100.10' },
  { id: 'dummy-1', label: 'VM A', host: 'dummy-vm-a', ip: '10.0.1.14' },
  { id: 'dummy-2', label: 'VM B', host: 'dummy-vm-b', ip: '10.0.1.27' },
  { id: 'dummy-3', label: 'VM C', host: 'dummy-vm-c', ip: '10.0.1.88' },
];

const ALGO_MAP = {
  rr: 'ROUND_ROBIN',
  round_robin: 'ROUND_ROBIN',
  'round-robin': 'ROUND_ROBIN',
  roundrobin: 'ROUND_ROBIN',
  lc: 'LEAST_CONNECTIONS',
  least_conn: 'LEAST_CONNECTIONS',
  'least-conn': 'LEAST_CONNECTIONS',
  least_connections: 'LEAST_CONNECTIONS',
  leastconn: 'LEAST_CONNECTIONS',
  ih: 'IP_HASH',
  ip_hash: 'IP_HASH',
  'ip-hash': 'IP_HASH',
  iphash: 'IP_HASH',
};

const TARGET_VM_MAP = {
  'dummy-1': 'dummy-1',
  'vm-a': 'dummy-1',
  vma: 'dummy-1',
  a: 'dummy-1',
  '10.0.1.14': 'dummy-1',
  '198.51.100.14': 'dummy-1',
  'dummy-2': 'dummy-2',
  'vm-b': 'dummy-2',
  vmb: 'dummy-2',
  b: 'dummy-2',
  '10.0.1.27': 'dummy-2',
  '198.51.100.27': 'dummy-2',
  'dummy-3': 'dummy-3',
  'vm-c': 'dummy-3',
  vmc: 'dummy-3',
  c: 'dummy-3',
  '10.0.1.88': 'dummy-3',
  '198.51.100.88': 'dummy-3',
};

const LB_ALIASES = new Set(['lb', 'lb-core', '198.51.100.10', '172.16.0.4', '20.244.34.101']);

/**
 * PacketTracerTerminal
 * Interactive Cisco Packet Tracer / Linux CLI rendered directly inside the docked Log console in Dummy Hard Mode.
 */
export default function PacketTracerTerminal({ onHide }) {
  const hardMode = useSimulationStore((s) => s.hardMode);
  const clusterMode = useSimulationStore((s) => s.clusterMode);
  const terminalTarget = useSimulationStore((s) => s.hardModeTerminalTarget);
  const hardModeWifi = useSimulationStore((s) => s.hardModeWifi);
  const hardModeSsid = useSimulationStore((s) => s.hardModeSsid);
  const hardModePlugged = useSimulationStore((s) => s.hardModePlugged);
  const hardModeConnected = useSimulationStore((s) => s.hardModeConnected);
  const setHardModeTerminal = useSimulationStore((s) => s.setHardModeTerminal);
  const setHardModeWifi = useSimulationStore((s) => s.setHardModeWifi);
  const connectHardModeNode = useSimulationStore((s) => s.connectHardModeNode);
  const setAlgorithm = useSimulationStore((s) => s.setAlgorithm);

  const [lines, setLines] = useState([
    { id: 'boot-1', tone: 'muted', text: 'Bifrost IOS / NetLab v4.2 — Packet Tracer Hard Mode' },
    { id: 'boot-2', tone: 'warn', text: 'Power cables attached (OFF). Click POWER SUPPLY or type "power on all", then "help".' },
  ]);
  const [inputVal, setInputVal] = useState('');
  const [cmdHistory, setCmdHistory] = useState([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [showHints, setShowHints] = useState(false);

  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const pingCancelRef = useRef(false);
  const [isPinging, setIsPinging] = useState(false);

  const appendLines = useCallback((...entries) => {
    setLines((prev) => [
      ...prev.slice(-140),
      ...entries.map((entry, idx) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
        tone: entry.tone || 'normal',
        text: entry.text,
      })),
    ]);
  }, []);

  // Reset boot banner cleanly each time Hard Mode activates
  useEffect(() => {
    if (hardMode && clusterMode === 'dummy') {
      pingCancelRef.current = true;
      setIsPinging(false);
      setLines([
        { id: 'boot-1', tone: 'muted', text: 'Bifrost IOS / NetLab v4.2 — Packet Tracer Hard Mode' },
        { id: 'boot-2', tone: 'warn', text: 'Power cables attached (OFF). Click POWER SUPPLY or type "power on all", then "help".' },
      ]);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [hardMode, clusterMode]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [lines]);

  useEffect(() => {
    if (hardMode && clusterMode === 'dummy') {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [hardMode, clusterMode, terminalTarget]);

  if (!hardMode || clusterMode !== 'dummy') {
    return null;
  }

  const activeTab = NODE_TABS.find((t) => t.id === terminalTarget) || NODE_TABS[0];
  const promptPrefix =
    terminalTarget === 'client'
      ? `netadmin@wlan0:${hardModeWifi ? 'up' : 'down'}$`
      : `${terminalTarget === 'lb' ? 'core' : 'root'}@${activeTab.host}(${
          hardModePlugged[terminalTarget]
            ? hardModeConnected[terminalTarget]
              ? 'online'
              : 'pwr'
            : 'off'
        })#`;

  const runCommand = async (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 39)]);
    setHistIdx(-1);
    appendLines({ tone: 'prompt', text: `${promptPrefix} ${trimmed}` });

    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);
    const st = useSimulationStore.getState();

    if (cmd === 'clear' || cmd === 'cls') {
      setLines([]);
      return;
    }

    if (cmd === 'stop' || cmd === 'ctrl+c') {
      pingCancelRef.current = true;
      setIsPinging(false);
      appendLines({ tone: 'warn', text: '^C Interrupted active transmission.' });
      return;
    }

    if (cmd === 'help' || cmd === '?') {
      appendLines(
        { tone: 'info', text: '=== BIFROST NETLAB CLI REFERENCE (CISCO / LINUX) ===' },
        { tone: 'info', text: ' [1] WIRELESS & IP:' },
        { tone: 'normal', text: '  wifi scan                         Scan nearby SSIDs & signal' },
        { tone: 'normal', text: '  wifi connect Bifrost-Net          Join Wi-Fi & acquire DHCP gateway' },
        { tone: 'normal', text: '  wifi status | wifi disconnect     Inspect or drop wlan0 association' },
        { tone: 'normal', text: '  dhcp renew / dhclient             Renew workstation DHCP IP lease' },
        { tone: 'info', text: ' [2] POWER, SWITCHING & VMs:' },
        { tone: 'normal', text: '  power <on|off> <lb|dummy-1|all>   Energize or cut PSU power rail' },
        { tone: 'normal', text: '  show interfaces / ip addr         View PSU rails, Wi-Fi & VM links' },
        { tone: 'normal', text: '  show arp | show route             Inspect ARP table & routing table' },
        { tone: 'normal', text: '  connect <dummy-1|10.0.1.14|all>   Bring VM NIC up ("no shutdown")' },
        { tone: 'normal', text: '  disconnect <dummy-1|all>          Administratively shut down VM' },
        { tone: 'normal', text: '  lb algo <rr|least_conn|ip_hash>   Switch LB scheduling policy' },
        { tone: 'info', text: ' [3] TRAFFIC & DIAGNOSTICS:' },
        { tone: 'normal', text: '  ping -c 4 198.51.100.10 round_robin [--burst]' },
        { tone: 'normal', text: '  traceroute <ip>                   Trace path: wlan0 -> LB -> VM' },
        { tone: 'normal', text: '  curl <ip>                         Send single HTTP POST probe' },
        { tone: 'normal', text: '  nslookup <host> | dig <host>      Resolve internal DNS names' },
        { tone: 'normal', text: '  show stats | top | clear          Live throughput & VM CPU table' }
      );
      return;
    }

    if (cmd === 'power' || cmd === 'psu') {
      const action = (args[0] || '').toLowerCase();
      const targetArg = (args[1] || 'all').toLowerCase();
      const turnOn = action === 'on' || action === 'up' || action === '1';
      const turnOff = action === 'off' || action === 'down' || action === '0';
      if (!turnOn && !turnOff) {
        appendLines({ tone: 'muted', text: 'Usage: power on <lb|dummy-1|dummy-2|dummy-3|all> | power off all' });
        return;
      }
      const allIds = ['lb', 'dummy-1', 'dummy-2', 'dummy-3'];
      const resolvedTargets =
        targetArg === 'all'
          ? allIds
          : targetArg === 'lb' || targetArg === 'lb-core'
          ? ['lb']
          : TARGET_VM_MAP[targetArg]
          ? [TARGET_VM_MAP[targetArg]]
          : [];
      if (resolvedTargets.length === 0) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: `%PSU-ERR: Unknown rail "${args[1]}". Use lb, dummy-1, dummy-2, dummy-3, or all.` });
        return;
      }
      const nextPlugged = { ...st.hardModePlugged };
      const nextConnected = { ...st.hardModeConnected };
      resolvedTargets.forEach((id) => {
        nextPlugged[id] = turnOn;
        if (!turnOn) nextConnected[id] = false;
      });
      useSimulationStore.setState({ hardModePlugged: nextPlugged, hardModeConnected: nextConnected });
      playPlugSnap(turnOn);
      appendLines({
        tone: turnOn ? 'ok' : 'warn',
        text: `%PSU-6-RAIL: ${resolvedTargets.join(', ')} power rail(s) switched ${turnOn ? 'ON (120V AC)' : 'OFF'}.`,
      });
      return;
    }

    if (cmd === 'whoami') {
      appendLines({ tone: 'normal', text: 'netadmin (uid=0 superuser · Packet Tracer Clearance)' });
      return;
    }

    if (cmd === 'hostname') {
      appendLines({ tone: 'normal', text: `${activeTab.host}.bifrost.internal` });
      return;
    }

    if (cmd === 'dhcp' || cmd === 'dhclient') {
      if (!st.hardModeWifi) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: 'dhclient: wlan0 link is DOWN. Run "wifi connect Bifrost-Net" first.' });
        return;
      }
      playCliSuccess();
      appendLines(
        { tone: 'info', text: 'DHCPDISCOVER on wlan0 -> 255.255.255.255 port 67' },
        { tone: 'ok', text: 'DHCPACK from 172.16.0.1: bound to 198.51.100.4/24 (lease 3600s)' }
      );
      return;
    }

    if (cmd === 'nslookup' || cmd === 'dig') {
      const host = (args[0] || 'lb.bifrost.internal').toLowerCase();
      if (!st.hardModeWifi) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: `;; connection timed out; no servers could be reached (Wi-Fi down)` });
        return;
      }
      playCliSuccess();
      const lookupMap = {
        'lb.bifrost.internal': '198.51.100.10',
        'gateway.bifrost.internal': '172.16.0.4',
        'dummy-1.internal': '10.0.1.14',
        'dummy-2.internal': '10.0.1.27',
        'dummy-3.internal': '10.0.1.88',
      };
      const resolved = lookupMap[host] || '198.51.100.10';
      appendLines(
        { tone: 'info', text: `Server:  172.16.0.2#53` },
        { tone: 'ok', text: `Name:    ${host}\nAddress: ${resolved}` }
      );
      return;
    }

    if (cmd === 'lb') {
      const sub = args[0]?.toLowerCase();
      const val = args[1]?.toLowerCase();
      if (sub === 'algo' && ALGO_MAP[val]) {
        const nextAlgo = ALGO_MAP[val];
        setAlgorithm(nextAlgo);
        playCliSuccess();
        appendLines({ tone: 'ok', text: `%LB-POLICY: Algorithm set to ${nextAlgo}` });
        return;
      }
      appendLines({ tone: 'warn', text: 'Usage: lb algo <round_robin | least_conn | ip_hash>' });
      return;
    }

    if (cmd === 'top' || (cmd === 'show' && args[0]?.toLowerCase() === 'stats')) {
      playCliSuccess();
      const m = st.metrics || {};
      appendLines(
        { tone: 'info', text: `LB Core (${st.algorithm}) · Total=${m.totalRequests || 0} OK=${m.successfulRequests || 0} Err=${m.failedRequests || 0} AvgRTT=${m.avgLatency || 0}ms` },
        ...st.servers.map((s) => ({
          tone: st.hardModePlugged[s.id] && st.hardModeConnected[s.id] ? 'ok' : st.hardModePlugged[s.id] ? 'warn' : 'err',
          text: `  ${s.id} (${s.privateIp}) CPU=${s.cpu || 0}% Conns=${s.activeConnections || 0} Reqs=${s.totalRequests || 0} [${s.status.toUpperCase()}]`,
        }))
      );
      return;
    }

    if ((cmd === 'show' && args[0]?.toLowerCase() === 'arp') || cmd === 'arp') {
      playCliSuccess();
      appendLines(
        { tone: 'info', text: 'Address          HWaddr             Iface   State' },
        {
          tone: st.hardModePlugged.lb && st.hardModeWifi ? 'ok' : 'warn',
          text: `172.16.0.4       02:42:ac:10:00:04  wlan0   ${st.hardModePlugged.lb && st.hardModeWifi ? 'REACHABLE' : 'INCOMPLETE'}`,
        },
        ...['dummy-1', 'dummy-2', 'dummy-3'].map((id, i) => {
          const ok = st.hardModePlugged[id] && st.hardModeConnected[id];
          const ip = ['10.0.1.14', '10.0.1.27', '10.0.1.88'][i];
          return {
            tone: ok ? 'ok' : 'err',
            text: `${ip.padEnd(16)} 02:42:0a:00:01:0${i + 4}  eth0    ${ok ? 'REACHABLE' : 'STALE'}`,
          };
        })
      );
      return;
    }

    if ((cmd === 'show' && args[0]?.toLowerCase() === 'route') || (cmd === 'ip' && args[0]?.toLowerCase() === 'route')) {
      playCliSuccess();
      appendLines(
        { tone: st.hardModeWifi ? 'ok' : 'err', text: `default via 172.16.0.4 dev wlan0 proto dhcp ${st.hardModeWifi ? '[UP]' : '[LINKDOWN]'}` },
        { tone: st.hardModePlugged.lb ? 'ok' : 'warn', text: `10.0.1.0/24 via 198.51.100.10 dev vnet0 ${st.hardModePlugged.lb ? '[UP]' : '[UNPLUGGED]'}` }
      );
      return;
    }

    if (cmd === 'traceroute' || cmd === 'tracert') {
      const target = args[0] || '198.51.100.10';
      appendLines({ tone: 'info', text: `traceroute to ${target}, 4 hops max, 60 byte packets` });
      if (!st.hardModeWifi) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: ' 1  * * *  (wlan0 disconnected — run wifi connect Bifrost-Net)' });
        return;
      }
      appendLines({ tone: 'ok', text: ' 1  wlan0.gateway (198.51.100.1)  2.14 ms' });
      if (!st.hardModePlugged.lb) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: ' 2  * * *  LB Core (198.51.100.10) Request timed out (PSU plug out)' });
        return;
      }
      appendLines({ tone: 'ok', text: ` 2  lb-core.bifrost (198.51.100.10)  8.42 ms` });
      const vm = st.servers.find((s) => st.hardModePlugged[s.id] && st.hardModeConnected[s.id]);
      if (!vm) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: ' 3  172.16.0.4 reports !H (no plugged+connected Dummy VM)' });
        return;
      }
      playCliSuccess();
      appendLines({ tone: 'ok', text: ` 3  ${vm.id} (${vm.privateIp})  19.85 ms  [REACHABLE]` });
      return;
    }

    if (cmd === 'curl') {
      if (!st.hardModePlugged.lb || !st.hardModeWifi) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: 'curl: (7) Failed to connect to 198.51.100.10: Network unreachable' });
        return;
      }
      const vm = st.servers.find((s) => st.hardModePlugged[s.id] && st.hardModeConnected[s.id]);
      if (!vm) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: '< HTTP/1.1 503 Service Unavailable (No healthy backend connected)' });
        return;
      }
      simulationEngine.dispatchSingleRequest();
      playCliSuccess();
      appendLines(
        { tone: 'ok', text: '> POST /api/process HTTP/1.1  Host: 198.51.100.10' },
        { tone: 'ok', text: `< HTTP/1.1 200 OK · X-Algo: ${st.algorithm} · X-Upstream: ${vm.id} (${vm.privateIp})` }
      );
      return;
    }

    if (
      cmd === 'status' ||
      cmd === 'ifconfig' ||
      (cmd === 'ip' && args[0]?.startsWith('addr')) ||
      (cmd === 'show' && (args[0]?.startsWith('int') || args[0]?.startsWith('ip')))
    ) {
      appendLines(
        { tone: 'info', text: `wlan0 (Wi-Fi): ${st.hardModeWifi ? `CONNECTED (${st.hardModeSsid})` : 'DOWN — run wifi scan'}` },
        {
          tone: st.hardModePlugged.lb ? (st.hardModeWifi ? 'ok' : 'warn') : 'err',
          text: `lb-core (198.51.100.10 / 172.16.0.4): PLUG=${st.hardModePlugged.lb ? 'IN' : 'OUT'}  LINK=${st.hardModePlugged.lb && st.hardModeWifi ? 'UP' : 'DOWN'}`,
        },
        ...['dummy-1', 'dummy-2', 'dummy-3'].map((id, i) => {
          const plugged = Boolean(st.hardModePlugged[id]);
          const linked = Boolean(st.hardModeConnected[id]);
          const ip = ['10.0.1.14', '10.0.1.27', '10.0.1.88'][i];
          return {
            tone: plugged ? (linked ? 'ok' : 'warn') : 'err',
            text: `${id} (${ip}): PLUG=${plugged ? 'IN' : 'OUT'}  ETH0=${linked ? 'UP' : 'DOWN'}`,
          };
        })
      );
      return;
    }

    if (cmd === 'plug') {
      playHardModeWarning();
      appendLines({
        tone: 'err',
        text: '%PHYS-4-UNPLUGGED: Physical cables cannot be patched from CLI. Click the hanging plug/socket on the canvas!',
      });
      return;
    }

    if (cmd === 'wifi' || cmd === 'iwlist' || cmd === 'nmcli') {
      const sub = args.join(' ').toLowerCase();
      if (sub.includes('status')) {
        playCliSuccess();
        appendLines({
          tone: st.hardModeWifi ? 'ok' : 'warn',
          text: st.hardModeWifi
            ? `wlan0: CONNECTED · SSID=${st.hardModeSsid} · Band=5GHz ch149 · IP=198.51.100.4/24`
            : 'wlan0: DISCONNECTED (run "wifi scan" then "wifi connect Bifrost-Net")',
        });
        return;
      }

      if (sub.includes('scan') || cmd === 'iwlist') {
        playCliSuccess();
        appendLines(
          { tone: 'info', text: 'Scanning 5GHz & 2.4GHz bands...' },
          { tone: 'ok', text: `  * SSID: ${st.hardModeSsid}   Security: WPA2-PSK   Signal: -36 dBm` },
          { tone: 'muted', text: `    SSID: Corp-Guest-Isolated   Security: LOCKED` },
          { tone: 'normal', text: `Run: wifi connect ${st.hardModeSsid}` }
        );
        return;
      }

      if (sub.includes('disconnect') || sub.includes('down')) {
        setHardModeWifi(false);
        appendLines({ tone: 'warn', text: 'wlan0: Disassociated from Bifrost-Net.' });
        return;
      }

      if (sub.includes('connect') || sub.includes('up')) {
        const ssidArg = args.find((a) => !['dev', 'wifi', 'connect', 'up'].includes(a.toLowerCase()));
        if (!ssidArg) {
          playHardModeWarning();
          appendLines({
            tone: 'warn',
            text: `Usage: wifi connect ${st.hardModeSsid}  (hint: run "wifi scan" first)`,
          });
          return;
        }
        if (ssidArg.toLowerCase() !== st.hardModeSsid.toLowerCase()) {
          playHardModeWarning();
          appendLines({
            tone: 'err',
            text: `%WIFI-AUTH-FAIL: Unknown or locked SSID "${ssidArg}". Scan with "wifi scan".`,
          });
          return;
        }
        setHardModeWifi(true);
        playCliSuccess();
        appendLines(
          { tone: 'ok', text: `wlan0: Authenticated to ${st.hardModeSsid} (DHCP 198.51.100.4/24)` },
          {
            tone: st.hardModePlugged.lb ? 'ok' : 'warn',
            text: st.hardModePlugged.lb
              ? 'Default route via 172.16.0.4 (LB Core) UP. Now bring up plugged VMs: connect dummy-1'
              : 'Notice: LB Core cable plug is still OUT on canvas — plug it in so traffic can enter!',
          }
        );
        return;
      }

      appendLines({ tone: 'muted', text: 'Usage: wifi scan | wifi connect Bifrost-Net | wifi disconnect' });
      return;
    }

    if (
      cmd === 'connect' ||
      cmd === 'ssh' ||
      cmd === 'vm' ||
      cmd === 'no' ||
      cmd === 'eth0' ||
      cmd === 'up'
    ) {
      // Handle "no shutdown" / "eth0 up" / "connect <target>"
      const argStr = args.join(' ').toLowerCase();
      if (cmd === 'no' && !argStr.includes('shut')) {
        appendLines({ tone: 'err', text: `% Invalid input detected. Try "no shutdown" or "connect <vm>".` });
        return;
      }

      if (args.includes('all')) {
        if (!st.hardModeWifi) {
          playHardModeWarning();
          appendLines({ tone: 'err', text: '%NET-4-NOWIFI: Run "wifi connect Bifrost-Net" before bringing VMs online.' });
          return;
        }
        const ids = ['dummy-1', 'dummy-2', 'dummy-3'];
        let okCount = 0;
        ids.forEach((id) => {
          const r = connectHardModeNode(id, true);
          if (r.ok) okCount += 1;
        });
        if (okCount === 0) {
          playHardModeWarning();
          appendLines({ tone: 'err', text: '%ETH-3-UNPLUGGED: Plug at least one server cable from POWER SUPPLY first!' });
          return;
        }
        playCliSuccess();
        appendLines({ tone: 'ok', text: `%LINK-ALL: Brought UP ${okCount}/3 plugged Dummy VM interface(s).` });
        return;
      }

      let resolvedId = null;
      for (const tok of args) {
        const cleanTok = tok.toLowerCase();
        if (TARGET_VM_MAP[cleanTok]) {
          resolvedId = TARGET_VM_MAP[cleanTok];
          break;
        }
        if (LB_ALIASES.has(cleanTok)) {
          resolvedId = 'lb';
          break;
        }
      }
      if (!resolvedId && ['dummy-1', 'dummy-2', 'dummy-3', 'lb'].includes(terminalTarget)) {
        resolvedId = terminalTarget;
      }

      if (!resolvedId) {
        playHardModeWarning();
        appendLines({
          tone: 'warn',
          text: 'Specify node or click a VM: connect dummy-1 | dummy-2 | dummy-3 (or 10.0.1.14 / .27 / .88)',
        });
        return;
      }

      if (resolvedId === 'lb') {
        if (!st.hardModePlugged.lb) {
          playHardModeWarning();
          appendLines({ tone: 'err', text: '%LB-UNPLUGGED: Plug the power/trunk cable into LB Core on the canvas first!' });
          return;
        }
        if (!st.hardModeWifi) {
          playHardModeWarning();
          appendLines({ tone: 'err', text: '%WAN-DOWN: Run "wifi scan" then "wifi connect Bifrost-Net" first!' });
          return;
        }
        connectHardModeNode('lb', true);
        playCliSuccess();
        appendLines({ tone: 'ok', text: '%LINK-5-CHANGED: LB Core (198.51.100.10) gateway trunk is UP.' });
        return;
      }

      const res = connectHardModeNode(resolvedId, true);
      if (!res.ok) {
        playHardModeWarning();
        if (res.reason === 'unplugged') {
          appendLines({
            tone: 'err',
            text: `%ETH-3-UNPLUGGED: ${resolvedId} has no physical cable plugged in! Click its plug/socket on the canvas first.`,
          });
        } else if (res.reason === 'nowifi') {
          appendLines({
            tone: 'err',
            text: `%NET-4-NOWIFI: Cannot register ${resolvedId} before Wi-Fi uplink. Run "wifi connect Bifrost-Net" first!`,
          });
        }
        return;
      }

      playCliSuccess();
      setHardModeTerminal(true, resolvedId);
      const vmIp = resolvedId === 'dummy-1' ? '10.0.1.14' : resolvedId === 'dummy-2' ? '10.0.1.27' : '10.0.1.88';
      appendLines(
        { tone: 'ok', text: `%LINK-3-UPDOWN: Interface eth0 on ${resolvedId} (${vmIp}), changed state to UP` },
        { tone: 'ok', text: `%LB-POOL-JOIN: Registered ${resolvedId} with Load Balancer Core.` }
      );
      return;
    }

    if (cmd === 'disconnect' || cmd === 'shutdown') {
      const targetTok = args[0]?.toLowerCase();
      const targetId = TARGET_VM_MAP[targetTok] || (terminalTarget.startsWith('dummy-') ? terminalTarget : null);
      if (!targetId) {
        appendLines({ tone: 'warn', text: 'Usage: disconnect <dummy-1|dummy-2|dummy-3>' });
        return;
      }
      connectHardModeNode(targetId, false);
      appendLines({ tone: 'warn', text: `%LINK-5-CHANGED: ${targetId} interface administratively DOWN.` });
      return;
    }

    if (cmd === 'ping') {
      let count = 4;
      let isBurst = false;
      let algoKey = null;
      let targetIp = null;

      for (let i = 0; i < args.length; i++) {
        const tok = args[i];
        const lower = tok.toLowerCase();
        if (lower === '-c' && args[i + 1]) {
          count = Math.max(1, Math.min(500, Number(args[i + 1]) || 4));
          i += 1;
        } else if (lower === '--burst' || lower === '--brust' || lower === '-b') {
          isBurst = true;
        } else if (ALGO_MAP[lower]) {
          algoKey = ALGO_MAP[lower];
        } else if (!lower.startsWith('-')) {
          if (!targetIp && (LB_ALIASES.has(lower) || TARGET_VM_MAP[lower] || /^\d+\.\d+\.\d+\.\d+/.test(lower))) {
            targetIp = lower;
          } else if (!algoKey) {
            // Check unknown algorithm name explicitly
            playHardModeWarning();
            appendLines({
              tone: 'err',
              text: `%CLI-ERR: Unknown parameter "${tok}". Use algo: round_robin | least_conn | ip_hash`,
            });
            return;
          }
        }
      }

      if (!targetIp) {
        playHardModeWarning();
        appendLines({
          tone: 'warn',
          text: 'Usage: ping -c 4 <ip> <algo> [--burst]   e.g. ping -c 8 198.51.100.10 round_robin --burst',
        });
        return;
      }

      if (!st.hardModePlugged.lb) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: 'ping: connect: LB Core is unplugged on canvas (plug cable in first!)' });
        return;
      }
      if (!st.hardModeWifi) {
        playHardModeWarning();
        appendLines({ tone: 'err', text: 'ping: Network is unreachable (connect Wi-Fi first: wifi connect Bifrost-Net)' });
        return;
      }

      const explicitVmId = TARGET_VM_MAP[targetIp];
      const onlineVms = st.servers.filter(
        (s) => st.hardModePlugged[s.id] && st.hardModeConnected[s.id] && s.status === 'healthy'
      );

      if (explicitVmId) {
        if (!st.hardModePlugged[explicitVmId] || !st.hardModeConnected[explicitVmId]) {
          playHardModeWarning();
          appendLines({
            tone: 'err',
            text: `From 172.16.0.4: Destination Host ${targetIp} Unreachable — plug in & connect ${explicitVmId} first!`,
          });
          return;
        }
      } else if (onlineVms.length === 0) {
        playHardModeWarning();
        appendLines({
          tone: 'err',
          text: `From 172.16.0.4: 503 No healthy plugged+connected backend VMs! Connect dummy-1..3 first.`,
        });
        return;
      }

      if (algoKey) {
        setAlgorithm(algoKey);
      }
      const activeAlgo = algoKey || st.algorithm;

      pingCancelRef.current = false;
      setIsPinging(true);
      appendLines({
        tone: 'info',
        text: `PING ${targetIp} (${count} reqs, algo=${activeAlgo}${isBurst ? ', mode=BURST' : ', mode=NORMAL'})...`,
      });

      const stepMs = isBurst ? 18 : 210;
      const batch = isBurst ? Math.max(1, Math.ceil(count / 40)) : 1;
      let sent = 0;

      while (sent < count && !pingCancelRef.current) {
        const n = Math.min(batch, count - sent);
        for (let k = 0; k < n; k++) {
          simulationEngine.dispatchSingleRequest({ targetServerId: explicitVmId || null });
        }
        sent += n;
        if (!isBurst || sent === count || sent % Math.max(5, Math.ceil(count / 5)) === 0) {
          appendLines({
            tone: 'ok',
            text: `64 bytes from ${explicitVmId || targetIp}: icmp_seq=${sent}/${count} algo=${activeAlgo} ttl=64`,
          });
        }
        if (sent < count) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((r) => setTimeout(r, stepMs));
        }
      }

      setIsPinging(false);
      if (!pingCancelRef.current) {
        playCliSuccess();
        appendLines({
          tone: 'info',
          text: `--- ${targetIp} statistics: ${sent} transmitted, ${sent} received, 0% packet loss ---`,
        });
      }
      return;
    }

    playHardModeWarning();
    appendLines({
      tone: 'err',
      text: `% Unknown command "${cmd}". Type "help" for available NetLab commands.`,
    });
  };

  const handleKeyDown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = inputVal;
      setInputVal('');
      runCommand(val);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (cmdHistory.length === 0) return;
      const next = Math.min(cmdHistory.length - 1, histIdx + 1);
      setHistIdx(next);
      setInputVal(cmdHistory[next] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = histIdx - 1;
      if (next < 0) {
        setHistIdx(-1);
        setInputVal('');
      } else {
        setHistIdx(next);
        setInputVal(cmdHistory[next] || '');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const lower = inputVal.toLowerCase();
      const candidates = [
        'power on all',
        'power off all',
        'wifi scan',
        'wifi connect Bifrost-Net',
        'wifi status',
        'dhcp renew',
        'show interfaces',
        'show arp',
        'show route',
        'show stats',
        'connect all',
        'connect dummy-1',
        'connect dummy-2',
        'connect dummy-3',
        'lb algo least_conn',
        'traceroute 198.51.100.10',
        'curl 198.51.100.10',
        'nslookup lb.bifrost.internal',
        'ping -c 4 198.51.100.10 round_robin',
        'ping -c 16 198.51.100.10 least_conn --burst',
        'help',
      ];
      const match = candidates.find((c) => c.startsWith(lower));
      if (match) setInputVal(match);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      pingCancelRef.current = true;
      setIsPinging(false);
      appendLines({ tone: 'warn', text: '^C' });
    }
  };

  const pluggedCount = Object.values(hardModePlugged).filter(Boolean).length;

  return (
    <div className="bg-[#111216] rounded-b-2xl overflow-hidden select-text">
      {/* Docked Console Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#161922] border-b border-white/[0.08] select-none">
        <div className="flex items-center gap-2 min-w-0">
          <Ghost size={13} className="text-rose-400 shrink-0" />
          <span className="font-mono text-[10.5px] font-semibold text-neutral-100 truncate">
            NetLab CLI · {activeTab.label}
          </span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[9.5px] text-amber-300">
            <Plug size={10} />
            {pluggedCount}/4
          </span>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9.5px] ${
              hardModeWifi ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
            }`}
          >
            <Wifi size={10} />
            {hardModeWifi ? 'WiFi' : 'Off'}
          </span>
        </div>

        {/* Node Context Switcher + Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 overflow-x-auto">
            {NODE_TABS.map((tab) => {
              const isSelected = tab.id === terminalTarget;
              const isReady =
                tab.id === 'client'
                  ? hardModeWifi
                  : Boolean(hardModePlugged[tab.id] && (tab.id === 'lb' ? hardModeWifi : hardModeConnected[tab.id]));
              const isPlugged = tab.id === 'client' ? hardModeWifi : Boolean(hardModePlugged[tab.id]);
              const dotColor = isReady
                ? 'bg-emerald-400'
                : isPlugged
                ? 'bg-amber-400'
                : 'bg-rose-500';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHardModeTerminal(true, tab.id)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? 'bg-white/[0.14] text-white font-semibold'
                      : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.05]'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowHints((v) => !v)}
            title="Toggle command syntax hints"
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors ${
              showHints ? 'bg-sky-500/25 text-sky-300' : 'bg-white/[0.06] text-neutral-400 hover:text-white'
            }`}
          >
            ?
          </button>
          <button
            type="button"
            onClick={() => setLines([])}
            className="inline-flex items-center gap-1 text-[10.5px] font-mono text-neutral-400 hover:text-white cursor-pointer"
          >
            <Trash size={11} />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => onHide?.()}
            className="text-[10.5px] font-mono text-neutral-400 hover:text-white cursor-pointer"
          >
            Hide
          </button>
        </div>
      </div>

      {showHints && (
        <div className="px-3 py-2 bg-sky-950/50 border-b border-sky-500/25 font-mono text-[10px] text-sky-200 flex flex-wrap gap-x-4 gap-y-1">
          <span>1. Click POWER SUPPLY or <strong className="text-white">power on all</strong></span>
          <span>2. <strong className="text-white">wifi scan</strong> &rarr; <strong className="text-white">wifi connect Bifrost-Net</strong></span>
          <span>3. <strong className="text-white">connect all</strong></span>
          <span>4. <strong className="text-white">ping -c 8 198.51.100.10 round_robin --burst</strong></span>
        </div>
      )}

      {/* Output Scrollback */}
      <div
        ref={scrollRef}
        data-lenis-prevent
        className="max-h-44 overflow-y-auto px-3 py-2 font-mono text-[10.5px] leading-relaxed space-y-0.5"
      >
        {lines.map((line) => (
          <div
            key={line.id}
            className={
              line.tone === 'prompt'
                ? 'text-white font-semibold'
                : line.tone === 'ok'
                ? 'text-emerald-400'
                : line.tone === 'warn'
                ? 'text-amber-300'
                : line.tone === 'err'
                ? 'text-rose-400'
                : line.tone === 'info'
                ? 'text-sky-300'
                : 'text-neutral-400'
            }
          >
            {line.text}
          </div>
        ))}
      </div>

      {/* Prompt Input */}
      <div className="flex items-center gap-2 px-3 py-2 bg-[#090B0E] border-t border-white/[0.08] font-mono text-[11px]">
        <TerminalSquare size={13} className="text-emerald-400 shrink-0" />
        <span className="text-emerald-400 font-semibold shrink-0">{promptPrefix}</span>
        <input
          ref={inputRef}
          type="text"
          value={inputVal}
          disabled={isPinging}
          onChange={(e) => setInputVal(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={isPinging ? 'Transmitting (Ctrl+C to stop)...' : 'Type command (Tab completes, "help")...'}
          className="flex-1 min-w-0 bg-transparent text-white placeholder:text-neutral-600 focus:outline-none"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
    </div>
  );
}
