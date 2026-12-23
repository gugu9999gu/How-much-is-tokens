const fs = require("fs");
const path = require("path");
const { spawn, execFile, execFileSync } = require("child_process");
const { home } = require("./paths");
const { preferredWindowsCommand } = require("./credential-login");

const MAX_OUTPUT_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;
const CHILD_EXIT_GRACE_MS = 150;
const EXECUTABLE_CACHE_MS = 5 * 60 * 1000;
const activeAppServers = new Set();
let appServerPauseDepth = 0;
let cachedCodexExecutable = null;

function clearCodexExecutableCache() {
  cachedCodexExecutable = null;
}

function safeStdinWrite(child, line) {
  if (!child || !child.stdin || typeof child.stdin.write !== "function") return false;
  try {
    return child.stdin.write(line);
  } catch {
    return false;
  }
}

function ignoreStdinErrors(child) {
  if (child && child.stdin && typeof child.stdin.on === "function") {
    child.stdin.on("error", () => {});
  }
}

function isCodexAppServerPaused() {
  return appServerPauseDepth > 0;
}

function terminateChildTree(child, options = {}) {
  if (!child) return;
  const platform = options.platform || process.platform;
  const execImpl = options.execFileImpl || execFile;
  try { child.kill(); } catch {}
  if (platform === "win32" && Number.isInteger(child.pid) && child.pid > 0 && child.exitCode == null && child.signalCode == null) {
    try {
      execImpl("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
        windowsHide: true,
        timeout: 5_000,
      }, () => {});
    } catch {}
  }
}

function trackAppServerChild(child) {
  if (!child) return child;
  activeAppServers.add(child);
  const untrack = () => activeAppServers.delete(child);
  if (typeof child.once === "function") {
    child.once("exit", untrack);
    child.once("close", untrack);
    child.once("error", untrack);
  }
  return child;
}

function closeAppServerChild(child, options = {}) {
  if (!child) return;
  try { child.stdin?.end(); } catch {}
  const graceMs = Number.isFinite(Number(options.graceMs)) ? Math.max(0, Number(options.graceMs)) : CHILD_EXIT_GRACE_MS;
  let settled = child.exitCode != null || child.signalCode != null;
  if (settled) {
    activeAppServers.delete(child);
    return;
  }
  const killer = setTimeout(() => {
    if (!settled) terminateChildTree(child, options);
  }, graceMs);
  if (killer.unref) killer.unref();
  const clear = () => {
    settled = true;
    clearTimeout(killer);
    activeAppServers.delete(child);
  };
  if (typeof child.once === "function") {
    child.once("exit", clear);
    child.once("close", clear);
    child.once("error", clear);
  }
}

function drainActiveAppServers(timeoutMs = 1_500, options = {}) {
  const children = [...activeAppServers];
  if (!children.length) return Promise.resolve();
  return new Promise((resolve) => {
    let remaining = children.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(50, Number(timeoutMs) || 1_500));
    for (const child of children) {
      const onDone = () => {
        remaining -= 1;
        if (remaining <= 0) finish();
      };
      if (!child || child.exitCode != null || child.signalCode != null) {
        activeAppServers.delete(child);
        onDone();
        continue;
      }
      if (typeof child.once === "function") {
        child.once("exit", onDone);
        child.once("close", onDone);
        child.once("error", onDone);
      } else {
        onDone();
      }
      try { child.stdin?.end(); } catch {}
      terminateChildTree(child, options);
    }
  });
}

async function withCodexAppServerPaused(work, options = {}) {
  appServerPauseDepth += 1;
  try {
    await drainActiveAppServers(options.drainTimeoutMs, options);
    return await work();
  } finally {
    appServerPauseDepth = Math.max(0, appServerPauseDepth - 1);
  }
}

function commandOutput(command, args) {
  try {
    return String(execFileSync(command, args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    }) || "");
  } catch {
    return "";
  }
}

function nativeCodexExecutable(shimPath, platform = process.platform, arch = process.arch) {
  if (!shimPath || platform !== "win32") return null;
  const vendorArch = arch === "arm64" ? "arm64" : "x64";
  const triple = arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  const exe = path.resolve(
    path.dirname(shimPath),
    "node_modules",
    "@openai",
    "codex",
    "node_modules",
    "@openai",
    `codex-win32-${vendorArch}`,
    "vendor",
    triple,
    "bin",
    "codex.exe",
  );
  try {
    if (fs.existsSync(exe)) return exe;
  } catch {}
  return null;
}

