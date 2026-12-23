const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { execFile } = require("child_process");
const { resolveCommand, cmdQuotedPath, posixCommandEnv } = require("./credential-login");
const { withCodexAppServerPaused, terminateChildTree, clearCodexExecutableCache } = require("./codex-app-server");

const INSPECT_CACHE_MS = 10 * 60 * 1000;
const VERSION_TIMEOUT_MS = 4_000;
const LATEST_TIMEOUT_MS = 8_000;
const UPDATE_TIMEOUT_MS = 180_000;
const CODEX_WINDOWS_INSTALLER = "https://chatgpt.com/codex/install.ps1";
const GROK_WINDOWS_INSTALLER = "https://x.ai/cli/install.ps1";
const CURSOR_WINDOWS_INSTALLER = "https://cursor.com/install?win32=true";
const ANTIGRAVITY_WINDOWS_INSTALLER = "https://antigravity.google/cli/install.ps1";
const GROK_STABLE_VERSION = "https://x.ai/cli/stable";
const ANTIGRAVITY_WINDOWS_MANIFEST = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json";
const GITHUB_CLI_LATEST_RELEASE = "https://api.github.com/repos/cli/cli/releases/latest";

const CLI_SPECS = Object.freeze({
  codex: {
    label: "Codex",
    commands: ["codex"],
    versionArgs: ["--version"],
    npmPackage: "@openai/codex",
    updateMethod: "codex-official",
  },
  claude: {
    label: "Claude",
    commands: ["claude"],
    versionArgs: ["--version"],
    npmPackage: "@anthropic-ai/claude-code",
    updateArgs: ["update"],
  },
  grok: {
    label: "Grok",
    commands: ["grok"],
    versionArgs: ["--version"],
    latestCommand: ["update", "--check"],
    latestParser: "grok-update-check",
    updateArgs: ["update"],
  },
  cursor: {
    label: "Cursor",
    commands: ["cursor-agent", "agent"],
    versionArgs: ["--version"],
    latestSource: { type: "cursor-installer", url: CURSOR_WINDOWS_INSTALLER },
    updateArgs: ["update"],
    autoUpdate: true,
  },
  grokbot: {
    label: "Grok Bot",
    aliasOf: "cursor",
  },
  copilot: {
    label: "Copilot",
    commands: ["copilot"],
    versionArgs: ["--version"],
    npmPackage: "@github/copilot",
    updateMethod: "copilot-official",
    autoUpdate: true,
  },
  antigravity: {
    label: "Antigravity",
    commands: ["agy"],
    versionArgs: ["--version"],
    latestSource: { type: "json-version", url: ANTIGRAVITY_WINDOWS_MANIFEST },
    updateMethod: "powershell-installer",
    installerUrl: ANTIGRAVITY_WINDOWS_INSTALLER,
    installSupported: true,
    autoUpdate: true,
  },
});

const AUTO_UPDATE_RETRY_MS = 30 * 60 * 1000;

let inspectCache = null;
let inspectCacheAt = 0;
let autoUpdateInFlight = null;
const autoUpdateAttempts = new Map();

function withCliEnv(options = {}) {
  return {
    ...options,
    env: posixCommandEnv(options.env || process.env, options),
  };
}

function isAliasStatus(status) {
  return !!(status && status.sourceId && String(status.sourceId) !== String(status.providerId));
}

function isCliAutoUpdateCandidate(status) {
  if (!status || status.installed !== true) return false;
  if (status.updateAvailable !== true) return false;
  if (status.updateSupported !== true) return false;
  if (isAliasStatus(status)) return false;
  return true;
}

function clearCliAutoUpdateAttempts() {
  autoUpdateAttempts.clear();
  autoUpdateInFlight = null;
}

function safeCommandArg(value) {
  const text = String(value || "");
  return /^[A-Za-z0-9@._:/=+~-]+$/.test(text) ? text : null;
}

function resolvedSpec(providerId) {
  const id = String(providerId || "").toLowerCase();
  const source = CLI_SPECS[id];
  if (!source) return null;
  if (!source.aliasOf) return { id, sourceId: id, ...source };
  const base = CLI_SPECS[source.aliasOf];
  return base ? { id, sourceId: source.aliasOf, ...base, label: source.label } : null;
}

