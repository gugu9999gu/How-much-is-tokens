const DEFAULT_TIMEOUT_MS = 12000;

function cancelBodyQuietly(res) {
  try {
    const cancel = res && res.body && typeof res.body.cancel === "function" ? res.body.cancel() : null;
    if (cancel && typeof cancel.catch === "function") cancel.catch(() => {});
  } catch {}
}

function requestJson(url, { method = "GET", headers = {}, body, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl } = {}) {
  const deadlineMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Math.max(1, Math.round(Number(timeoutMs)))
    : DEFAULT_TIMEOUT_MS;
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : fetch;
  const controller = new AbortController();

  return new Promise((resolve) => {
    let settled = false;
    let responseRef = null;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };

    // Hard deadline race: Undici in Node 22/Electron 37 can occasionally leave
    // fetch() or res.text() forever-pending when AbortController.abort() races
    // with response header arrival or body streaming. Always settle locally.
    const timer = setTimeout(() => {
      try { controller.abort(); } catch {}
      cancelBodyQuietly(responseRef);
      finish({
        ok: false,
        status: 0,
        json: null,
        text: "",
        error: "요청 시간 초과",
      });
    }, deadlineMs);

    (async () => {
      const init = { method, headers, signal: controller.signal };
      if (body != null) {
        init.body = typeof body === "string" || body instanceof URLSearchParams ? body : JSON.stringify(body);
      }
      const res = await fetchFn(url, init);
      responseRef = res;
      if (settled) {
        cancelBodyQuietly(res);
        return;
      }
      const text = await res.text();
      if (settled) return;
      let json = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      finish({ ok: res.ok, status: res.status, json, text });
    })().catch((err) => {
      const aborted = Boolean(controller.signal.aborted || (err && err.name === "AbortError"));
      finish({
        ok: false,
        status: 0,
        json: null,
        text: "",
        error: aborted ? "요청 시간 초과" : (err && err.message) || String(err),
      });
    });
  });
}

function pick(obj, ...keys) {
  for (const key of keys) {
    if (obj && obj[key] != null && obj[key] !== "") return obj[key];
  }
  return undefined;
}

function num(value) {
  if (value == null || value === "") return null;
  if (typeof value === "object" && value.val != null) return num(value.val);
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampPct(value) {
  const n = num(value);
  if (n == null) return null;
  return Math.max(0, Math.min(100, n));
}

module.exports = { requestJson, pick, num, clampPct };
