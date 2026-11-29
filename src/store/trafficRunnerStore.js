import { create } from 'zustand';
import { simulationEngine } from '../simulation/engine';
import { useSimulationStore } from './simulationStore';

const createEmptyBucket = () => ({
  dispatchLogs: [],
  progress: { completed: 0, total: 0, ok: 0, fail: 0 },
});

const getBucketKey = (st) => {
  if (!st || st.clusterMode === 'live') return 'live';
  return st.hardMode ? 'hard' : 'dummy';
};

// Module-level handles so active traffic tasks keep running across page navigation
let activeAbortCtrl = null;
let pendingLogs = [];
let pendingProgress = null;
let flushTimer = null;

function flushRunnerUpdates() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const hasLogs = pendingLogs.length > 0;
  const hasProgress = pendingProgress !== null;
  if (!hasLogs && !hasProgress) return;

  const queuedLogs = hasLogs ? pendingLogs : [];
  const nextProgressItem = hasProgress ? pendingProgress : null;
  pendingLogs = [];
  pendingProgress = null;

  useTrafficRunnerStore.setState((state) => {
    const nextBuckets = { ...state.buckets };

    for (const item of queuedLogs) {
      const b = item.bucket;
      const prevBucket = nextBuckets[b] || createEmptyBucket();
      nextBuckets[b] = {
        ...prevBucket,
        dispatchLogs: [...prevBucket.dispatchLogs, item.entry].slice(-80),
      };
    }

    if (nextProgressItem) {
      const b = nextProgressItem.bucket;
      const prevBucket = nextBuckets[b] || createEmptyBucket();
      nextBuckets[b] = {
        ...prevBucket,
        progress: nextProgressItem.progress,
      };
    }

    const active = nextBuckets[state.activeBucket] || createEmptyBucket();
    return {
      buckets: nextBuckets,
      dispatchLogs: active.dispatchLogs,
      progress: active.progress,
    };
  });
}

function scheduleRunnerFlush() {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(flushRunnerUpdates, 32);
}

const initialBucket = getBucketKey(useSimulationStore.getState());

export const useTrafficRunnerStore = create((set, get) => ({
  activeBucket: initialBucket,
  buckets: {
    live: createEmptyBucket(),
    dummy: createEmptyBucket(),
    hard: createEmptyBucket(),
  },
  reqCount: 30,
  streamRate: 5,
  concurrency: 20,
  delaySec: 0,
  noLbTarget: 'random',
  activeTask: null,
  sendingSingle: false,
  scenarioBanner: null,
  progress: { completed: 0, total: 0, ok: 0, fail: 0 },
  dispatchLogs: [],
  showLogs: false,

  setReqCount: (reqCount) => set({ reqCount }),
  setStreamRate: (streamRate) => set({ streamRate }),
  setConcurrency: (concurrency) => set({ concurrency }),
  setDelaySec: (delaySec) => set({ delaySec }),
  setNoLbTarget: (noLbTarget) => set({ noLbTarget }),
  setSendingSingle: (sendingSingle) => set({ sendingSingle }),
  setScenarioBanner: (scenarioBanner) => set({ scenarioBanner }),
  setShowLogs: (value) =>
    set((state) => ({
      showLogs: typeof value === 'function' ? value(state.showLogs) : Boolean(value),
    })),

  setActiveBucket: (nextBucket) => {
    if (!nextBucket || nextBucket === get().activeBucket) return;
    get().stopActiveTask();
    pendingLogs = [];
    pendingProgress = null;
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    set((state) => {
      const target = state.buckets[nextBucket] || createEmptyBucket();
      return {
        activeBucket: nextBucket,
        dispatchLogs: target.dispatchLogs,
        progress: target.progress,
      };
    });
  },

  appendLog: (entry, bucketOverride = null) => {
    const bucket = bucketOverride || getBucketKey(useSimulationStore.getState());
    pendingLogs.push({ bucket, entry });
    if (pendingLogs.length > 80) {
      pendingLogs = pendingLogs.slice(-80);
    }
    scheduleRunnerFlush();
  },

  queueProgress: (next, bucketOverride = null) => {
    const bucket = bucketOverride || getBucketKey(useSimulationStore.getState());
    pendingProgress = { bucket, progress: next };
    scheduleRunnerFlush();
  },

  clearConsole: () => {
    const activeBucket = get().activeBucket;
    pendingLogs = pendingLogs.filter((item) => item.bucket !== activeBucket);
    if (pendingProgress?.bucket === activeBucket) pendingProgress = null;
    if (flushTimer !== null && pendingLogs.length === 0 && !pendingProgress) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const isTaskRunning = Boolean(get().activeTask);
    if (!isTaskRunning) {
      simulationEngine.startFreshRun({ fetchRemoteBaseline: activeBucket === 'live' }).catch(() => {});
    }
    set((state) => {
      const prevBucket = state.buckets[activeBucket] || createEmptyBucket();
      const clearedBucket = {
        dispatchLogs: [],
        progress: isTaskRunning ? prevBucket.progress : { completed: 0, total: 0, ok: 0, fail: 0 },
      };
      return {
        buckets: { ...state.buckets, [activeBucket]: clearedBucket },
        dispatchLogs: clearedBucket.dispatchLogs,
        progress: clearedBucket.progress,
      };
    });
  },

  stopActiveTask: () => {
    activeAbortCtrl?.abort();
    activeAbortCtrl = null;
    set({ activeTask: null, scenarioBanner: null });
  },

  startTask: (taskName, runner, { openConsole = false } = {}) => {
    get().stopActiveTask();
    const taskBucket = getBucketKey(useSimulationStore.getState());
    pendingLogs = pendingLogs.filter((item) => item.bucket !== taskBucket);
    if (pendingProgress?.bucket === taskBucket) pendingProgress = null;
    const ctrl = new AbortController();
    activeAbortCtrl = ctrl;

    set((state) => {
      const zeroProgress = { completed: 0, total: 0, ok: 0, fail: 0 };
      const prevBucket = state.buckets[taskBucket] || createEmptyBucket();
      return {
        activeTask: taskName,
        showLogs: openConsole ? true : state.showLogs,
        progress: zeroProgress,
        buckets: {
          ...state.buckets,
          [taskBucket]: { ...prevBucket, progress: zeroProgress },
        },
      };
    });

    const appendTaskLog = (entry) => get().appendLog(entry, taskBucket);
    const queueTaskProgress = (next) => get().queueProgress(next, taskBucket);

    Promise.resolve()
      .then(async () => {
        await simulationEngine.startFreshRun({ fetchRemoteBaseline: taskBucket === 'live' });
        if (ctrl.signal.aborted) return;
        await runner(ctrl.signal, appendTaskLog, queueTaskProgress);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          appendTaskLog({
            id: `err-${Date.now()}`,
            level: 'error',
            text: `Task error: ${err?.message || 'Unexpected error'}`,
          });
        }
      })
      .finally(() => {
        flushRunnerUpdates();
        if (activeAbortCtrl === ctrl) {
          activeAbortCtrl = null;
          set({ activeTask: null });
        }
      });
  },
}));

// Keep runner console logs strictly isolated whenever clusterMode or hardMode changes
useSimulationStore.subscribe((state) => {
  const nextBucket = getBucketKey(state);
  if (useTrafficRunnerStore.getState().activeBucket !== nextBucket) {
    useTrafficRunnerStore.getState().setActiveBucket(nextBucket);
  }
});
