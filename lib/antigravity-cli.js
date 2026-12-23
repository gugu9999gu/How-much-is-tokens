const fs = require("fs");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
const { home } = require("./paths");
const { parseTime } = require("./time");
const { quotaNumber, percentFromFraction, isUnstartedResetSentinel, quotaReading } = require("./antigravity-quota");
const { posixCommandEnv } = require("./credential-login");
const { terminateChildTree } = require("./codex-app-server");

const MIN_PRINT_USAGE_VERSION = [1, 1, 11];
const DEFAULT_USAGE_TIMEOUT_MS = 30_000;
const VERSION_TIMEOUT_MS = 5_000;
const POST_EXIT_PIPE_GRACE_MS = 250;
const MAX_OUTPUT_BYTES = 256 * 1024;
let cachedExecutable = null;
let versionCache = null;

function parseVersion(text) {
  const match = String(text || "").match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    const left = Number(a && a[i]) || 0;
    const right = Number(b && b[i]) || 0;
    if (left > right) return 1;
    if (left < right) return -1;
  }
  return 0;
}

function supportsPrintUsage(version) {
  return Array.isArray(version) && compareVersion(version, MIN_PRINT_USAGE_VERSION) >= 0;
}

function clearAgyCache() {
  cachedExecutable = null;
  versionCache = null;
}

function resolveAgyExecutable() {
  if (cachedExecutable) {
    if (fs.existsSync(cachedExecutable)) return cachedExecutable;
    clearAgyCache();
  }

  const candidates = [];
  if (process.env.AGY_BIN) candidates.push(process.env.AGY_BIN);
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "agy", "bin", "agy.exe"));
    candidates.push(path.join(process.env.LOCALAPPDATA, "agy", "bin", "agy.cmd"));
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      cachedExecutable = candidate;
      return candidate;
    }
  }

  try {
    const lookup = process.platform === "win32" ? "where.exe" : "which";
    const output = execFileSync(lookup, ["agy"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      env: posixCommandEnv(process.env),
    });
    const found = String(output || "").split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (found) {
      cachedExecutable = found;
      return found;
    }
  } catch {}

  return null;
}

