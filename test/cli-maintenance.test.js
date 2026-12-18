const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  CLI_SPECS,
  CODEX_WINDOWS_INSTALLER,
  GROK_WINDOWS_INSTALLER,
  CURSOR_WINDOWS_INSTALLER,
  ANTIGRAVITY_WINDOWS_INSTALLER,
  ANTIGRAVITY_WINDOWS_MANIFEST,
  extractVersion,
  versionFromGrokUpdateCheck,
  compareVersions,
  resolvedSpec,
  runResolvedCommand,
  codexUpdateKind,
  copilotUpdateKind,
  versionFromCursorInstaller,
  versionFromGithubRelease,
  versionFromManifest,
  latestVersionFor,
  installSupportedFor,
  installCli,
  isNpmBusyError,
  extractLockedFileName,
  formatCliUpdateError,
  globalNpmPackageLayout,
  evacuateStaleNpmRetireEntries,
  runGlobalNpmInstall,
  runCodexUpdate,
  isCliAutoUpdateCandidate,
  maybeAutoUpdateCli,
  clearCliAutoUpdateAttempts,
} = require("../lib/cli-maintenance");
const { isCodexAppServerPaused } = require("../lib/codex-app-server");
const { posixCommandEnv } = require("../lib/credential-login");

assert.strictEqual(extractVersion("codex-cli 1.2.3"), "1.2.3");
assert.strictEqual(extractVersion("claude version v2.1.7-beta.1"), "2.1.7-beta.1");
assert.strictEqual(extractVersion("agent 2026.08.04-aaa8809"), "2026.08.04-aaa8809");
assert.strictEqual(extractVersion("no version here"), null);
assert.strictEqual(versionFromGrokUpdateCheck("Grok Build - v0.3.1 (latest: 0.3.7)"), "0.3.7", "Grok updater must compare against latest, not the current version printed first");
assert.strictEqual(versionFromGrokUpdateCheck("latest: v1.2.3-beta.1"), "1.2.3-beta.1");
assert.strictEqual(compareVersions("1.2.3", "1.2.4"), -1);
assert.strictEqual(compareVersions("1.3.0", "1.2.9"), 1);
assert.strictEqual(compareVersions("2.0.0-beta.1", "2.0.0"), -1);
assert.strictEqual(compareVersions("2026.08.03-aaa", "2026.08.04-bbb"), -1);
assert.strictEqual(compareVersions("2.0.0", "2.0.0"), 0);

assert.strictEqual(CLI_SPECS.codex.updateMethod, "codex-official");
assert.strictEqual(CLI_SPECS.codex.updateArgs, undefined);
assert.strictEqual(CODEX_WINDOWS_INSTALLER, "https://chatgpt.com/codex/install.ps1");
assert.strictEqual(GROK_WINDOWS_INSTALLER, "https://x.ai/cli/install.ps1");
assert.strictEqual(CURSOR_WINDOWS_INSTALLER, "https://cursor.com/install?win32=true");
assert.strictEqual(ANTIGRAVITY_WINDOWS_INSTALLER, "https://antigravity.google/cli/install.ps1");
assert.ok(ANTIGRAVITY_WINDOWS_MANIFEST.includes("manifests/windows_amd64.json"));

