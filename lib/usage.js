const claude = require("./providers/claude");
const codex = require("./providers/codex");
const cursor = require("./providers/cursor");
const copilot = require("./providers/copilot");
const grok = require("./providers/grok");
const grokbot = require("./providers/grokbot");
const antigravity = require("./providers/antigravity");
const openrouter = require("./providers/openrouter");
const { API_PROVIDERS, apiProviderMeta } = require("./api-providers/registry");
const { applyUsageFallback } = require("./usage-cache");
const { activeAccountProfiles, profileInstanceKey, rememberManagedAccountIdentities } = require("./account-profiles");
const { activeOpenRouterProfiles, rememberOpenRouterAccountIds } = require("./openrouter-profiles");
const {
  activeMediaProviderProfiles,
  mediaProfileInstanceKey,
  officialMcpFor,
} = require("./media-provider-profiles");
const { fetchMediaMcpUsage } = require("./media-mcp-client");
const { derivedRoutingRemainingPct } = require("./account-router");
const { withPlanRenewal } = require("./plan-access");
const { combineUnifiedSubscription } = require("./unified-subscription");
const { resolveLocalAccountIdentity } = require("./account-display-identity");
const { dedupeManagedAccountRows } = require("./account-dedupe");
const { listManagedUsageRows } = require("./antigravity-account-manager");

const PROVIDERS = [claude, cursor, grokbot, codex, copilot, grok, antigravity, openrouter, ...API_PROVIDERS];
const DEFAULT_PROVIDER_TIMEOUT_MS = 40_000;
const DEFAULT_AGM_TIMEOUT_MS = 25_000;

function settleWithTimeout(promise, timeoutMs, fallbackFactory) {
  const deadlineMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Math.max(1, Math.round(Number(timeoutMs)))
    : DEFAULT_PROVIDER_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallbackFactory());
    }, deadlineMs);
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function providerTimeoutResult(provider) {
  if (provider && provider.id === "antigravity") {
    return {
      id: provider.id,
      name: "Antigravity",
      brand: provider.brand,
      status: "error",
      error: "사용량 감지 안 됨",
      usageUnavailable: true,
    };
  }
  return {
    id: provider.id,
    name: provider.name || provider.id,
    brand: provider.brand,
    status: "error",
    error: "조회 시간 초과",
  };
}

const PROVIDER_META = {
  codex: { vendor: "OpenAI", vendorOrder: 10, serviceOrder: 10 },
  claude: { vendor: "Anthropic", vendorOrder: 20, serviceOrder: 10 },
  antigravity: { vendor: "Google", vendorOrder: 30, serviceOrder: 10 },
  grok: { vendor: "xAI", vendorOrder: 40, serviceOrder: 10 },
  grokbot: { vendor: "xAI", vendorOrder: 40, serviceOrder: 20 },
  "x-subscription": { vendor: "xAI", vendorOrder: 40, serviceOrder: 15 },
  cursor: { vendor: "Cursor", vendorOrder: 50, serviceOrder: 10 },
  copilot: { vendor: "GitHub", vendorOrder: 60, serviceOrder: 10 },
  openrouter: { vendor: "API 공급자", vendorOrder: 70, serviceOrder: 10 },
  ...apiProviderMeta(),
};

function providerMeta(id) {
  return PROVIDER_META[id] || { vendor: "기타", vendorOrder: 999, serviceOrder: 999 };
}

function decorateProvider(provider, result) {
  return withPlanRenewal({ ...result, ...providerMeta(provider.id) });
}

function sortProviders(providers) {
  return [...providers].sort((a, b) =>
    (a.vendorOrder ?? 999) - (b.vendorOrder ?? 999) ||
    (a.serviceOrder ?? 999) - (b.serviceOrder ?? 999) ||
    (a.accountOrder ?? 0) - (b.accountOrder ?? 0) ||
    String(a.name || a.id || "").localeCompare(String(b.name || b.id || "")),
  );
}