function resolveCodexExecutable() {
  const explicit = process.env.CODEX_BIN || "";
  if (explicit) {
    const foundExplicit = String(explicit).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const preferredExplicit = process.platform === "win32" ? preferredWindowsCommand(foundExplicit) : (foundExplicit[0] || null);
    return nativeCodexExecutable(preferredExplicit) || preferredExplicit || null;
  }

  const now = Date.now();
  if (cachedCodexExecutable && now - cachedCodexExecutable.at < EXECUTABLE_CACHE_MS) {
    if (!cachedCodexExecutable.path) return null;
    try {
      if (fs.existsSync(cachedCodexExecutable.path)) return cachedCodexExecutable.path;
    } catch {}
    cachedCodexExecutable = null;
  }

  const output = process.platform === "win32"
    ? commandOutput("where.exe", ["codex"])
    : commandOutput("which", ["codex"]);
  const found = String(output || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const preferred = process.platform === "win32" ? preferredWindowsCommand(found) : (found[0] || null);
  const resolved = nativeCodexExecutable(preferred) || preferred || null;
  cachedCodexExecutable = { at: now, path: resolved };
  return resolved;
}

function spawnAppServer(executable, spawnImpl = spawn, runtime = {}) {
  const options = {
    cwd: runtime.cwd || home(),
    env: runtime.env || process.env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  };
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(executable)) {
    const comspec = process.env.ComSpec || "cmd.exe";
    const commandLine = `"${String(executable).replace(/"/g, '""')}" app-server`;
    return spawnImpl(comspec, ["/d", "/s", "/c", commandLine], options);
  }
  return spawnImpl(executable, ["app-server"], options);
}

function rpcLine(method, id, params) {
  const message = { method };
  if (id != null) message.id = id;
  if (params !== undefined) message.params = params;
  return `${JSON.stringify(message)}\n`;
}

function refreshManagedAuth(options = {}) {
  if (isCodexAppServerPaused() && options.allowWhilePaused !== true) {
    return Promise.resolve({ ok: false, reason: "codex-updating" });
  }
  const executable = options.executable || resolveCodexExecutable();
  if (!executable) return Promise.resolve({ ok: false, reason: "codex-not-found" });
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const spawnImpl = options.spawnImpl || spawn;
  const runtime = { env: options.env, cwd: options.cwd };

  return new Promise((resolve) => {
    let child;
    let stdout = "";
    let stderr = "";
    let done = false;
    let initialized = false;

    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeAppServerChild(child);
      resolve(result);
    };

    const timer = setTimeout(() => finish({ ok: false, reason: "timeout" }), timeoutMs);
    if (timer.unref) timer.unref();

    try {
      child = trackAppServerChild(spawnAppServer(executable, spawnImpl, runtime));
      ignoreStdinErrors(child);
    } catch (err) {
      finish({ ok: false, reason: "spawn-failed", error: err.message });
      return;
    }

    child.on("error", (err) => finish({ ok: false, reason: "spawn-failed", error: err.message }));
    child.on("exit", (code) => {
      if (!done) finish({ ok: false, reason: "early-exit", code, error: stderr.trim().slice(0, 300) });
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      if (Buffer.byteLength(stderr, "utf8") > MAX_OUTPUT_BYTES) stderr = stderr.slice(-MAX_OUTPUT_BYTES / 2);
    });

    const consumeLine = (line) => {
      if (!line.trim()) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }

      if (message.id === 0) {
        if (message.error) {
          finish({ ok: false, reason: "initialize-error", error: message.error.message || String(message.error) });
          return;
        }
        if (initialized) return;
        initialized = true;
        safeStdinWrite(child, rpcLine("initialized", null, {}));
        // Official stable API: force Codex to refresh its managed ChatGPT OAuth
        // token and persist the rotated credentials itself. No model turn is run.
        safeStdinWrite(child, rpcLine("account/read", 1, { refreshToken: true }));
        return;
      }

      if (message.id === 1) {
        if (message.error) {
          finish({ ok: false, reason: "refresh-error", error: message.error.message || String(message.error) });
          return;
        }
        const account = message.result && message.result.account;
        if (!account || account.type !== "chatgpt") {
          finish({ ok: false, reason: "not-chatgpt", account: account || null });
          return;
        }
        finish({ ok: true, account });
      }
    };

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
      if (Buffer.byteLength(stdout, "utf8") > MAX_OUTPUT_BYTES) {
        finish({ ok: false, reason: "output-limit" });
        return;
      }
      while (true) {
        const index = stdout.indexOf("\n");
        if (index < 0) break;
        const line = stdout.slice(0, index).replace(/\r$/, "");
        stdout = stdout.slice(index + 1);
        consumeLine(line);
      }
    });

    safeStdinWrite(child, rpcLine("initialize", 0, {
      clientInfo: {
        name: "how_much_is_tokens",
        title: "How much is tokens",
        version: "1.0.22",
      },
    }));
  });
}

module.exports = {
  MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_MS,
  CHILD_EXIT_GRACE_MS,
  EXECUTABLE_CACHE_MS,
  isCodexAppServerPaused,
  clearCodexExecutableCache,
  safeStdinWrite,
  ignoreStdinErrors,
  terminateChildTree,
  trackAppServerChild,
  closeAppServerChild,
  drainActiveAppServers,
  withCodexAppServerPaused,
  nativeCodexExecutable,
  resolveCodexExecutable,
  spawnAppServer,
  rpcLine,
  refreshManagedAuth,
};
