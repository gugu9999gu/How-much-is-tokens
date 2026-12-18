const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  bucketLabel,
  windowsForAccount,
  isEmptyAnonymousAccount,
  buildUsageResult,
} = require("../lib/providers/antigravity");
const { commandForBridge, launcherScript, powershellBridgeScript, LAUNCHER_MARKER } = require("../lib/antigravity-bridge");

assert.strictEqual(bucketLabel("gemini-weekly"), "Gemini 주간 한도");
assert.strictEqual(bucketLabel("3p-5h"), "Claude/GPT 5시간 한도");
assert.strictEqual(bucketLabel("gemini-argon-wtu-weekly"), "Gemini 4 Argon 주간 한도");
assert.strictEqual(bucketLabel("gemini-4-argon-5h"), "Gemini 4 Argon 5시간 한도");

const windows = windowsForAccount({
  id: "abc123",
  label: "de***@gmail.com",
  observedAt: "2026-09-01T00:00:00Z",
  quota: {
    "gemini-weekly": {
      remaining_fraction: 0.64,
      reset_time: "2026-09-07T00:00:00Z",
    },
    "3p-5h": {
      remaining_fraction: 0.31,
      reset_in_seconds: 3600,
    },
    disabled: {
      remaining_fraction: 0.9,
      disabled: true,
    },
  },
}, Date.parse("2026-09-01T00:01:00Z"));

assert.strictEqual(windows.length, 2);
assert.strictEqual(windows[0].remainingPct, 64);
assert.strictEqual(windows[1].remainingPct, 31);
assert.match(windows[0].label, /de\*\*\*@gmail\.com/);