assert.deepStrictEqual(CLI_SPECS.grok.latestCommand, ["update", "--check"], "Grok latest-version detection must use its documented updater command");
assert.strictEqual(CLI_SPECS.grok.latestParser, "grok-update-check");
assert.deepStrictEqual(CLI_SPECS.grok.updateArgs, ["update"]);
assert.deepStrictEqual(CLI_SPECS.copilot.commands, ["copilot"], "Copilot maintenance must target the standalone Copilot CLI, not the legacy gh extension");
assert.strictEqual(CLI_SPECS.copilot.npmPackage, "@github/copilot");
assert.strictEqual(CLI_SPECS.copilot.updateMethod, "copilot-official");
assert.strictEqual(CLI_SPECS.copilot.autoUpdate, true);
assert.strictEqual(CLI_SPECS.antigravity.updateMethod, "powershell-installer");
assert.strictEqual(CLI_SPECS.antigravity.installSupported, true);
assert.strictEqual(CLI_SPECS.antigravity.autoUpdate, true);
assert.strictEqual(installSupportedFor(CLI_SPECS.antigravity, {
  platform: "win32",
  execFileSyncImpl: (_cmd, args) => (args[0] === "powershell.exe" ? "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\r\n" : ""),
}), true);
assert.strictEqual(installSupportedFor(CLI_SPECS.antigravity, { platform: "darwin" }), false);
assert.strictEqual(installSupportedFor(CLI_SPECS.codex, { platform: "win32" }), false);
assert.deepStrictEqual(CLI_SPECS.claude.updateArgs, ["update"]);
assert.deepStrictEqual(CLI_SPECS.cursor.updateArgs, ["update"]);
assert.strictEqual(CLI_SPECS.cursor.autoUpdate, true);
assert.strictEqual(resolvedSpec("grokbot").sourceId, "cursor");
assert.deepStrictEqual(resolvedSpec("grokbot").commands, ["cursor-agent", "agent"]);
assert.strictEqual(resolvedSpec("openrouter"), null);

assert.strictEqual(versionFromCursorInstaller("$version = '2026.08.04-aaa8809'"), "2026.08.04-aaa8809");
assert.strictEqual(versionFromGithubRelease(JSON.stringify({ tag_name: "v2.82.1" })), "2.82.1");
assert.strictEqual(versionFromManifest(JSON.stringify({ version: "1.2.3", url: "https://example.invalid/agy.exe" })), "1.2.3");
assert.strictEqual(versionFromManifest(JSON.stringify({ url: "https://storage.example/1.4.5/windows_amd64/agy.exe" })), "1.4.5");

assert.strictEqual(codexUpdateKind("C:\\Users\\test\\AppData\\Roaming\\npm\\codex.cmd", "win32"), "npm");
assert.strictEqual(codexUpdateKind("C:\\Users\\test\\.local\\bin\\codex.exe", "win32"), "windows-installer");
assert.strictEqual(copilotUpdateKind("C:\\Users\\test\\AppData\\Roaming\\npm\\copilot.cmd", "win32"), "npm");
assert.strictEqual(copilotUpdateKind("C:\\Users\\test\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe", "win32"), "winget");
assert.strictEqual(copilotUpdateKind("C:\\Tools\\copilot.exe", "win32"), null, "unknown install methods must not expose an unsafe update button");

assert.strictEqual(isCliAutoUpdateCandidate({
  providerId: "codex",
  installed: true,
  updateAvailable: true,
  updateSupported: true,
}), true, "Codex must auto-update when an update is available and supported");
assert.strictEqual(isCliAutoUpdateCandidate({
  providerId: "claude",
  installed: true,
  updateAvailable: true,
  updateSupported: true,
}), true, "Claude Code must auto-update when an update is available and supported");
assert.strictEqual(isCliAutoUpdateCandidate({
  providerId: "grokbot",
  sourceId: "cursor",
  installed: true,
  updateAvailable: true,
  updateSupported: true,
}), false, "alias CLIs must not be updated twice");
assert.strictEqual(isCliAutoUpdateCandidate({
  providerId: "codex",
  installed: true,
  updateAvailable: false,
  updateSupported: true,
}), false, "up-to-date CLIs must not be updated");

const posixPath = posixCommandEnv({ PATH: "/usr/bin:/bin" }, { platform: "darwin", homeDir: "/Users/test" }).PATH;
assert.ok(posixPath.includes("/opt/homebrew/bin"), "macOS CLI lookup must include Homebrew");
assert.ok(posixPath.includes("/Users/test/.local/bin"), "macOS CLI lookup must include the user local bin");
assert.deepStrictEqual(
  posixCommandEnv({ PATH: "C:\\Windows" }, { platform: "win32" }),
  { PATH: "C:\\Windows" },
  "Windows command lookup must keep the original PATH",
);