function extractVersion(value) {
  const match = String(value || "").match(/\bv?(\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match ? match[1] : null;
}

function versionFromGrokUpdateCheck(value) {
  const match = String(value || "").match(/latest:\s*v?([0-9]+(?:\.[0-9]+){1,3}(?:[-+][0-9A-Za-z.-]+)?)/i);
  return match ? match[1] : extractVersion(value);
}

function versionParts(value) {
  const version = extractVersion(value);
  if (!version) return null;
  const [core, suffix = ""] = version.split(/[-+]/, 2);
  const parts = core.split(".").map((part) => Number(part));
  while (parts.length < 4) parts.push(0);
  return { version, parts, prerelease: version.includes("-") ? suffix || "pre" : "" };
}

function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left || !right) return null;
  for (let index = 0; index < 4; index += 1) {
    if (left.parts[index] !== right.parts[index]) return left.parts[index] < right.parts[index] ? -1 : 1;
  }
  if (left.prerelease && !right.prerelease) return -1;
  if (!left.prerelease && right.prerelease) return 1;
  if (left.version === right.version) return 0;
  return left.version.localeCompare(right.version, undefined, { numeric: true, sensitivity: "base" });
}

function execResult(command, args, options = {}) {
  const timeoutMs = Number.isFinite(Number(options.timeout)) && Number(options.timeout) > 0
    ? Math.max(1, Math.round(Number(options.timeout)))
    : VERSION_TIMEOUT_MS;
  return new Promise((resolve) => {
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
      child = execFile(command, args, {
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: options.env || posixCommandEnv(process.env, options),
        windowsVerbatimArguments: options.windowsVerbatimArguments === true,
      }, (error, stdout, stderr) => {
        finish({
          ok: !error,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          error: error ? (error.message || String(error)) : null,
        });
      });
    } catch (err) {
      finish({ ok: false, stdout: "", stderr: "", error: (err && err.message) || String(err) });
    }
  });
}

async function runResolvedCommand(executable, args, options = {}) {
  const argv = (Array.isArray(args) ? args : []).map(safeCommandArg);
  if (argv.some((arg) => !arg)) return { ok: false, stdout: "", stderr: "", error: "invalid-command-arg" };

  const platform = options.platform || process.platform;
  if (platform === "win32" && /\.(?:cmd|bat)$/i.test(executable)) {
    const quoted = cmdQuotedPath(executable);
    if (!quoted) return { ok: false, stdout: "", stderr: "", error: "invalid-command-path" };
    const suffix = argv.length ? ` ${argv.join(" ")}` : "";
    const comspec = options.comspec || process.env.ComSpec || "cmd.exe";
    return execResult(comspec, ["/d", "/s", "/c", `call ${quoted}${suffix}`], {
      ...options,
      windowsVerbatimArguments: true,
    });
  }

  return execResult(executable, argv, options);
}

function fetchText(url, options = {}, redirectCount = 0) {
  const timeoutMs = Number.isFinite(Number(options.timeout)) && Number(options.timeout) > 0
    ? Math.max(1, Math.round(Number(options.timeout)))
    : LATEST_TIMEOUT_MS;
  return new Promise((resolve) => {
    if (!url || redirectCount > 4) return resolve(null);
    let parsed;
    try { parsed = new URL(url); } catch { return resolve(null); }
    let settled = false;
    let responseRef = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(value);
    };
    const transport = parsed.protocol === "http:" ? http : https;
    const request = transport.get(parsed, {
      headers: {
        Accept: "text/plain, application/json, */*",
        "User-Agent": "How-much-is-tokens/cli-maintenance",
      },
      timeout: timeoutMs,
    }, (response) => {
      responseRef = response;
      if (settled) {
        try { response.destroy(); } catch {}
        return;
      }
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        const next = new URL(response.headers.location, parsed).toString();
        clearTimeout(hardTimer);
        settled = true;
        resolve(fetchText(next, options, redirectCount + 1));
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        finish(null);
        return;
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (body.length < 1024 * 1024) body += chunk;
      });
      response.on("error", () => finish(null));
      response.on("aborted", () => finish(null));
      response.on("end", () => finish(body));
    });
    const hardTimer = setTimeout(() => {
      try { request.destroy(); } catch {}
      try { responseRef?.destroy?.(); } catch {}
      finish(null);
    }, timeoutMs);
    request.on("timeout", () => {
      try { request.destroy(); } catch {}
      finish(null);
    });
    request.on("error", () => finish(null));
  });
}

