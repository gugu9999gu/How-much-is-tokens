const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const { resolveCommand, launchInteractiveCli } = require("./credential-login");
const { stableAccountKey } = require("./account-identity");
const { parseTime } = require("./time");
const { quotaNumber, quotaReading, ensureGeminiDetection } = require("./antigravity-quota");
const { terminateChildTree } = require("./codex-app-server");

// Third-party helper is optional and pinned to the reviewed commit. Never pull
// @latest at runtime: account switching touches OS credential stores and must
// not silently change implementation underneath an existing widget release.
const AGM_COMMIT = "1d3ce8497e36ffa60c3b4e369168315a7ae4d469";
const AGM_REPOSITORY = `github.com/shyim/agm@${AGM_COMMIT}`;
const AGM_TIMEOUT_MS = 20_000;

function goInstalledAgmPath(options = {}) {
  const go = options.goExecutable || resolveCommand(["go"], options);
  if (!go) return null;
  const execImpl = options.execFileSyncImpl || execFileSync;
  try {
    let bin = String(execImpl(go, ["env", "GOBIN"], {
      encoding: "utf8", windowsHide: true, timeout: 3_000, stdio: ["ignore", "pipe", "ignore"], env: options.env || process.env,
    }) || "").trim();
    if (!bin) {
      const gopath = String(execImpl(go, ["env", "GOPATH"], {
        encoding: "utf8", windowsHide: true, timeout: 3_000, stdio: ["ignore", "pipe", "ignore"], env: options.env || process.env,
      }) || "").trim().split(path.delimiter)[0];
      if (gopath) bin = path.join(gopath, "bin");
    }
    if (!bin) return null;
    const executable = path.join(bin, process.platform === "win32" ? "agm.exe" : "agm");
    return fs.existsSync(executable) ? executable : null;
  } catch {
    return null;
  }
}

function resolvedAgm(options = {}) {
  return options.executable || resolveCommand(["agm"], options) || goInstalledAgmPath(options);
}

function runFile(command, args, options = {}) {
  const timeoutMs = Number.isFinite(Number(options.timeout)) && Number(options.timeout) > 0
    ? Math.max(1, Math.round(Number(options.timeout)))
    : AGM_TIMEOUT_MS;
  return new Promise((resolve) => {
    const execImpl = options.execFileImpl || execFile;
    let settled = false;
    let child = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(result);
    };
    const guard = setTimeout(() => {
      terminateChildTree(child, { platform: options.platform || process.platform });
      finish({ ok: false, stdout: "", stderr: "", error: "timeout" });
    }, timeoutMs + 500);

    try {
      child = execImpl(command, args, {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: options.env || process.env,
      }, (error, stdout, stderr) => {
        finish({ ok: !error, stdout: String(stdout || ""), stderr: String(stderr || ""), error: error ? (error.message || String(error)) : null });
      });
    } catch (err) {
      finish({ ok: false, stdout: "", stderr: "", error: (err && err.message) || String(err) });
    }
  });
}

function pct(value) {
  const match = String(value ?? "").match(/^(\d{1,3}(?:\.\d+)?)%$/);
  const number = match ? quotaNumber(match[1]) : null;
  return number != null && number >= 0 && number <= 100 ? number : null;
}

function parseAccountList(output) {
  const rows = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^EMAIL\s+/i.test(trimmed) || /^-+$/.test(trimmed) || /^No accounts/i.test(trimmed)) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 4 || !cols[0].includes("@")) continue;
    const email = cols.shift();
    let status = "";
    if (cols.length >= 4) status = cols.shift();
    const gemPro = pct(cols[0]);
    const gemFlash = pct(cols[1]);
    const claude = pct(cols[2]);
    rows.push({
      email,
      status,
      active: /(^|,)cli(,|$)/i.test(status) || /(^|,)active(,|$)/i.test(status),
      tokenExpired: /token-exp/i.test(status),
      summary: { gemPro, gemFlash, claude },
    });
  }
  return rows;
}

function parseAccountInfo(output, now = Date.now()) {
  const windows = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.trim().match(/^(GOOGLE|ANTHROPIC|OTHER)\s+(.+?)\s+(\d{1,3}(?:\.\d+)?%|N\/A|unknown|--?|감지 안 됨)(?:\s+(.+))?$/i);
    if (!match) continue;
    const remainingPct = pct(match[3]);
    windows.push({
      id: `agm-${windows.length + 1}`,
      label: match[2].trim(),
      ...quotaReading(remainingPct, parseTime(match[4]), now),
      source: "agm",
    });
  }
  return windows;
}

function fallbackWindows(account, now = Date.now()) {
  const rows = [
    ["gemini-pro", "Gemini Pro", account.summary && account.summary.gemPro],
    ["gemini-flash", "Gemini Flash", account.summary && account.summary.gemFlash],
    ["claude", "Claude", account.summary && account.summary.claude],
  ];
  return rows.map(([id, label, remainingPct]) => ({ id, label, ...quotaReading(remainingPct, null, now), source: "agm-list" }));
}

function profileIdForEmail(email) {
  return `agm-${crypto.createHash("sha256").update(String(email || "").trim().toLowerCase()).digest("hex").slice(0, 12)}`;
}