Promise.all([
  latestVersionFor(CLI_SPECS.cursor, { fetchTextImpl: async () => "$version = '2026.09.01-bbbbbbb'" }),
  latestVersionFor(CLI_SPECS.antigravity, { fetchTextImpl: async () => JSON.stringify({ version: "1.2.8" }) }),
]).then((versions) => {
  assert.deepStrictEqual(versions, ["2026.09.01-bbbbbbb", "1.2.8"]);
  return runResolvedCommand(process.execPath, ["--version"]);
}).then((result) => {
  assert.strictEqual(result.ok, true);
  assert.ok(extractVersion(result.stdout));
  return runResolvedCommand(process.execPath, ["bad arg with spaces"]);
}).then(async (invalid) => {
  assert.strictEqual(invalid.ok, false);
  assert.strictEqual(invalid.error, "invalid-command-arg");

  clearCliAutoUpdateAttempts();
  const disabled = await maybeAutoUpdateCli({
    settings: { cliAutoUpdate: false },
    statuses: [{ providerId: "codex", installed: true, updateAvailable: true, updateSupported: true }],
    updateCli: async () => ({ ok: true, providerId: "codex" }),
  });
  assert.strictEqual(disabled.attempted, false);
  assert.strictEqual(disabled.reason, "disabled");

  const updatedIds = [];
  const statuses = [
    { providerId: "codex", installed: true, updateAvailable: true, updateSupported: true },
    { providerId: "claude", installed: true, updateAvailable: true, updateSupported: true },
    { providerId: "grokbot", sourceId: "cursor", installed: true, updateAvailable: true, updateSupported: true },
    { providerId: "cursor", installed: true, updateAvailable: false, updateSupported: true, autoUpdate: true },
  ];
  const updated = await maybeAutoUpdateCli({
    settings: { cliAutoUpdate: true },
    statuses,
    updateCli: async (providerId) => {
      updatedIds.push(providerId);
      return { ok: true, providerId };
    },
  });
  assert.strictEqual(updated.attempted, true);
  assert.deepStrictEqual(updatedIds, ["codex", "claude"]);

  clearCliAutoUpdateAttempts();
  const retriedIds = [];
  const cooldown = await maybeAutoUpdateCli({
    settings: { cliAutoUpdate: true },
    now: 1_000,
    retryMs: 60_000,
    statuses: [{ providerId: "codex", installed: true, updateAvailable: true, updateSupported: true }],
    updateCli: async (providerId) => {
      retriedIds.push(providerId);
      return { ok: false, providerId, reason: "update-failed" };
    },
  });
  assert.strictEqual(cooldown.attempted, true);
  const skipped = await maybeAutoUpdateCli({
    settings: { cliAutoUpdate: true },
    now: 2_000,
    retryMs: 60_000,
    statuses: [{ providerId: "codex", installed: true, updateAvailable: true, updateSupported: true }],
    updateCli: async (providerId) => {
      retriedIds.push(providerId);
      return { ok: true, providerId };
    },
  });
  assert.strictEqual(skipped.results[0].reason, "cooldown");
  assert.deepStrictEqual(retriedIds, ["codex"]);

  const unsupportedInstall = await installCli("codex", { platform: "win32" });
  assert.strictEqual(unsupportedInstall.ok, false);
  assert.strictEqual(unsupportedInstall.reason, "install-not-supported");

  let installedUrl = null;
  let agyPresent = false;
  const failedInstall = await installCli("antigravity", {
    platform: "win32",
    env: { LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local" },
    execFileSyncImpl: (_cmd, args) => (args[0] === "powershell.exe" ? "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\r\n" : ""),
    existsSyncImpl: () => false,
    runPowerShellInstallerImpl: async (url) => {
      installedUrl = url;
      return { ok: false, stdout: "", stderr: "network error", error: "network error" };
    },
  });
  assert.strictEqual(installedUrl, ANTIGRAVITY_WINDOWS_INSTALLER);
  assert.strictEqual(failedInstall.ok, false);
  assert.strictEqual(failedInstall.reason, "install-failed");

  const okInstall = await installCli("antigravity", {
    platform: "win32",
    env: { LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local" },
    execFileSyncImpl: (_cmd, args) => {
      if (args[0] === "powershell.exe") return "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\r\n";
      if (args[0] === "agy" && agyPresent) return `${process.execPath}\r\n`;
      return "";
    },
    existsSyncImpl: () => false,
    runPowerShellInstallerImpl: async (url) => {
      assert.strictEqual(url, ANTIGRAVITY_WINDOWS_INSTALLER);
      agyPresent = true;
      return { ok: true, stdout: "Antigravity CLI installed", stderr: "" };
    },
    fetchTextImpl: async () => JSON.stringify({ version: "1.5.25" }),
  });
  assert.strictEqual(okInstall.ok, true, "installCli should succeed and detect freshly installed agy binary");
  assert.strictEqual(okInstall.status.installed, true);

  // Real-world Windows npm EBUSY detection & user-friendly error copy.
  const ebusySample = "npm error code EBUSY\nnpm error syscall copyfile\nnpm error errno -4082\nnpm error EBUSY: resource busy or locked, copyfile 'C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex-code-mode-host.exe' -> 'C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@openai\\.codex-YmTIw2WH\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex-code-mode-host.exe'";
  assert.strictEqual(isNpmBusyError({ stderr: ebusySample }), true);
  assert.strictEqual(extractLockedFileName(ebusySample), "codex-code-mode-host.exe");
  const formattedBusy = formatCliUpdateError(CLI_SPECS.codex, { stderr: ebusySample });
  assert.ok(formattedBusy.includes("codex-code-mode-host.exe"));
  assert.ok(formattedBusy.includes("잠겨"), "EBUSY must surface actionable Korean guidance instead of raw npm stack traces");
  assert.strictEqual(isNpmBusyError({ stderr: "npm error E404 Not Found" }), false);

  const winLayout = globalNpmPackageLayout("C:\\Users\\test\\AppData\\Roaming\\npm\\codex.cmd", "@openai/codex", { platform: "win32", binNames: ["codex"] });
  assert.strictEqual(winLayout.scopeDir, "C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@openai");
  assert.strictEqual(winLayout.packageDir, "C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex");

  // Stale npm retire directory cleanup & locked retire evacuation.
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "how-tokens-npm-retire-"));
  const npmRoot = path.join(tempBase, "npm");
  try {
    const scopeDir = path.join(npmRoot, "node_modules", "@openai");
    const pkgDir = path.join(scopeDir, "codex");
    const staleDir = path.join(scopeDir, ".codex-YmTIw2WH");
    const unrelatedDir = path.join(scopeDir, "other-pkg");
    const staleShim = path.join(npmRoot, ".codex.cmd-WWfarxpB");
    const realShim = path.join(npmRoot, "codex.cmd");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.mkdirSync(staleDir, { recursive: true });
    fs.mkdirSync(unrelatedDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, "marker.txt"), "old-codex", "utf8");
    fs.writeFileSync(path.join(staleDir, "leftover.exe"), "stale", "utf8");
    fs.writeFileSync(staleShim, "@echo off\r\n", "utf8");
    fs.writeFileSync(realShim, "@echo off\r\n", "utf8");

    const layout = globalNpmPackageLayout(realShim, "@openai/codex", { platform: "win32", binNames: ["codex"] });
    const cleaned = evacuateStaleNpmRetireEntries(layout, { now: 1_700_000_000_000 });
    assert.ok(cleaned.removed.includes(staleDir), "stale deterministic npm retire dir must be removed before install");
    assert.ok(cleaned.removed.includes(staleShim), "stale npm bin retire shim must be removed before install");
    assert.strictEqual(fs.existsSync(pkgDir), true, "active package dir must stay intact");
    assert.strictEqual(fs.existsSync(unrelatedDir), true, "unrelated sibling packages must stay untouched");
    assert.strictEqual(fs.existsSync(realShim), true, "active codex.cmd shim must stay intact");

    // Simulate locked .codex-YmTIw2WH that throws EBUSY on rmSync -> must be renamed out of npm's deterministic path.
    fs.mkdirSync(staleDir, { recursive: true });
    const simulatedLockedFs = {
      existsSync: (p) => fs.existsSync(p),
      readdirSync: (p) => fs.readdirSync(p),
      renameSync: (from, to) => fs.renameSync(from, to),
      rmSync: (target, opts) => {
        if (target === staleDir) {
          const err = new Error("EBUSY");
          err.code = "EBUSY";
          throw err;
        }
        return fs.rmSync(target, opts);
      },
    };
    const evacuated = evacuateStaleNpmRetireEntries(layout, { fsImpl: simulatedLockedFs, now: 1_700_000_000_001 });
    assert.strictEqual(evacuated.evacuated.length, 1, "locked deterministic retire dir must be renamed out of npm's way");
    assert.strictEqual(fs.existsSync(staleDir), false, "original deterministic retire path must be clear");
    assert.strictEqual(fs.existsSync(evacuated.evacuated[0].to), true);
    fs.rmSync(evacuated.evacuated[0].to, { recursive: true, force: true });

    // EBUSY retry: first npm install fails with EBUSY, pre-retire moves pkgDir aside, second install succeeds.
    let attempts = 0;
    const retryOk = await runGlobalNpmInstall("C:\\Tools\\npm.cmd", "@openai/codex", realShim, {
      platform: "win32",
      now: 1_700_000_000_010,
      binNames: ["codex"],
      runCommandImpl: async () => {
        attempts += 1;
        if (attempts === 1) return { ok: false, stdout: "", stderr: ebusySample, error: "EBUSY" };
        assert.strictEqual(fs.existsSync(pkgDir), false, "retry install must run with packageDir moved aside");
        fs.mkdirSync(pkgDir, { recursive: true });
        fs.writeFileSync(path.join(pkgDir, "marker.txt"), "new-codex", "utf8");
        return { ok: true, stdout: "changed 1 package", stderr: "" };
      },
    });
    assert.strictEqual(retryOk.ok, true);
    assert.strictEqual(attempts, 2);
    assert.strictEqual(fs.readFileSync(path.join(pkgDir, "marker.txt"), "utf8"), "new-codex");

    // EBUSY retry failure must atomically roll back the existing packageDir so Codex CLI is never lost.
    let failAttempts = 0;
    const retryRollback = await runGlobalNpmInstall("C:\\Tools\\npm.cmd", "@openai/codex", realShim, {
      platform: "win32",
      now: 1_700_000_000_020,
      binNames: ["codex"],
      runCommandImpl: async () => {
        failAttempts += 1;
        if (failAttempts === 1) return { ok: false, stdout: "", stderr: ebusySample, error: "EBUSY" };
        return { ok: false, stdout: "", stderr: "network timeout", error: "network timeout" };
      },
    });
    assert.strictEqual(retryRollback.ok, false);
    assert.strictEqual(failAttempts, 2);
    assert.strictEqual(fs.readFileSync(path.join(pkgDir, "marker.txt"), "utf8"), "new-codex", "failed retry must restore the previous Codex installation");

    // runCodexUpdate must pause widget-owned codex app-server calls during update.
    let observedPaused = false;
    const pausedUpdate = await runCodexUpdate(realShim, {
      platform: "win32",
      npmExecutable: "C:\\Tools\\npm.cmd",
      runCommandImpl: async () => {
        observedPaused = isCodexAppServerPaused();
        return { ok: true, stdout: "ok", stderr: "" };
      },
    });
    assert.strictEqual(pausedUpdate.ok, true);
    assert.strictEqual(observedPaused, true, "Codex app-server polling must be paused while npm updates Codex");
    assert.strictEqual(isCodexAppServerPaused(), false);
  } finally {
    fs.rmSync(tempBase, { recursive: true, force: true });
  }

  console.log("CLI maintenance tests passed");
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
