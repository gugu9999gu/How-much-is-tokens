// Keep missing data distinct from a measured zero or full quota.
function quotaNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function percentFromFraction(value) {
  const n = quotaNumber(value);
  if (n == null || n < 0 || n > 1) return null;
  return n === 1 ? 100 : Math.min(99.999999, Math.round(n * 100 * 1e6) / 1e6);
}

function quotaReading(value, resetAt, now = Date.now()) {
  const pct = quotaNumber(value);
  const reset = quotaNumber(resetAt);
  // Some quota sources emit an unverified 100% placeholder when the model
  // quota is unavailable. Require a future reset to corroborate a full reading.
  // Never use a previous, already-ended quota window as a current reading.
  if (pct == null || pct < 0 || pct > 100 ||
      (reset != null && reset <= now) ||
      (pct === 100 && (reset == null || reset <= now))) {
    return { remainingPct: null, usedPct: null, resetAt: null, quotaUnavailable: true };
  }
  return { remainingPct: pct, usedPct: Math.round((100 - pct) * 1e6) / 1e6, resetAt: reset };
}

function unknownWindow(id, label, source, extra = {}) {
  return { ...extra, id, label, source, remainingPct: null, usedPct: null, resetAt: null, quotaUnavailable: true };
}

function ensureGeminiDetection(windows, source, account = null) {
  const rows = Array.isArray(windows) ? windows : [];
  // Do not guess the missing model's exact quota period or entitlement.
  if (rows.some((row) => /gemini/i.test(String(row.id || "") + " " + String(row.label || "")))) return rows;
  return [...rows, unknownWindow(
    account ? String(account.id || "account") + "-gemini-undetected" : "gemini-undetected",
    account ? String(account.label || "Google account") + " · Gemini 한도" : "Gemini 한도",
    source, account ? { accountId: account.id || null } : {}
  )];
}

module.exports = { quotaNumber, percentFromFraction, quotaReading, unknownWindow, ensureGeminiDetection };