function disabledDefaultProviders(settings = {}) {
  return new Set((Array.isArray(settings.disabledCredentialProviders) ? settings.disabledCredentialProviders : [])
    .map((id) => String(id || "").toLowerCase()));
}

function defaultProviderDisabled(settings, providerId) {
  const disabled = disabledDefaultProviders(settings);
  const id = String(providerId || "").toLowerCase();
  if (disabled.has(id)) return true;
  return id === "grokbot" && disabled.has("cursor");
}

function withAccountContext(result, profile, defaultLabel, accountOrder) {
  const next = { ...(result || {}) };
  if (profile) {
    const instanceKey = profileInstanceKey(profile);
    next.profileId = profile.id || next.profileId || null;
    next.providerId = next.providerId || profile.providerId || next.id;
    next.accountLabel = profile.label || next.accountLabel;
    next.instanceKey = instanceKey || next.instanceKey;
    if (instanceKey) next.id = instanceKey;
  } else if (defaultLabel && !next.accountLabel) {
    next.accountLabel = defaultLabel;
  }
  next.accountOrder = accountOrder;
  next.routingRemainingPct = derivedRoutingRemainingPct(next);
  return next;
}

function withMediaContext(provider, result, profile, accountOrder) {
  const next = { ...(result || {}) };
  const instanceKey = mediaProfileInstanceKey(profile);
  next.providerId = provider.id;
  next.profileId = profile.id;
  next.accountLabel = profile.label;
  next.connectionMode = profile.mode;
  next.instanceKey = instanceKey;
  if (instanceKey) next.id = instanceKey;
  next.accountOrder = accountOrder;
  return next;
}

function withDisplayIdentity(provider, result, settings, profile) {
  const identity = resolveLocalAccountIdentity(provider.id, settings || {}, profile, result || {});
  return { ...(result || {}), ...identity };
}

async function safeFetch(provider, settings, secrets, profile = null, defaultLabel = null, accountOrder = 0, options = {}) {
  const timeoutMs = Number.isFinite(Number(options.providerTimeoutMs)) && Number(options.providerTimeoutMs) > 0
    ? Number(options.providerTimeoutMs)
    : DEFAULT_PROVIDER_TIMEOUT_MS;
  let result;
  try {
    result = await settleWithTimeout(
      Promise.resolve().then(() => provider.fetchUsage(settings || {}, secrets || {}, profile)),
      timeoutMs,
      () => providerTimeoutResult(provider),
    );
  } catch (err) {
    result = { id: provider.id, name: provider.name || provider.id, brand: provider.brand, status: "error", error: (err && err.message) || String(err) };
    if (provider.id === "antigravity") result = { ...result, name: "Antigravity", error: "사용량 감지 안 됨", usageUnavailable: true };
  }

  result = withDisplayIdentity(provider, result, settings, profile);
  result = withAccountContext(result, profile, defaultLabel, accountOrder);
  try { result = applyUsageFallback(result); } catch {}
  result = withDisplayIdentity(provider, result, settings, profile);
  result = withAccountContext(result, profile, defaultLabel, accountOrder);
  return decorateProvider(provider, result);
}