function getAgyVersion(executable) {
  const exe = executable || resolveAgyExecutable();
  if (!exe) return null;
  const now = Date.now();
  if (versionCache && versionCache.exe === exe && now - versionCache.at < 5 * 60 * 1000) {
    return versionCache.version;
  }

  try {
    const output = execFileSync(exe, ["--version"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const version = parseVersion(output);
    versionCache = { exe, at: now, version };
    return version;
  } catch {
    versionCache = { exe, at: now, version: null };
    return null;
  }
}

function familyInfo(raw) {
  const family = String(raw || "").trim();
  const key = family.toLowerCase().replace(/\s+/g, " ");
  if (/^gemini(?: models?)?$/.test(key)) return { id: "gemini", label: "Gemini" };
  if (/^(?:claude(?: and|\/) gpt(?: models?)?|3p)$/.test(key)) return { id: "3p", label: "Claude/GPT" };
  const safe = key.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "other";
  return { id: safe, label: family || "Antigravity" };
}

function periodInfo(raw) {
  const key = String(raw || "").trim().toLowerCase().replace(/_/g, "-");
  if (/\b(?:five[\s-]*hour|5[\s-]*hour|5h)\b/.test(key)) {
    return { id: "5h", label: "5시간 한도" };
  }
  if (/\b(?:weekly|week|7[\s-]*day)\b/.test(key)) {
    return { id: "weekly", label: "주간 한도" };
  }
  return null;
}

function sortedWindows(windows) {
  const order = { "gemini-5h": 0, "gemini-weekly": 1, "3p-5h": 2, "3p-weekly": 3 };
  return windows.sort((a, b) =>
    (order[a.id] ?? 100) - (order[b.id] ?? 100) ||
    String(a.label).localeCompare(String(b.label)) ||
    String(a.id).localeCompare(String(b.id))
  );
}

function resetTimestamp(value, seconds, now) {
  if (isUnstartedResetSentinel(value)) return null;
  const direct = (typeof value === "string" || typeof value === "number") ? parseTime(value) : null;
  if (Number.isFinite(direct) && direct > 0) return direct;
  const delta = quotaNumber(seconds);
  return delta != null && delta > 0 ? now + delta * 1000 : null;
}

function modelLabelForBucket(bucketId, family) {
  const id = String(bucketId || "").toLowerCase();
  if (id === "gemini-weekly" || id === "gemini-5h") return "Gemini";
  if (id === "3p-weekly" || id === "3p-5h") return "Claude/GPT";
  const match = id.match(/^gemini-(.+)-(?:weekly|5h)$/);
  if (!match) return family.label;
  const slug = match[1].replace(/-wtu$/, "");
  if (slug === "argon" || slug === "4-argon") return "Gemini 4 Argon";
  const display = slug.split("-").filter(Boolean)
    .map((part) => /^[0-9]+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return display ? "Gemini " + display : family.label;
}

function parseJsonPayload(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {}
  // Tolerate CLI warning/update notices printed before or after the JSON object.
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {}
  }
  return null;
}

function parseUsageJson(text, now = Date.now()) {
  const payload = parseJsonPayload(text);
  if (!payload || typeof payload !== "object" || payload.status === "ERROR") return [];
  const groups = (payload.command && payload.command.data && payload.command.data.groups) ||
    (payload.data && payload.data.groups) ||
    (payload.response && payload.response.groups) ||
    payload.groups;
  if (!Array.isArray(groups)) return [];

  const byId = new Map();
  for (const group of groups) {
    if (!group || !Array.isArray(group.buckets)) continue;
    const family = familyInfo(group.name || group.displayName || group.id);
    for (const bucket of group.buckets) {
      if (!bucket || bucket.disabled === true) continue;
      const bucketId = String(bucket.id || bucket.bucketId || bucket.bucket_id || "").trim().toLowerCase().replace(/_/g, "-");
      const period = periodInfo(bucket.window || bucket.kind || bucket.name || bucket.displayName || bucket.label || bucketId) || periodInfo(bucketId);
      if (!period) continue;
      const fraction = percentFromFraction(bucket.remaining_fraction ?? bucket.remainingFraction);
      const rawReset = bucket.reset_time ?? bucket.resetTime ?? bucket.resetAt;
      const resetSeconds = bucket.reset_in_seconds ?? bucket.resetInSeconds ?? bucket.resetsInSeconds;
      const id = /^[a-z0-9-]+$/.test(bucketId) && bucketId ? bucketId : family.id + "-" + period.id;
      const row = {
        id,
        label: modelLabelForBucket(bucketId, family) + " " + period.label,
        ...quotaReading(fraction, resetTimestamp(rawReset, resetSeconds, now), now, {
          unstartedFull: isUnstartedResetSentinel(rawReset),
        }),
        source: "agy-print-usage",
      };
      const previous = byId.get(id);
      if (!previous || (previous.remainingPct == null && row.remainingPct != null)) byId.set(id, row);
    }
  }
  return sortedWindows([...byId.values()]);
}

function parseUsageTsv(text, now = Date.now()) {
  const windows = [];
  const seen = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const columns = line.split("\t").map((value) => value.trim());
    if (columns.length < 2) continue;
    const family = familyInfo(columns[0]);
    const period = periodInfo(columns[1]);
    if (!period) continue;
    if (/^(disabled|비활성)$/i.test(columns[2] || "")) continue;
    const match = (columns[2] || "").match(/^(\d{1,3}(?:\.\d+)?)\s*%$/);
    const remainingPct = match ? quotaNumber(match[1]) : null;
    const id = family.id + "-" + period.id;
    if (seen.has(id)) continue;
    seen.add(id);
    windows.push({
      id,
      label: family.label + " " + period.label,
      ...quotaReading(remainingPct, resetTimestamp(columns[3], null, now), now, {
        unstartedFull: isUnstartedResetSentinel(columns[3]),
      }),
      source: "agy-print-usage",
    });
  }
  return sortedWindows(windows);
}

function parseUsageOutput(text, now = Date.now()) {
  const jsonWindows = parseUsageJson(text, now);
  return jsonWindows.length ? jsonWindows : parseUsageTsv(text, now);
}

function runAgyCommand(executable, args, options = {}) {
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Math.max(1, Math.round(Number(options.timeoutMs)))
    : DEFAULT_USAGE_TIMEOUT_MS;
  const maxBytes = Number.isFinite(Number(options.maxBuffer)) && Number(options.maxBuffer) > 0
    ? Number(options.maxBuffer)
    : MAX_OUTPUT_BYTES;
  const spawnImpl = options.spawnImpl || spawn;
  const platform = options.platform || process.platform;
  const postExitGraceMs = Number.isFinite(Number(options.postExitGraceMs))
    ? Math.max(0, Number(options.postExitGraceMs))
    : POST_EXIT_PIPE_GRACE_MS;

  return new Promise((resolve) => {
    let child = null;
    let done = false;
    let stdout = "";
    let stderr = "";
    let exitCode = null;
    let exitGraceTimer = null;

    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (exitGraceTimer) {
        clearTimeout(exitGraceTimer);
        exitGraceTimer = null;
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      terminateChildTree(child, { platform, execFileImpl: options.execFileImpl });
      finish({ ok: false, timedOut: true, code: null, stdout, stderr, error: "timeout" });
    }, timeoutMs);

    const spawnOpts = {
      cwd: options.cwd || home(),
      env: options.env || process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    };

    try {
      if (platform === "win32" && /\.(?:cmd|bat)$/i.test(executable)) {
        const comspec = process.env.ComSpec || "cmd.exe";
        const quotedExe = `"${String(executable).replace(/"/g, '""')}"`;
        const suffix = args.length ? ` ${args.join(" ")}` : "";
        child = spawnImpl(comspec, ["/d", "/s", "/c", `call ${quotedExe}${suffix}`], {
          ...spawnOpts,
          windowsVerbatimArguments: true,
        });
      } else {
        child = spawnImpl(executable, args, spawnOpts);
      }
    } catch (err) {
      finish({ ok: false, timedOut: false, code: null, stdout: "", stderr: "", error: (err && err.message) || String(err) });
      return;
    }

    if (child && child.stdout && typeof child.stdout.on === "function") {
      child.stdout.on("data", (chunk) => {
        if (Buffer.byteLength(stdout, "utf8") < maxBytes) {
          stdout += String(chunk);
        }
      });
    }
    if (child && child.stderr && typeof child.stderr.on === "function") {
      child.stderr.on("data", (chunk) => {
        if (Buffer.byteLength(stderr, "utf8") < maxBytes) {
          stderr += String(chunk);
        }
      });
    }

    child.once("error", (err) => {
      finish({ ok: false, timedOut: false, code: null, stdout, stderr, error: (err && err.message) || String(err) });
    });

    child.once("exit", (code) => {
      exitCode = code;
      if (done) return;
      // If a Windows grandchild inherited stdout/stderr pipes, "close" may
      // never fire after the direct child exits. Bound the drain wait.
      exitGraceTimer = setTimeout(() => {
        exitGraceTimer = null;
        if (done) return;
        terminateChildTree(child, { platform, execFileImpl: options.execFileImpl });
        finish({ ok: exitCode === 0, timedOut: false, code: exitCode, stdout, stderr, error: exitCode === 0 ? null : `exit ${exitCode}` });
      }, postExitGraceMs);
    });

    child.once("close", (code) => {
      const finalCode = code != null ? code : exitCode;
      finish({ ok: finalCode === 0, timedOut: false, code: finalCode, stdout, stderr, error: finalCode === 0 ? null : `exit ${finalCode}` });
    });
  });
}