const statusCommand = commandForBridge();
assert.match(statusCommand, /^cmd\.exe \/d \/c /);
assert.ok(statusCommand.includes(LAUNCHER_MARKER));
assert.ok(!statusCommand.includes("-File \""), "Antigravity command must not contain a quoted PowerShell -File path");
assert.match(launcherScript(), /powershell\.exe .* -File "/);


const independentModels = windowsForAccount({
  id: "abc123",
  label: "de***@gmail.com",
  observedAt: "2026-11-23T00:00:00Z",
  quota: {
    "gemini-weekly": { remaining_fraction: 0.8 },
    "gemini-argon-wtu-weekly": { remaining_fraction: 0.22 },
  },
}, Date.parse("2026-11-23T00:01:00Z"));
assert.strictEqual(independentModels.length, 2);
assert.ok(independentModels.some((win) => win.label.includes("Gemini 4 Argon 주간 한도") && win.remainingPct === 22));

const unknownAccount = { id: "a", label: "Google", observedAt: "2026-09-01T00:00:00Z",
  quota: { "gemini-weekly": { remaining_fraction: 1 }, "gemini-5h": { remaining_fraction: true, reset_in_seconds: 3600 } } };
const unknownRows = windowsForAccount(unknownAccount, Date.parse("2026-09-01T00:01:00Z"));
assert.strictEqual(unknownRows.length, 2);
assert.ok(unknownRows.every((win) => win.remainingPct == null && win.usedPct == null));
const confirmedAccount = { ...unknownAccount, quota: { "gemini-weekly": { remaining_fraction: 1, reset_in_seconds: 86400 } } };
assert.strictEqual(windowsForAccount(confirmedAccount, Date.parse("2026-09-01T00:01:00Z"))[0].remainingPct, 100);
assert.strictEqual(windowsForAccount(confirmedAccount, Date.parse("2026-09-01T00:16:00Z"))[0].remainingPct, null);
const absent = windowsForAccount({ ...unknownAccount, quota: {} }, Date.parse("2026-09-01T00:01:00Z"));
assert.strictEqual(absent[0].id, "a-gemini-undetected");
assert.strictEqual(absent[0].remainingPct, null);

// Official agy unstarted-window epoch sentinel ("1970-01-01T00:00:00Z", reset_in_seconds: 0)
// must resolve as 100% when fresh, and still drop to null when the snapshot is stale.
const unstartedAccount = {
  id: "fa822b323f4a",
  label: "gy***@gmail.com",
  observedAt: "2026-12-01T13:30:51Z",
  quota: {
    "3p-5h": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z", reset_in_seconds: 0, disabled: false },
    "gemini-5h": { remaining_fraction: 0.7, reset_time: "2026-12-01T16:12:13Z", reset_in_seconds: 9683, disabled: false },
  },
};
const freshUnstarted = windowsForAccount(unstartedAccount, Date.parse("2026-12-01T13:31:00Z"));
assert.strictEqual(freshUnstarted.find((win) => win.id.endsWith("-3p-5h")).remainingPct, 100);
assert.strictEqual(freshUnstarted.find((win) => win.id.endsWith("-3p-5h")).resetAt, null);
const staleUnstarted = windowsForAccount(unstartedAccount, Date.parse("2026-12-01T14:00:00Z"));
assert.strictEqual(staleUnstarted.find((win) => win.id.endsWith("-3p-5h")).remainingPct, null);

// Phantom unauthenticated statusline records must be ignored.
assert.strictEqual(isEmptyAnonymousAccount({ id: "b23a6a8439c0", label: "Google account", plan: null, quota: {} }), true);
assert.strictEqual(isEmptyAnonymousAccount({ id: "fa822b323f4a", label: "gy***@gmail.com", plan: "Google AI Pro", quota: {} }), false);
assert.strictEqual(isEmptyAnonymousAccount({ id: "a", label: "Google account", plan: null, quota: { "gemini-5h": { remaining_fraction: 0.5 } } }), false);

// Stale/empty snapshots must never mask missing agy CLI or auth failures as status: "ok".
const staleContext = {
  hasSnapshot: true,
  orderedAccounts: [{ id: "fa822b323f4a", label: "gy***@gmail.com", plan: "Google AI Pro" }],
  activeId: "fa822b323f4a",
  activeAccount: { id: "fa822b323f4a", label: "gy***@gmail.com", plan: "Google AI Pro" },
  windows: staleUnstarted,
  plan: "Google AI Pro",
  stale: true,
};
const cliMissingConfigured = buildUsageResult({ ok: false, reason: "cli-missing" }, staleContext, { ok: false }, true);
assert.strictEqual(cliMissingConfigured.status, "error");
assert.strictEqual(cliMissingConfigured.cliMissing, true);
assert.strictEqual(cliMissingConfigured.usageUnavailable, true);
assert.match(cliMissingConfigured.error, /agy/i);
assert.match(cliMissingConfigured.hint, /설치/);

const emptyContext = { hasSnapshot: false, orderedAccounts: [], activeId: null, activeAccount: null, windows: [], plan: null, stale: true };
const cliMissingFreshUser = buildUsageResult({ ok: false, reason: "cli-missing" }, emptyContext, { ok: false }, false);
assert.strictEqual(cliMissingFreshUser.status, "missing");
assert.strictEqual(cliMissingFreshUser.cliMissing, true);

const authFailedWithStale = buildUsageResult({ ok: false, reason: "usage-command-failed" }, staleContext, { ok: true }, true);
assert.strictEqual(authFailedWithStale.status, "error");
assert.strictEqual(authFailedWithStale.usageUnavailable, true);
assert.match(authFailedWithStale.hint, /로그인/);

const freshContext = { ...staleContext, windows: freshUnstarted, stale: false };
const authFailedWithFresh = buildUsageResult({ ok: false, reason: "usage-command-failed" }, freshContext, { ok: true }, true);
assert.strictEqual(authFailedWithFresh.status, "ok");
assert.strictEqual(authFailedWithFresh.usageUnavailable, false);
assert.strictEqual(authFailedWithFresh.remainingPct, 70);

if (process.platform === "win32") {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "how-tokens-agy-bridge-"));
  try {
    const targetSnapshot = path.join(tempRoot, "antigravity-status.json");
    const scriptPath = path.join(tempRoot, "bridge.ps1");
    const originalSnapshot = require("../lib/antigravity-bridge").snapshotPath();
    const escapedOriginal = originalSnapshot.replace(/'/g, "''");
    const escapedTarget = targetSnapshot.replace(/'/g, "''");
    const script = powershellBridgeScript().split(escapedOriginal).join(escapedTarget);
    fs.writeFileSync(scriptPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(script, "utf8")]));

    // Seed snapshot with one real account plus one previously-corrupted phantom record.
    fs.writeFileSync(targetSnapshot, JSON.stringify({
      version: 1,
      source: "antigravity-statusline",
      activeAccountId: "b23a6a8439c0",
      accounts: [
        { id: "real1", label: "gy***@gmail.com", plan: "Google AI Pro", observedAt: "2026-12-01T00:00:00Z", quota: { "gemini-5h": { remaining_fraction: 0.7 } } },
        { id: "b23a6a8439c0", label: "Google account", plan: null, observedAt: "2026-12-07T00:00:00Z", quota: {} },
      ],
    }), "utf8");

    const runBridge = (payload) => spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      windowsHide: true,
      timeout: 10_000,
    });

    // 1) Empty unauthenticated statusline payload must be ignored without mutating snapshot.
    const emptyRes = runBridge({ version: "1.5.25", email: "", plan_tier: null, quota: {} });
    assert.strictEqual(emptyRes.status, 0);
    const afterEmpty = JSON.parse(fs.readFileSync(targetSnapshot, "utf8"));
    assert.strictEqual(afterEmpty.accounts.length, 2, "unauthenticated empty payload must not rewrite snapshot");

    // 2) Authenticated payload updates real account and prunes previously-corrupted phantom entry.
    const authRes = runBridge({
      version: "1.5.25",
      email: "developer@example.com",
      plan_tier: "Google AI Pro",
      quota: { "gemini-5h": { remaining_fraction: 0.8, reset_in_seconds: 3600 } },
    });
    assert.strictEqual(authRes.status, 0);
    const afterAuth = JSON.parse(fs.readFileSync(targetSnapshot, "utf8"));
    assert.ok(!afterAuth.accounts.some((acc) => acc.label === "Google account" && Object.keys(acc.quota || {}).length === 0),
      "phantom empty anonymous account must be pruned on next valid statusline snapshot");
    assert.ok(afterAuth.accounts.some((acc) => acc.label === "de***@example.com" && acc.plan === "Google AI Pro"));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}
console.log("antigravity provider and bridge tests passed");