async function latestNpmVersion(packageName, options = {}) {
  const npm = resolveCommand(["npm"], options);
  if (!npm) return null;
  const result = await runResolvedCommand(npm, ["view", packageName, "version"], {
    timeout: LATEST_TIMEOUT_MS,
    platform: options.platform,
    comspec: options.comspec,
    env: options.env,
  });
  return result.ok ? extractVersion(`${result.stdout}\n${result.stderr}`) : null;
}

function versionFromCursorInstaller(text) {
  const match = String(text || "").match(/\$version\s*=\s*['"]([^'"]+)['"]/i);
  return match ? extractVersion(match[1]) : null;
}

function versionFromGithubRelease(text) {
  try {
    const data = JSON.parse(String(text || ""));
    return extractVersion(data.tag_name || data.name || "");
  } catch {
    return null;
  }
}

function versionFromManifest(text) {
  try {
    const data = JSON.parse(String(text || ""));
    const candidates = [data.version, data.url, data.download_url, data.downloadUrl, JSON.stringify(data)];
    for (const value of candidates) {
      const version = extractVersion(value);
      if (version) return version;
    }
  } catch {}
  return extractVersion(text);
}

async function latestVersionFor(spec, options = {}, executable = null) {
  if (!spec) return null;
  if (spec.npmPackage) return latestNpmVersion(spec.npmPackage, options);
  if (Array.isArray(spec.latestCommand) && executable) {
    const result = await runResolvedCommand(executable, spec.latestCommand, {
      timeout: LATEST_TIMEOUT_MS,
      platform: options.platform,
      comspec: options.comspec,
      env: options.env,
    });
    if (!result.ok) return null;
    const output = `${result.stdout}\n${result.stderr}`;
    return spec.latestParser === "grok-update-check" ? versionFromGrokUpdateCheck(output) : extractVersion(output);
  }
  if (!spec.latestSource || options.checkLatest === false) return null;
  const fetchImpl = options.fetchTextImpl || fetchText;
  const text = await fetchImpl(spec.latestSource.url, { timeout: LATEST_TIMEOUT_MS });
  if (!text) return null;
  if (spec.latestSource.type === "cursor-installer") return versionFromCursorInstaller(text);
  if (spec.latestSource.type === "github-release") return versionFromGithubRelease(text);
  if (spec.latestSource.type === "json-version") return versionFromManifest(text);
  return extractVersion(text);
}

function codexUpdateKind(executable, platform = process.platform) {
  const pathText = String(executable || "");
  if (/(?:^|[\\/])npm(?:[\\/])/i.test(pathText) && /\.(?:cmd|bat)$/i.test(pathText)) return "npm";
  if (platform === "win32") return "windows-installer";
  return "npm";
}

function copilotUpdateKind(executable, platform = process.platform) {
  const value = String(executable || "");
  if (/(?:^|[\\/])npm(?:[\\/])/i.test(value) && /\.(?:cmd|bat)$/i.test(value)) return "npm";
  if (platform === "win32" && /(?:winget|windowsapps)/i.test(value)) return "winget";
  return null;
}

function updateSupportedFor(spec, executable, options = {}) {
  if (!spec || !executable) return false;
  if (Array.isArray(spec.updateArgs)) return true;
  if (spec.updateMethod === "codex-official") {
    if (codexUpdateKind(executable, options.platform || process.platform) === "windows-installer") {
      return !!resolveCommand(["powershell.exe", "powershell"], options);
    }
    return !!resolveCommand(["npm"], options);
  }
  if (spec.updateMethod === "copilot-official") {
    const kind = copilotUpdateKind(executable, options.platform || process.platform);
    if (kind === "npm") return !!resolveCommand(["npm"], options);
    if (kind === "winget") return !!resolveCommand(["winget.exe", "winget"], options);
    return false;
  }
  if (spec.updateMethod === "powershell-installer") return !!resolveCommand(["powershell.exe", "powershell"], options);
  if (spec.updateMethod === "winget") return !!resolveCommand(["winget.exe", "winget"], options);
  return false;
}

