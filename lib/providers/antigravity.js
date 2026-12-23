const { readJson, exists } = require("../paths");
const { parseTime } = require("../time");
const { quotaNumber, percentFromFraction, isUnstartedResetSentinel, quotaReading, ensureGeminiDetection } = require("../antigravity-quota");
const {
  antigravitySettingsPath,
  snapshotPath,
  ensureBridgeInstalled,
} = require("../antigravity-bridge");
const { fetchLiveUsage } = require("../antigravity-cli");

const ID = "antigravity";
const NAME = "Antigravity";
const BRAND = "#7c6cff";
const STALE_AFTER_MS = 15 * 60 * 1000;

function bucketLabel(id) {
  const key = String(id || "").toLowerCase();
  const labels = {
    "gemini-5h": "Gemini 5시간 한도",
    "gemini-weekly": "Gemini 주간 한도",
    "3p-5h": "Claude/GPT 5시간 한도",
    "3p-weekly": "Claude/GPT 주간 한도",
  };
  if (labels[key]) return labels[key];
  const model = key.match(/^gemini-(.+)-(5h|weekly)$/);
  if (model) {
    const slug = model[1].replace(/-wtu$/, "");
    const modelName = slug === "argon" || slug === "4-argon"
      ? "Gemini 4 Argon"
      : "Gemini " + slug.split("-").map((part) =>
        /^[0-9]+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)
      ).join(" ");
    return modelName + (model[2] === "5h" ? " 5시간 한도" : " 주간 한도");
  }
  return String(id || "Quota");
}

function isEmptyAnonymousAccount(account) {
  if (!account || typeof account !== "object") return true;
  const label = String(account.label || "").trim();
  const hasIdentity = Boolean(account.email || account.login || (label && label !== "Google account"));
  const hasPlan = Boolean(account.plan);
  const hasQuota = Boolean(account.quota && typeof account.quota === "object" && Object.keys(account.quota).length > 0);
  return !hasIdentity && !hasPlan && !hasQuota;
}

function resetAtFor(raw, observedAt) {
  if (isUnstartedResetSentinel(raw && raw.reset_time)) return null;
  const direct = parseTime(raw && raw.reset_time);
  if (direct) return direct;
  const seconds = quotaNumber(raw && raw.reset_in_seconds);
  const observed = parseTime(observedAt);
  if (seconds != null && seconds > 0 && observed) return observed + seconds * 1000;
  return null;
}

function windowsForAccount(account, now = Date.now()) {
  const quota = account && account.quota && typeof account.quota === "object" ? account.quota : {};
  const accountLabel = account.label || "Google account";
  const observed = parseTime(account && account.observedAt);
  const stale = !observed || now - observed > STALE_AFTER_MS || observed > now + 60_000;
  const rows = Object.entries(quota)
    .filter(([, raw]) => !(raw && raw.disabled))
    .map(([id, raw]) => {
      const remainingPct = stale ? null : percentFromFraction(raw && raw.remaining_fraction);
      return {
        id: `${account.id || "account"}-${id}`,
        label: `${accountLabel} · ${bucketLabel(id)}`,
        ...quotaReading(remainingPct, resetAtFor(raw, account.observedAt), now, {
          unstartedFull: !stale && isUnstartedResetSentinel(raw && raw.reset_time),
        }),
        accountId: account.id || null,
        source: "antigravity-statusline",
      };
    })
    .filter(Boolean);
  return ensureGeminiDetection(rows, "antigravity-statusline", account);
}

function tightest(windows) {
  return [...windows]
    .filter((win) => win.remainingPct != null)
    .sort((a, b) => a.remainingPct - b.remainingPct || (a.resetAt || Infinity) - (b.resetAt || Infinity))[0] || null;
}

function aiCreditsSetting() {
  const settings = readJson(antigravitySettingsPath()) || {};
  if (settings.useG1Credits === true) return "사용";
  if (settings.useG1Credits === false) return "미사용";
  return null;
}

function snapshotContext() {
  const file = snapshotPath();
  if (!exists(file)) {
    return {
      hasSnapshot: false,
      orderedAccounts: [],
      activeId: null,
      activeAccount: null,
      windows: [],
      plan: null,
      stale: true,
    };
  }

  const snapshot = readJson(file);
  const rawAccounts = snapshot && Array.isArray(snapshot.accounts) ? snapshot.accounts : [];
  const accounts = rawAccounts.filter((account) => !isEmptyAnonymousAccount(account));
  const activeId = snapshot && snapshot.activeAccountId ? snapshot.activeAccountId : null;
  const orderedAccounts = [...accounts].sort((a, b) => {
    if (a.id === activeId && b.id !== activeId) return -1;
    if (b.id === activeId && a.id !== activeId) return 1;
    return (parseTime(b.observedAt) || 0) - (parseTime(a.observedAt) || 0);
  });
  const activeAccount = orderedAccounts.find((account) => account.id === activeId) || orderedAccounts[0] || null;
  const observedAt = parseTime(activeAccount && activeAccount.observedAt);
  const now = Date.now();
  const windows = orderedAccounts.flatMap((account) => windowsForAccount(account, now));

  return {
    hasSnapshot: orderedAccounts.length > 0,
    orderedAccounts,
    activeId: activeAccount ? activeAccount.id || null : null,
    activeAccount,
    windows,
    plan: activeAccount && activeAccount.plan ? activeAccount.plan : null,
    stale: !observedAt || now - observedAt > STALE_AFTER_MS,
  };
}