async function listManagedUsageRows(options = {}) {
  const executable = resolvedAgm(options);
  if (!executable) return null;
  const listed = await runFile(executable, ["list"], options);
  if (!listed.ok) return null;
  const accounts = parseAccountList(listed.stdout);
  return Promise.all(accounts.map(async (account, index) => {
    const info = await runFile(executable, ["info", account.email], { ...options, timeout: 8_000 });
    const detailed = info.ok ? parseAccountInfo(info.stdout) : [];
    const windows = ensureGeminiDetection(detailed.length ? detailed : fallbackWindows(account), "agm");
    const remainingValues = windows.map((row) => row.remainingPct).filter((value) => typeof value === "number" && Number.isFinite(value));
    const remainingPct = remainingValues.length ? Math.min(...remainingValues) : null;
    const resets = windows.map((row) => Number(row.resetAt)).filter((value) => Number.isFinite(value) && value > 0);
    const normalizedEmail = String(account.email || "").trim().toLowerCase();
    const profileId = profileIdForEmail(normalizedEmail);
    return {
      id: `antigravity:${profileId}`,
      providerId: "antigravity",
      profileId,
      externalAccountRef: account.email,
      accountKey: stableAccountKey("antigravity", normalizedEmail),
      accountEmail: account.email,
      accountLabel: account.active ? "기본 계정" : `Antigravity ${index + 1}`,
      accountOrder: index,
      instanceKey: `antigravity:${profileId}`,
      name: "Antigravity",
      brand: "#4285f4",
      status: account.tokenExpired ? "login" : "ok",
      remainingPct,
      usageUnavailable: remainingPct == null,
      routingRemainingPct: remainingPct,
      usedPct: Number.isFinite(remainingPct) ? 100 - remainingPct : null,
      resetAt: resets.length ? Math.min(...resets) : null,
      windows,
      extras: [{ label: "계정 관리자", value: account.active ? "AGM · 현재 CLI" : "AGM" }],
      managedBy: "agm",
      routeManaged: true,
    };
  }));
}

async function managerStatus(options = {}) {
  const executable = resolvedAgm(options);
  const go = options.goExecutable || resolveCommand(["go"], options);
  if (!executable) return { installed: false, goAvailable: !!go, repository: AGM_REPOSITORY, commit: AGM_COMMIT };
  const listed = await runFile(executable, ["list"], { ...options, timeout: 5_000 });
  return { installed: true, executable, goAvailable: !!go, ready: listed.ok, repository: AGM_REPOSITORY, commit: AGM_COMMIT, error: listed.ok ? null : (listed.stderr.trim() || listed.error) };
}

async function installManager(options = {}) {
  const go = options.goExecutable || resolveCommand(["go"], options);
  if (!go) return { ok: false, reason: "go-not-found" };
  const result = await runFile(go, ["install", AGM_REPOSITORY], { ...options, timeout: 180_000 });
  if (!result.ok) return { ok: false, reason: "install-failed", error: result.stderr.trim() || result.error };
  const status = await managerStatus({ ...options, goExecutable: go });
  return status.installed ? { ok: true, status } : { ok: false, reason: "installed-binary-not-found" };
}

function launchLogin(options = {}) {
  const executable = resolvedAgm(options);
  if (!executable) return { ok: false, reason: "account-manager-required", goAvailable: !!resolveCommand(["go"], options) };
  const launched = launchInteractiveCli(executable, ["login"], options.env || process.env, options);
  if (!launched.ok) return launched;
  return { ok: true, needsRefresh: true, accountLabel: "Antigravity 추가 계정", managedBy: "agm", scriptPath: launched.scriptPath || null };
}

async function switchAccount(accountRef, options = {}) {
  const email = String(accountRef || "").trim();
  const executable = resolvedAgm(options);
  if (!executable) return { ok: false, reason: "account-manager-required" };
  if (!email || /[\r\n]/.test(email)) return { ok: false, reason: "invalid-account" };
  const result = await runFile(executable, ["switch", email, "--target", "agy"], options);
  return result.ok ? { ok: true, accountRef: email, output: result.stdout.trim() } : { ok: false, reason: "switch-failed", error: result.stderr.trim() || result.stdout.trim() || result.error };
}

async function removeAccount(accountRef, options = {}) {
  const email = String(accountRef || "").trim();
  const executable = resolvedAgm(options);
  if (!executable) return { ok: false, reason: "account-manager-required" };
  if (!email || /[\r\n]/.test(email)) return { ok: false, reason: "invalid-account" };
  const result = await runFile(executable, ["remove", email], options);
  return result.ok ? { ok: true, accountRef: email } : { ok: false, reason: "remove-failed", error: result.stderr.trim() || result.stdout.trim() || result.error };
}

module.exports = {
  AGM_COMMIT,
  AGM_REPOSITORY,
  goInstalledAgmPath,
  resolvedAgm,
  runFile,
  parseAccountList,
  parseAccountInfo,
  fallbackWindows,
  profileIdForEmail,
  listManagedUsageRows,
  managerStatus,
  installManager,
  launchLogin,
  switchAccount,
  removeAccount,
};