function installSupportedFor(spec, options = {}) {
  if (!spec || spec.installSupported !== true || !spec.installerUrl) return false;
  const platform = options.platform || process.platform;
  if (platform !== "win32") return false;
  return !!resolveCommand(["powershell.exe", "powershell"], options);
}

function clearProviderCliCache(providerId) {
  const id = String(providerId || "").toLowerCase();
  if (id === "antigravity") {
    try {
      const { clearAgyCache } = require("./antigravity-cli");
      if (typeof clearAgyCache === "function") clearAgyCache();
    } catch {}
    return;
  }
  if (id === "codex") {
    try {
      if (typeof clearCodexExecutableCache === "function") clearCodexExecutableCache();
    } catch {}
  }
}

async function inspectCli(providerId, options = {}) {
  options = withCliEnv(options);
  const spec = resolvedSpec(providerId);
  if (!spec) return { providerId: String(providerId || ""), installed: false, reason: "unsupported-provider" };

  const executable = options.executable || resolveCommand(spec.commands, options);
  if (!executable) {
    return {
      providerId: spec.id,
      sourceId: spec.sourceId,
      label: spec.label,
      installed: false,
      installSupported: installSupportedFor(spec, options),
      updateSupported: false,
      autoUpdate: spec.autoUpdate === true,
    };
  }

  const versionResult = await runResolvedCommand(executable, spec.versionArgs || ["--version"], {
    timeout: VERSION_TIMEOUT_MS,
    platform: options.platform,
    comspec: options.comspec,
    env: options.env,
  });
  const installedVersion = extractVersion(`${versionResult.stdout}\n${versionResult.stderr}`);
  const latestVersion = options.checkLatest === false ? null : await latestVersionFor(spec, options, executable);
  const comparison = installedVersion && latestVersion ? compareVersions(installedVersion, latestVersion) : null;

  return {
    providerId: spec.id,
    sourceId: spec.sourceId,
    label: spec.label,
    installed: versionResult.ok || !!installedVersion,
    installedVersion,
    latestVersion,
    updateAvailable: comparison === -1,
    installSupported: false,
    updateSupported: updateSupportedFor(spec, executable, options),
    autoUpdate: spec.autoUpdate === true,
    executable,
    error: versionResult.ok ? null : versionResult.error,
  };
}

async function inspectAllCli(options = {}) {
  options = withCliEnv(options);
  const force = options.force === true;
  const now = Date.now();
  if (!force && inspectCache && now - inspectCacheAt < INSPECT_CACHE_MS) {
    return inspectCache.map((item) => ({ ...item }));
  }

  const sourceIds = Object.keys(CLI_SPECS).filter((id) => !CLI_SPECS[id].aliasOf);
  const sources = await Promise.all(sourceIds.map((id) => inspectCli(id, options)));
  const byId = new Map(sources.map((item) => [item.providerId, item]));
  const all = Object.keys(CLI_SPECS).map((id) => {
    const spec = resolvedSpec(id);
    if (!spec || !CLI_SPECS[id].aliasOf) return { ...(byId.get(id) || { providerId: id, installed: false }) };
    const source = byId.get(spec.sourceId) || {};
    return { ...source, providerId: id, sourceId: spec.sourceId, label: CLI_SPECS[id].label };
  });
  inspectCache = all;
  inspectCacheAt = now;
  return all.map((item) => ({ ...item }));
}

