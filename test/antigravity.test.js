const assert = require("assert");
const { bucketLabel, windowsForAccount } = require("../lib/providers/antigravity");
const { commandForBridge, launcherScript, LAUNCHER_MARKER } = require("../lib/antigravity-bridge");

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
console.log("antigravity provider and bridge tests passed");