async function getAgyVersionAsync(executable, options = {}) {
  const exe = executable || resolveAgyExecutable();
  if (!exe) return null;
  const now = Date.now();
  if (versionCache && versionCache.exe === exe && now - versionCache.at < 5 * 60 * 1000) {
    return versionCache.version;
  }
  const result = await runAgyCommand(exe, ["--version"], {
    ...options,
    timeoutMs: Number(options.versionTimeoutMs) || VERSION_TIMEOUT_MS,
  });
  const version = result.ok ? parseVersion(`${result.stdout}\n${result.stderr}`) : null;
  versionCache = { exe, at: now, version };
  return version;
}

async function fetchLiveUsage(options = {}) {
  const executable = options.executable || resolveAgyExecutable();
  if (!executable) return { ok: false, reason: "cli-missing" };

  const version = Array.isArray(options.version)
    ? options.version
    : await getAgyVersionAsync(executable, options);
  if (!version) return { ok: false, reason: "version-unknown" };
  if (!supportsPrintUsage(version)) {
    return {
      ok: false,
      reason: "cli-too-old",
      version,
      hint: "agy 1.1.11 이상으로 업데이트하면 위젯이 quota를 자동 갱신합니다.",
    };
  }

  const result = await runAgyCommand(executable, ["-p", "/usage", "--output-format", "json"], {
    ...options,
    timeoutMs: Number(options.timeoutMs) || DEFAULT_USAGE_TIMEOUT_MS,
  });
  if (result.timedOut) {
    return { ok: false, reason: "usage-command-timeout", version };
  }
  if (!result.ok) {
    return { ok: false, reason: "usage-command-failed", version };
  }
  const observedAt = Date.now();
  const windows = parseUsageOutput(result.stdout, observedAt);
  if (!windows.length) {
    return { ok: false, reason: "usage-empty", version };
  }
  return {
    ok: true,
    version,
    windows,
    observedAt,
    source: "agy-print-usage",
  };
}

module.exports = {
  MIN_PRINT_USAGE_VERSION,
  DEFAULT_USAGE_TIMEOUT_MS,
  parseVersion,
  compareVersion,
  supportsPrintUsage,
  clearAgyCache,
  resolveAgyExecutable,
  getAgyVersion,
  getAgyVersionAsync,
  runAgyCommand,
  parseUsageTsv,
  parseUsageJson,
  parseUsageOutput,
  fetchLiveUsage,
};