async function runPowerShellInstaller(url, options = {}) {
  const powershell = resolveCommand(["powershell.exe", "powershell"], options);
  if (!powershell) return { ok: false, stdout: "", stderr: "", error: "powershell-not-found" };
  return execResult(powershell, [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    `irm '${url}' | iex`,
  ], { timeout: UPDATE_TIMEOUT_MS, env: options.env });
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isLockErrorCode(code) {
  return ["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(String(code || "").toUpperCase());
}

function isNpmBusyError(result) {
  const combined = [result && result.stderr, result && result.stdout, result && result.error]
    .filter(Boolean)
    .join("\n");
  if (!combined) return false;
  return /\b(?:EBUSY|EPERM|ENOTEMPTY)\b/i.test(combined)
    || /resource busy or locked/i.test(combined)
    || /\berrno\s+-4082\b/i.test(combined);
}

function extractLockedFileName(text) {
  const match = String(text || "").match(/([A-Za-z0-9._-]+\.(?:exe|dll|node))(?=['"\s,)]|$)/i);
  return match ? match[1] : null;
}

function formatCliUpdateError(spec, result) {
  const label = (spec && spec.label) || "CLI";
  const combined = [result && result.stderr, result && result.stdout, result && result.error]
    .filter(Boolean)
    .join("\n");
  if (isNpmBusyError(result)) {
    const locked = extractLockedFileName(combined);
    const target = locked ? ` 파일(${locked})` : " 파일";
    return `${label} CLI${target}이 실행 중인 프로세스에 의해 잠겨 있어 업데이트하지 못했습니다. 실행 중인 ${label} 또는 IDE/에이전트 세션을 닫은 뒤 다시 시도하세요.`;
  }
  return String((result && result.stderr) || "").trim()
    || String((result && result.stdout) || "").trim()
    || (result && result.error)
    || "CLI update failed";
}

function globalNpmPackageLayout(executable, packageName, options = {}) {
  const platform = options.platform || process.platform;
  const exe = String(executable || "").trim();
  const match = String(packageName || "").trim().match(/^(?:(@[a-z0-9._-]+)\/)?([a-z0-9._-]+)$/i);
  if (!exe || !match) return null;
  const pathLib = platform === "win32" ? path.win32 : path.posix;
  const scope = match[1] || null;
  const pkgBase = match[2];
  let prefixDir = pathLib.dirname(exe);
  let nodeModulesDir = pathLib.join(prefixDir, "node_modules");
  if (platform !== "win32") {
    if (pathLib.basename(prefixDir) === "bin") prefixDir = pathLib.dirname(prefixDir);
    nodeModulesDir = pathLib.join(prefixDir, "lib", "node_modules");
  }
  const scopeDir = scope ? pathLib.join(nodeModulesDir, scope) : nodeModulesDir;
  const packageDir = pathLib.join(scopeDir, pkgBase);
  const binNames = Array.isArray(options.binNames) && options.binNames.length
    ? options.binNames.map((name) => String(name || "").trim()).filter(Boolean)
    : [pkgBase];
  return { prefixDir, nodeModulesDir, scopeDir, scope, pkgBase, packageDir, binNames, pathLib };
}

function uniqueStalePath(dir, prefix, now, fsImpl, pathLib) {
  const rand = Math.random().toString(36).slice(2, 8);
  let candidate = pathLib.join(dir, `${prefix}${now}-${rand}`);
  let attempt = 0;
  while (fsImpl.existsSync(candidate) && attempt < 16) {
    attempt += 1;
    candidate = pathLib.join(dir, `${prefix}${now}-${rand}-${attempt}`);
  }
  return candidate;
}

function sweepMatchingEntries(dir, pattern, stalePrefix, options = {}) {
  const fsImpl = options.fsImpl || fs;
  const pathLib = options.pathLib || path;
  const now = Number(options.now) || Date.now();
  const deleteOnly = options.deleteOnly === true;
  const report = { removed: [], evacuated: [], locked: [] };
  if (!dir || !fsImpl.existsSync(dir)) return report;

  let entries;
  try {
    entries = fsImpl.readdirSync(dir);
  } catch {
    return report;
  }

  for (const name of entries) {
    if (!pattern.test(name)) continue;
    const fullPath = pathLib.join(dir, name);
    try {
      fsImpl.rmSync(fullPath, { recursive: true, force: true });
      report.removed.push(fullPath);
    } catch (err) {
      if (!isLockErrorCode(err && err.code)) {
        report.locked.push(fullPath);
        continue;
      }
      // npm computes deterministic retire directory names (e.g. ".codex-YmTIw2WH").
      // If a previous retire directory still holds a running Windows binary,
      // rename it to a unique stale name on the same volume so npm's next rename
      // does not collide with EPERM and fall back to a failing copyfile.
      if (!deleteOnly && !name.startsWith(stalePrefix)) {
        const archived = uniqueStalePath(dir, stalePrefix, now, fsImpl, pathLib);
        try {
          fsImpl.renameSync(fullPath, archived);
          report.evacuated.push({ from: fullPath, to: archived });
          continue;
        } catch {}
      }
      report.locked.push(fullPath);
    }
  }
  return report;
}

function evacuateStaleNpmRetireEntries(layout, options = {}) {
  if (!layout) return { removed: [], evacuated: [], locked: [] };
  const pkgPattern = new RegExp(`^\\.${escapeRegExp(layout.pkgBase)}-[A-Za-z0-9._-]+$`);
  const pkgReport = sweepMatchingEntries(
    layout.scopeDir,
    pkgPattern,
    `.${layout.pkgBase}-stale-`,
    { ...options, pathLib: layout.pathLib },
  );

  const binAlternatives = layout.binNames.map(escapeRegExp).join("|");
  const binReport = binAlternatives
    ? sweepMatchingEntries(
      layout.prefixDir,
      new RegExp(`^\\.(?:${binAlternatives})(?:\\.(?:cmd|ps1))?-[A-Za-z0-9._-]+$`, "i"),
      `.${layout.pkgBase}-bin-stale-`,
      { ...options, pathLib: layout.pathLib },
    )
    : { removed: [], evacuated: [], locked: [] };

  return {
    removed: [...pkgReport.removed, ...binReport.removed],
    evacuated: [...pkgReport.evacuated, ...binReport.evacuated],
    locked: [...pkgReport.locked, ...binReport.locked],
  };
}

async function runGlobalNpmInstall(npm, packageName, executable, options = {}) {
  const platform = options.platform || process.platform;
  const fsImpl = options.fsImpl || fs;
  const runCommandImpl = options.runCommandImpl || runResolvedCommand;
  const now = Number(options.now) || Date.now();
  const layout = globalNpmPackageLayout(executable, packageName, {
    platform,
    binNames: options.binNames,
  });

  if (platform === "win32" && layout) {
    evacuateStaleNpmRetireEntries(layout, { fsImpl, now });
  }

  const runInstall = () => runCommandImpl(npm, ["install", "-g", `${packageName}@latest`], {
    timeout: UPDATE_TIMEOUT_MS,
    platform,
    comspec: options.comspec,
    env: options.env,
  });

  let result = await runInstall();

  // If npm still hits EBUSY/EPERM retiring the existing Windows package dir,
  // move the active package aside into a fresh unique directory (Windows NTFS
  // allows renaming a directory containing running executables when the target
  // does not exist), perform a clean install, and roll back atomically on error.
  if (!result.ok && platform === "win32" && layout && isNpmBusyError(result)) {
    evacuateStaleNpmRetireEntries(layout, { fsImpl, now: now + 1 });
    if (fsImpl.existsSync(layout.packageDir)) {
      const backupDir = uniqueStalePath(layout.scopeDir, `.${layout.pkgBase}-stale-`, now + 1, fsImpl, layout.pathLib);
      let movedAside = false;
      try {
        fsImpl.renameSync(layout.packageDir, backupDir);
        movedAside = true;
      } catch {}

      if (movedAside) {
        const retried = await runInstall();
        if (retried.ok) {
          try { fsImpl.rmSync(backupDir, { recursive: true, force: true }); } catch {}
          result = retried;
        } else {
          try {
            if (fsImpl.existsSync(layout.packageDir)) {
              fsImpl.rmSync(layout.packageDir, { recursive: true, force: true });
            }
            fsImpl.renameSync(backupDir, layout.packageDir);
          } catch {}
          result = retried;
        }
      }
    }
  }

  if (result.ok && platform === "win32" && layout) {
    evacuateStaleNpmRetireEntries(layout, { fsImpl, now: now + 2, deleteOnly: true });
  }
  return result;
}

async function runCodexUpdate(executable, options = {}) {
  const kind = codexUpdateKind(executable, options.platform || process.platform);
  const pauseImpl = options.withCodexAppServerPausedImpl || withCodexAppServerPaused;
  return pauseImpl(async () => {
    if (kind === "npm") {
      const npm = options.npmExecutable || resolveCommand(["npm"], options);
      if (!npm) return { ok: false, stdout: "", stderr: "", error: "npm-not-found" };
      return runGlobalNpmInstall(npm, "@openai/codex", executable, { ...options, binNames: ["codex"] });
    }
    return runPowerShellInstaller(CODEX_WINDOWS_INSTALLER, options);
  }, { drainTimeoutMs: options.drainTimeoutMs });
}

async function runCopilotUpdate(executable, options = {}) {
  const kind = copilotUpdateKind(executable, options.platform || process.platform);
  if (kind === "npm") {
    const npm = options.npmExecutable || resolveCommand(["npm"], options);
    if (!npm) return { ok: false, stdout: "", stderr: "", error: "npm-not-found" };
    return runGlobalNpmInstall(npm, "@github/copilot", executable, { ...options, binNames: ["copilot"] });
  }
  if (kind === "winget") return runWingetUpdate("GitHub.Copilot", options);
  return { ok: false, stdout: "", stderr: "", error: "unsupported-install-method" };
}

async function runWingetUpdate(packageId, options = {}) {
  const winget = resolveCommand(["winget.exe", "winget"], options);
  if (!winget) return { ok: false, stdout: "", stderr: "", error: "winget-not-found" };
  return runResolvedCommand(winget, [
    "upgrade", "--id", packageId, "--exact", "--accept-source-agreements", "--accept-package-agreements",
  ], { timeout: UPDATE_TIMEOUT_MS, platform: options.platform, env: options.env });
}

async function updateCli(providerId, options = {}) {
  options = withCliEnv(options);
  const spec = resolvedSpec(providerId);
  if (!spec) return { ok: false, providerId: String(providerId || ""), reason: "update-not-supported" };
  const executable = options.executable || resolveCommand(spec.commands, options);
  if (!executable) return { ok: false, providerId: spec.id, reason: "cli-not-found" };
  if (!updateSupportedFor(spec, executable, options)) return { ok: false, providerId: spec.id, reason: "update-not-supported" };

  let result;
  if (spec.updateMethod === "codex-official") result = await runCodexUpdate(executable, options);
  else if (spec.updateMethod === "copilot-official") result = await runCopilotUpdate(executable, options);
  else if (spec.updateMethod === "powershell-installer") result = await runPowerShellInstaller(spec.installerUrl, options);
  else if (spec.updateMethod === "winget") result = await runWingetUpdate(spec.wingetId, options);
  else result = await runResolvedCommand(executable, spec.updateArgs, { timeout: UPDATE_TIMEOUT_MS, platform: options.platform, env: options.env });

  if (!result.ok) {
    return {
      ok: false,
      providerId: spec.id,
      reason: "update-failed",
      error: formatCliUpdateError(spec, result),
    };
  }

  inspectCache = null;
  inspectCacheAt = 0;
  clearProviderCliCache(spec.sourceId);
  const status = await inspectCli(spec.id, { ...options, checkLatest: true });
  return {
    ok: true,
    providerId: spec.id,
    output: result.stdout.trim() || result.stderr.trim(),
    status,
  };
}

async function installCli(providerId, options = {}) {
  options = withCliEnv(options);
  const spec = resolvedSpec(providerId);
  if (!spec || !installSupportedFor(spec, options)) {
    return { ok: false, providerId: String(providerId || ""), reason: "install-not-supported" };
  }

  const existing = options.executable || resolveCommand(spec.commands, options);
  if (existing) {
    const status = await inspectCli(spec.id, { ...options, executable: existing, checkLatest: true });
    return { ok: true, alreadyInstalled: true, providerId: spec.id, status };
  }

  const installerImpl = options.runPowerShellInstallerImpl || runPowerShellInstaller;
  const result = await installerImpl(spec.installerUrl, options);
  if (!result || !result.ok) {
    return {
      ok: false,
      providerId: spec.id,
      reason: "install-failed",
      error: (result && (String(result.stderr || "").trim() || String(result.stdout || "").trim() || result.error)) || "CLI install failed",
    };
  }

  inspectCache = null;
  inspectCacheAt = 0;
  clearProviderCliCache(spec.sourceId);
  const status = await inspectCli(spec.id, { ...options, checkLatest: true });
  if (!status || status.installed !== true) {
    return {
      ok: false,
      providerId: spec.id,
      reason: "installed-binary-not-found",
      error: "설치 후 CLI 실행 파일을 찾지 못했습니다.",
      status,
    };
  }
  return {
    ok: true,
    providerId: spec.id,
    output: String(result.stdout || "").trim() || String(result.stderr || "").trim(),
    status,
  };
}

function clearCliInspectionCache() {
  inspectCache = null;
  inspectCacheAt = 0;
}

async function maybeAutoUpdateCli(options = {}) {
  const settings = options.settings || {};
  if (settings.cliAutoUpdate !== true) {
    return { attempted: false, reason: "disabled", results: [] };
  }
  if (autoUpdateInFlight) return autoUpdateInFlight;

  const work = (async () => {
    const inspectImpl = options.inspectAllCli || inspectAllCli;
    const updateImpl = options.updateCli || updateCli;
    const now = Number(options.now) || Date.now();
    const retryMs = Number.isFinite(Number(options.retryMs)) ? Number(options.retryMs) : AUTO_UPDATE_RETRY_MS;
    const statuses = Array.isArray(options.statuses)
      ? options.statuses
      : await inspectImpl({
        force: options.force === true,
        checkLatest: true,
        ...(options.inspectOptions || {}),
      });
    const candidates = (Array.isArray(statuses) ? statuses : []).filter(isCliAutoUpdateCandidate);
    if (!candidates.length) return { attempted: false, reason: "no-updates", results: [], statuses };

    const results = [];
    for (const candidate of candidates) {
      const previous = autoUpdateAttempts.get(candidate.providerId);
      if (previous && now - Number(previous.at || 0) < retryMs) {
        results.push({
          ok: false,
          skipped: true,
          providerId: candidate.providerId,
          reason: "cooldown",
        });
        continue;
      }
      const result = await updateImpl(candidate.providerId, options.updateOptions || {});
      autoUpdateAttempts.set(candidate.providerId, {
        at: now,
        ok: !!(result && result.ok),
      });
      results.push(result);
    }
    return { attempted: true, reason: "updated", results, statuses };
  })();

  autoUpdateInFlight = work;
  try {
    return await work;
  } finally {
    if (autoUpdateInFlight === work) autoUpdateInFlight = null;
  }
}

module.exports = {
  CLI_SPECS,
  CODEX_WINDOWS_INSTALLER,
  GROK_WINDOWS_INSTALLER,
  CURSOR_WINDOWS_INSTALLER,
  ANTIGRAVITY_WINDOWS_INSTALLER,
  GROK_STABLE_VERSION,
  ANTIGRAVITY_WINDOWS_MANIFEST,
  GITHUB_CLI_LATEST_RELEASE,
  extractVersion,
  versionFromGrokUpdateCheck,
  compareVersions,
  resolvedSpec,
  runResolvedCommand,
  fetchText,
  latestNpmVersion,
  versionFromCursorInstaller,
  versionFromGithubRelease,
  versionFromManifest,
  latestVersionFor,
  codexUpdateKind,
  copilotUpdateKind,
  updateSupportedFor,
  installSupportedFor,
  inspectCli,
  inspectAllCli,
  runPowerShellInstaller,
  isNpmBusyError,
  extractLockedFileName,
  formatCliUpdateError,
  globalNpmPackageLayout,
  evacuateStaleNpmRetireEntries,
  runGlobalNpmInstall,
  runCodexUpdate,
  runCopilotUpdate,
  runWingetUpdate,
  updateCli,
  installCli,
  clearCliInspectionCache,
  AUTO_UPDATE_RETRY_MS,
  withCliEnv,
  isCliAutoUpdateCandidate,
  clearCliAutoUpdateAttempts,
  maybeAutoUpdateCli,
};
