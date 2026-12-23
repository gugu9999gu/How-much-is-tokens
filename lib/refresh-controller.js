const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 20_000;
const DEFAULT_CYCLE_TIMEOUT_MS = 55_000;
const DEFAULT_RESUME_DELAY_MS = 2_500;
const DEFAULT_RESUME_STALE_MS = 5_000;

function positiveMs(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : fallback;
}

function intervalMsFromSettings(settings, minIntervalMs, defaultIntervalMs) {
  const rawSeconds = Number(settings && settings.refreshSeconds);
  const seconds = Number.isFinite(rawSeconds) && rawSeconds > 0
    ? rawSeconds
    : defaultIntervalMs / 1000;
  return Math.max(minIntervalMs, Math.round(seconds * 1000));
}

function createRefreshController(options = {}) {
  const loadSettings = typeof options.loadSettings === "function" ? options.loadSettings : () => ({});
  const runFetch = options.runFetch;
  const onSuccess = typeof options.onSuccess === "function" ? options.onSuccess : () => {};
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const setTimeoutImpl = options.setTimeoutImpl || setTimeout;
  const clearTimeoutImpl = options.clearTimeoutImpl || clearTimeout;
  const minIntervalMs = positiveMs(options.minIntervalMs, MIN_INTERVAL_MS);
  const defaultIntervalMs = positiveMs(options.defaultIntervalMs, DEFAULT_INTERVAL_MS);
  const cycleTimeoutMs = positiveMs(options.cycleTimeoutMs, DEFAULT_CYCLE_TIMEOUT_MS);
  const resumeDelayMs = positiveMs(options.resumeDelayMs, DEFAULT_RESUME_DELAY_MS);
  const resumeStaleMs = positiveMs(options.resumeStaleMs, DEFAULT_RESUME_STALE_MS);

  let stopped = false;
  let nextCycleId = 0;
  let activeCycle = null;
  let nextTimer = null;
  let resumeTimer = null;
  let pendingForce = false;
  let lastCompletedAt = 0;
  const stats = {
    started: 0,
    succeeded: 0,
    failed: 0,
    timeouts: 0,
    recoveredStalls: 0,
  };

  function clearNextTimer() {
    if (!nextTimer) return;
    clearTimeoutImpl(nextTimer);
    nextTimer = null;
  }

  function clearResumeTimer() {
    if (!resumeTimer) return;
    clearTimeoutImpl(resumeTimer);
    resumeTimer = null;
  }

  function safeLoadSettings() {
    try {
      return loadSettings() || {};
    } catch {
      return {};
    }
  }

  function currentIntervalMs() {
    return intervalMsFromSettings(safeLoadSettings(), minIntervalMs, defaultIntervalMs);
  }

  function scheduleNext(delayOverrideMs = null, options = {}) {
    if (stopped) return;
    clearNextTimer();
    const delayMs = delayOverrideMs != null
      ? Math.max(0, Math.round(Number(delayOverrideMs) || 0))
      : currentIntervalMs();
    const force = options.force === true;
    const reason = options.reason || (force ? "queued-force" : "interval");
    nextTimer = setTimeoutImpl(() => {
      nextTimer = null;
      if (stopped) return;
      refresh(force, { reason }).catch(() => {});
    }, delayMs);
    if (nextTimer && typeof nextTimer.unref === "function") nextTimer.unref();
  }

  function abandonActiveCycle(countRecovery = true) {
    if (!activeCycle) return false;
    activeCycle.abandoned = true;
    if (activeCycle.watchdogTimer) {
      clearTimeoutImpl(activeCycle.watchdogTimer);
      activeCycle.watchdogTimer = null;
    }
    if (typeof activeCycle.resolveAbandoned === "function") {
      activeCycle.resolveAbandoned({ ok: false, abandoned: true });
    }
    activeCycle = null;
    if (countRecovery) stats.recoveredStalls += 1;
    return true;
  }

  function refresh(force = false, meta = {}) {
    if (stopped) return Promise.resolve({ ok: false, stopped: true });

    if (activeCycle) {
      const elapsed = Math.max(0, now() - activeCycle.startedAt);
      if (elapsed >= cycleTimeoutMs) {
        abandonActiveCycle(true);
      } else {
        if (force) pendingForce = true;
        return activeCycle.promise;
      }
    }

    clearNextTimer();
    const cycleId = ++nextCycleId;
    const startedAt = now();
    const settings = safeLoadSettings();
    stats.started += 1;

    const cycle = {
      id: cycleId,
      startedAt,
      force: !!force,
      reason: meta.reason || (force ? "manual" : "scheduled"),
      abandoned: false,
      watchdogTimer: null,
      resolveAbandoned: null,
      promise: null,
    };

    const isCurrent = () => !stopped && !cycle.abandoned && activeCycle && activeCycle.id === cycleId;

    const finishCycle = () => {
      if (cycle.watchdogTimer) {
        clearTimeoutImpl(cycle.watchdogTimer);
        cycle.watchdogTimer = null;
      }
      if (activeCycle && activeCycle.id === cycleId) {
        activeCycle = null;
      }
      if (stopped) return;
      if (pendingForce) {
        pendingForce = false;
        scheduleNext(0, { force: true, reason: "queued-force" });
        return;
      }
      scheduleNext();
    };

    cycle.promise = new Promise((resolve) => {
      let settled = false;
      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };
      cycle.resolveAbandoned = settle;

      cycle.watchdogTimer = setTimeoutImpl(() => {
        cycle.watchdogTimer = null;
        if (!isCurrent()) return;
        cycle.abandoned = true;
        stats.timeouts += 1;
        const timeoutErr = new Error("사용량 조회 시간이 초과되어 다음 주기에 다시 시도합니다.");
        timeoutErr.code = "REFRESH_TIMEOUT";
        try {
          onError(timeoutErr, safeLoadSettings(), {
            force: cycle.force,
            cycleId,
            reason: cycle.reason,
            timedOut: true,
          });
        } catch {}
        finishCycle();
        settle({ ok: false, timedOut: true, cycleId });
      }, cycleTimeoutMs);

      Promise.resolve()
        .then(() => runFetch(settings, { force: cycle.force, cycleId, reason: cycle.reason }))
        .then((result) => {
          if (!isCurrent()) return;
          lastCompletedAt = now();
          stats.succeeded += 1;
          try {
            onSuccess(result, settings, {
              force: cycle.force,
              cycleId,
              reason: cycle.reason,
            });
          } catch {}
          finishCycle();
          settle({ ok: true, cycleId, result });
        })
        .catch((err) => {
          if (!isCurrent()) return;
          stats.failed += 1;
          try {
            onError(err, safeLoadSettings(), {
              force: cycle.force,
              cycleId,
              reason: cycle.reason,
              timedOut: false,
            });
          } catch {}
          finishCycle();
          settle({ ok: false, cycleId, error: err });
        });
    });

    activeCycle = cycle;
    return cycle.promise;
  }

  function schedule() {
    if (stopped) return;
    if (activeCycle) {
      const elapsed = Math.max(0, now() - activeCycle.startedAt);
      if (elapsed >= cycleTimeoutMs) {
        abandonActiveCycle(true);
        scheduleNext(0);
      }
      return;
    }
    scheduleNext();
  }

  function onSystemResume(delayOverrideMs = null) {
    if (stopped) return;
    if (activeCycle && now() - activeCycle.startedAt >= resumeStaleMs) {
      abandonActiveCycle(true);
    }
    clearNextTimer();
    clearResumeTimer();
    const delay = delayOverrideMs == null ? resumeDelayMs : Math.max(0, Math.round(Number(delayOverrideMs) || 0));
    resumeTimer = setTimeoutImpl(() => {
      resumeTimer = null;
      if (stopped) return;
      refresh(false, { reason: "power-resume" }).catch(() => {});
    }, delay);
    if (resumeTimer && typeof resumeTimer.unref === "function") resumeTimer.unref();
  }

  function onScreenUnlock() {
    if (stopped) return;
    if (activeCycle) {
      if (now() - activeCycle.startedAt >= cycleTimeoutMs) {
        abandonActiveCycle(true);
      } else {
        return;
      }
    }
    if (!lastCompletedAt || now() - lastCompletedAt >= currentIntervalMs()) {
      refresh(false, { reason: "screen-unlock" }).catch(() => {});
    }
  }

  function stop() {
    stopped = true;
    pendingForce = false;
    clearNextTimer();
    clearResumeTimer();
    abandonActiveCycle(false);
  }

  function getState() {
    return {
      stopped,
      fetching: !!activeCycle,
      activeCycleId: activeCycle ? activeCycle.id : null,
      activeStartedAt: activeCycle ? activeCycle.startedAt : null,
      pendingForce,
      lastCompletedAt,
      stats: { ...stats },
    };
  }

  return {
    refresh,
    schedule,
    onSystemResume,
    onScreenUnlock,
    stop,
    getState,
  };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  MIN_INTERVAL_MS,
  DEFAULT_CYCLE_TIMEOUT_MS,
  DEFAULT_RESUME_DELAY_MS,
  DEFAULT_RESUME_STALE_MS,
  intervalMsFromSettings,
  createRefreshController,
};