async function safeFetchMedia(provider, settings, secrets, profile, accountOrder = 1, options = {}) {
  const timeoutMs = Number.isFinite(Number(options.providerTimeoutMs)) && Number(options.providerTimeoutMs) > 0
    ? Number(options.providerTimeoutMs)
    : DEFAULT_PROVIDER_TIMEOUT_MS;
  let result;
  try {
    result = await settleWithTimeout((async () => {
      if (profile.mode === "mcp") {
        const mcp = officialMcpFor(provider.id);
        let mcpResult = mcp ? await fetchMediaMcpUsage(provider, profile) : null;
        if (!mcpResult || mcpResult.status !== "ok") {
          if (mcp && mcp.restFallback) {
            const fallback = await provider.fetchUsage(settings || {}, secrets || {}, profile);
            if (fallback && fallback.status === "ok") {
              mcpResult = {
                ...fallback,
                extras: [
                  ...(Array.isArray(fallback.extras) ? fallback.extras : []),
                  { label: "연결", value: "REST fallback" },
                ],
                mcpConnected: mcpResult && mcpResult.mcpConnected === true,
                mcpFallbackReason: mcpResult && mcpResult.mcpReason,
              };
            }
          }
        }
        if (!mcpResult) {
          mcpResult = { id: provider.id, name: provider.name, brand: provider.brand, status: "error", error: "MCP 조회 경로를 사용할 수 없습니다." };
        }
        return mcpResult;
      }
      return provider.fetchUsage(settings || {}, secrets || {}, profile);
    })(), timeoutMs, () => providerTimeoutResult(provider));
  } catch (err) {
    result = { id: provider.id, name: provider.name, brand: provider.brand, status: "error", error: (err && err.message) || String(err) };
  }

  result = withMediaContext(provider, result, profile, accountOrder);
  try { result = applyUsageFallback(result); } catch {}
  result = withMediaContext(provider, result, profile, accountOrder);
  return decorateProvider(provider, result);
}

function profileMap(settings = {}) {
  const map = new Map();
  for (const profile of activeAccountProfiles(settings)) {
    if (!map.has(profile.providerId)) map.set(profile.providerId, []);
    map.get(profile.providerId).push(profile);
    if (profile.providerId === "cursor") {
      if (!map.has("grokbot")) map.set("grokbot", []);
      map.get("grokbot").push({ ...profile, providerId: "grokbot" });
    }
  }
  return map;
}

function combineAntigravityRows(managed, current) {
  if (!Array.isArray(managed) || !managed.length) return current ? [current] : [];
  // AGM's list/info reads the last saved database snapshot. It does not query
  // the running CLI, so it must not silently replace a fresh /usage result.
  const stored = managed.map((row) => ({
    ...row,
    stale: true,
    staleReason: "AGM 마지막 저장값",
    extras: [
      ...(Array.isArray(row.extras) ? row.extras : []),
      { label: "사용량 출처", value: "AGM 저장값" },
    ],
  }));
  const fromCli = current && current.status === "ok" && current.stale !== true &&
    Array.isArray(current.windows) &&
    current.windows.some((window) => window && window.source === "agy-print-usage");
  const undetected = current && current.status !== "missing" && current.usageUnavailable === true;
  if (!fromCli && !undetected) return stored;

  // /usage does not identify its account. Keep it explicitly separate rather
  // than assigning an unrelated CLI quota to an AGM account based on order.
  return [{
    ...current,
    providerId: "antigravity",
    accountLabel: undetected ? "현재 CLI · 감지 안 됨" : "현재 CLI · 실시간",
    accountOrder: -1,
  }, ...stored];
}

async function antigravityRows(settings, secrets, options = {}) {
  if (defaultProviderDisabled(settings, "antigravity")) return [];
  const agmTimeoutMs = Number.isFinite(Number(options.agmTimeoutMs)) && Number(options.agmTimeoutMs) > 0
    ? Number(options.agmTimeoutMs)
    : DEFAULT_AGM_TIMEOUT_MS;
  const [managed, current] = await Promise.all([
    settleWithTimeout(listManagedUsageRows().catch(() => null), agmTimeoutMs, () => null).catch(() => null),
    safeFetch(antigravity, settings, secrets, null, null, 0, options),
  ]);
  if (!Array.isArray(managed) || !managed.length) return [current];
  const rows = managed.map((row, index) => {
    let result = { ...row, accountOrder: index, routingRemainingPct: derivedRoutingRemainingPct(row) };
    try { result = applyUsageFallback(result); } catch {}
    result.routingRemainingPct = derivedRoutingRemainingPct(result);
    return decorateProvider(antigravity, result);
  });
  return combineAntigravityRows(rows, current);
}

