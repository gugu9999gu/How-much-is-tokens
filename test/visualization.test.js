const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { DEFAULTS, VISUALIZATION_MODES, normalizeSettings } = require("../lib/settings");

assert.deepStrictEqual(VISUALIZATION_MODES, ["ring", "bar", "number"]);
assert.strictEqual(DEFAULTS.visualization, "ring");
assert.strictEqual(normalizeSettings({ visualization: "bar" }).visualization, "bar");
assert.strictEqual(normalizeSettings({ visualization: "number" }).visualization, "number");
assert.strictEqual(normalizeSettings({ visualization: "unknown" }).visualization, "ring");

const html = fs.readFileSync(path.join(__dirname, "..", "renderer", "index.html"), "utf8");
for (const mode of VISUALIZATION_MODES) {
  assert.ok(html.includes(`name="visualization" value="${mode}"`), `missing visualization option: ${mode}`);
}

const app = fs.readFileSync(path.join(__dirname, "..", "renderer", "app.js"), "utf8");
assert.ok(app.includes("renderQuotaRing"));
assert.ok(app.includes("renderQuotaBar"));
assert.ok(app.includes("renderQuotaNumber"));
assert.ok(app.includes("saveSettings({ visualization })"));

// Exercise the renderer's pure quota functions without requiring Electron.
const quotaFunctions = app.match(/^function (?:finiteQuotaPct|tone|pctLabel|quotaTone|quotaRank|baseProviderId)\([\s\S]*?^\}/gm);
const quota = {};
vm.runInNewContext(quotaFunctions.join("\n") + "\nObject.assign(quota, { tone, quotaTone });", { quota });
assert.strictEqual(new Set(Array.from({ length: 101 }, (_, pct) => quota.tone(pct))).size, 101,
  "every 1% must produce a distinct rendered color");
const weekly = { id: "weekly-all", label: "주간 한도", remainingPct: 24 };
const fable = { id: "weekly-scoped-fable", label: "Fable 주간 한도", remainingPct: 82 };
const claude = { providerId: "claude", windows: [weekly, fable] };
assert.strictEqual(quota.quotaTone(fable, claude), quota.tone(24), "Fable must respect the shared weekly allowance");
assert.strictEqual(quota.quotaTone({ ...fable, remainingPct: 7 }, claude), quota.tone(7), "a lower Fable allowance must still warn");

console.log("visualization mode tests passed");