function buildExtras(context, live) {
  const extras = [];
  if (context.orderedAccounts.length) extras.push({ label: "Google 계정", value: `${context.orderedAccounts.length}개` });
  const credits = aiCreditsSetting();
  if (credits) extras.push({ label: "AI Credits", value: credits });
  if (live && live.ok) extras.push({ label: "Quota 갱신", value: live.windows.some((win) => win.remainingPct != null) ? "자동" : "감지 안 됨" });
  return extras;
}

function missingHint(live, bridge) {
  if (live && live.reason === "cli-too-old") return live.hint;
  if (live && live.reason === "usage-command-timeout") {
    return "Antigravity CLI 응답 시간이 초과되었습니다. 다음 주기에 자동으로 다시 조회합니다.";
  }
  if (live && live.reason === "usage-command-failed") {
    return "Antigravity 로그인 세션을 사용할 수 없습니다. agy에서 한 번 로그인한 뒤 다시 새로고침하세요.";
  }
  if (live && live.reason === "usage-empty") {
    return "Antigravity CLI에서 사용량 정보를 받지 못했습니다. agy 로그인 상태를 확인한 뒤 다시 새로고침하세요.";
  }
  if (live && live.reason === "cli-missing") {
    return "Antigravity CLI(agy)를 찾지 못했습니다. 설정에서 agy CLI를 설치한 뒤 다시 새로고침하세요.";
  }
  return (bridge && bridge.hint) || "Antigravity CLI에 로그인한 뒤 다시 새로고침하세요.";
}

function buildUsageResult(live, context, bridge, hasLocalConfig = false) {
  if (live && live.ok && Array.isArray(live.windows) && live.windows.length) {
    const windows = ensureGeminiDetection(live.windows, "agy-print-usage");
    const primary = tightest(windows);
    return {
      id: ID,
      name: NAME,
      brand: BRAND,
      status: "ok",
      plan: context.plan,
      remainingPct: primary ? primary.remainingPct : null,
      usedPct: primary ? primary.usedPct : null,
      resetAt: primary ? primary.resetAt : null,
      windows,
      usageUnavailable: !primary,
      extras: buildExtras(context, live),
      stale: false,
    };
  }

  if (context.hasSnapshot) {
    const activeWindows = context.windows.filter((win) => !context.activeId || win.accountId === context.activeId);
    const primary = tightest(activeWindows.length ? activeWindows : context.windows);
    const extras = buildExtras(context, live);
    if (live && live.reason === "cli-too-old") extras.push({ label: "자동 갱신", value: "agy 1.1.11+ 필요" });

    // Only present a status-line snapshot as healthy when it still carries
    // fresh, confirmed quota numbers. A stale/empty snapshot must never hide
    // a missing agy CLI or live auth error behind dead "감지 안 됨" rows.
    if (primary && !context.stale) {
      return {
        id: ID,
        name: NAME,
        brand: BRAND,
        status: "ok",
        plan: context.plan,
        remainingPct: primary.remainingPct,
        usedPct: primary.usedPct,
        resetAt: primary.resetAt,
        windows: context.windows,
        usageUnavailable: false,
        extras,
        stale: false,
      };
    }
  }

  const cliMissing = live && live.reason === "cli-missing";
  const previouslyConfigured = Boolean(context.hasSnapshot || hasLocalConfig);
  if (cliMissing && !previouslyConfigured) {
    return {
      id: ID,
      name: NAME,
      brand: BRAND,
      status: "missing",
      cliMissing: true,
      hint: missingHint(live, bridge),
    };
  }

  return {
    id: ID,
    name: NAME,
    brand: BRAND,
    status: "error",
    cliMissing: Boolean(cliMissing),
    plan: context.plan,
    error: cliMissing ? "Antigravity CLI(agy) 없음" : "사용량 감지 안 됨",
    usageUnavailable: true,
    remainingPct: null,
    usedPct: null,
    windows: ensureGeminiDetection([], "agy-print-usage"),
    extras: buildExtras(context, live),
    hint: missingHint(live, bridge),
  };
}

async function fetchUsage() {
  const bridge = ensureBridgeInstalled();
  const [live, context] = await Promise.all([
    fetchLiveUsage(),
    Promise.resolve(snapshotContext()),
  ]);
  return buildUsageResult(live, context, bridge, exists(antigravitySettingsPath()));
}

module.exports = {
  id: ID,
  fetchUsage,
  buildUsageResult,
  isEmptyAnonymousAccount,
  bucketLabel,
  windowsForAccount,
  tightest,
  snapshotContext,
};