function reconcileDuplicateManagedAccounts(providers) {
  let current = { accountProfiles: [], openRouterProfiles: [] };
  try {
    const { loadSettings } = require("./settings");
    current = loadSettings() || current;
  } catch {}

  const reconciliation = dedupeManagedAccountRows(current, providers);
  const rememberedProfiles = rememberManagedAccountIdentities(reconciliation.accountProfiles, reconciliation.providers);
  const rememberedOpenRouter = rememberOpenRouterAccountIds(current.openRouterProfiles, reconciliation.providers);
  const patch = {};
  if (reconciliation.duplicates.length || rememberedProfiles) {
    patch.accountProfiles = rememberedProfiles || reconciliation.accountProfiles;
  }
  if (rememberedOpenRouter) patch.openRouterProfiles = rememberedOpenRouter;
  if (Object.keys(patch).length) {
    try {
      const { saveSettings } = require("./settings");
      saveSettings(patch);
    } catch {}
  }
  return reconciliation;
}

function settingsWithAdoptedProfiles(settings) {
  try {
    const { adoptDistinctManagedProfiles } = require("./managed-profile-adoption");
    const adopted = adoptDistinctManagedProfiles(settings);
    if (!adopted) return settings;
    const { saveSettings } = require("./settings");
    return saveSettings({ accountProfiles: adopted });
  } catch {
    return settings;
  }
}

async function fetchAll(settings = {}, secrets = {}, options = {}) {
  const activeSettings = settingsWithAdoptedProfiles(settings);
  const byProvider = profileMap(activeSettings);
  const jobs = [];

  for (const provider of PROVIDERS) {
    if (provider.id === "antigravity") {
      jobs.push(antigravityRows(activeSettings, secrets, options));
      continue;
    }

    if (provider.id === "openrouter") {
      const apiProfiles = activeOpenRouterProfiles(activeSettings);
      if (apiProfiles.length) apiProfiles.forEach((profile, index) => jobs.push(safeFetch(provider, activeSettings, secrets, profile, null, index, options)));
      else jobs.push(safeFetch(provider, activeSettings, secrets, null, null, 0, options));
      continue;
    }

    if (API_PROVIDERS.includes(provider)) {
      // Keep the legacy/default credential slot for existing users, then append
      // any explicitly added API/MCP account profiles as separate widget cards.
      jobs.push(safeFetch(provider, activeSettings, secrets, null, null, 0, options));
      const mediaProfiles = activeMediaProviderProfiles(activeSettings, provider.id);
      mediaProfiles.forEach((profile, index) => jobs.push(safeFetchMedia(provider, activeSettings, secrets, profile, index + 1, options)));
      continue;
    }

    const profiles = byProvider.get(provider.id) || [];
    if (!defaultProviderDisabled(activeSettings, provider.id)) jobs.push(safeFetch(provider, activeSettings, secrets, null, profiles.length ? "기본 계정" : null, 0, options));
    profiles.forEach((profile, index) => jobs.push(safeFetch(provider, activeSettings, secrets, profile, null, index + 1, options)));
  }

  const settled = await Promise.allSettled(jobs);
  const fetched = settled
    .filter((entry) => entry && entry.status === "fulfilled")
    .map((entry) => entry.value);
  const fetchedProviders = sortProviders(fetched.flatMap((value) => Array.isArray(value) ? value : [value]).filter(Boolean));
  const reconciliation = reconcileDuplicateManagedAccounts(fetchedProviders);
  return {
    fetchedAt: Date.now(),
    providers: sortProviders(combineUnifiedSubscription(reconciliation.providers)),
    deduplicatedAccounts: reconciliation.duplicates,
  };
}

module.exports = {
  fetchAll,
  PROVIDERS,
  PROVIDER_META,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  DEFAULT_AGM_TIMEOUT_MS,
  settleWithTimeout,
  safeFetch,
  providerMeta,
  sortProviders,
  disabledDefaultProviders,
  defaultProviderDisabled,
  withAccountContext,
  withMediaContext,
  withDisplayIdentity,
  safeFetchMedia,
  profileMap,
  antigravityRows,
  combineAntigravityRows,
  reconcileDuplicateManagedAccounts,
  combineUnifiedSubscription,
};
