const assert = require("assert");
const {
  parseVersion,
  compareVersion,
  supportsPrintUsage,
  parseUsageTsv,
  parseUsageJson,
  parseUsageOutput,
} = require("../lib/antigravity-cli");

assert.deepStrictEqual(parseVersion("agy 1.1.12"), [1, 1, 12]);
assert.deepStrictEqual(parseVersion("Antigravity CLI v2.0.3"), [2, 0, 3]);
assert.strictEqual(parseVersion("unknown"), null);
assert.strictEqual(compareVersion([1, 1, 11], [1, 1, 11]), 0);
assert.strictEqual(compareVersion([1, 1, 12], [1, 1, 11]), 1);
assert.strictEqual(compareVersion([1, 1, 10], [1, 1, 11]), -1);
assert.strictEqual(supportsPrintUsage([1, 1, 10]), false, "old agy must never receive /usage in print mode");
assert.strictEqual(supportsPrintUsage([1, 1, 11]), true);
assert.strictEqual(supportsPrintUsage([1, 2, 0]), true);

const now = Date.parse("2026-09-01T00:00:00Z");
const tsv = [
  "Gemini Models\tWeekly Limit Remaining\t82%\t2026-09-07T12:00:00Z",
  "Gemini Models\tFive Hour Limit Remaining\t64%\t2026-09-01T18:00:00Z",
  "Claude and GPT models\tWeekly Limit Remaining\t51%\t2026-09-06T09:00:00Z",
  "Claude and GPT models\tFive Hour Limit Remaining\t33%\t2026-09-01T17:30:00Z",
].join("\n");

const windows = parseUsageTsv(tsv, now);
assert.deepStrictEqual(windows.map((item) => item.id), [
  "gemini-5h",
  "gemini-weekly",
  "3p-5h",
  "3p-weekly",
]);
assert.deepStrictEqual(windows.map((item) => item.label), [
  "Gemini 5시간 한도",
  "Gemini 주간 한도",
  "Claude/GPT 5시간 한도",
  "Claude/GPT 주간 한도",
]);
assert.deepStrictEqual(windows.map((item) => item.remainingPct), [64, 82, 33, 51]);
assert.strictEqual(windows[0].usedPct, 36);
assert.ok(Number.isFinite(windows[0].resetAt));

// Structured /usage output is authoritative. The Argon bucket can be inside
// "Gemini Models" while having a different quota from the shared Gemini pool.
const structured = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", name: "Weekly Limit Remaining", remaining_fraction: 0.8241, reset_time: "2026-11-28T12:00:00Z" },
            { id: "gemini-argon-wtu-weekly", name: "Weekly Limit Remaining", remaining_fraction: 0.37, reset_time: "2026-11-30T12:00:00Z" },
            { id: "gemini-5h", name: "Five Hour Limit Remaining", remaining_fraction: 0, reset_time: "2026-11-23T18:00:00Z" },
            { id: "missing", name: "Weekly Limit Remaining" },
            { id: "invalid", name: "Weekly Limit Remaining", remaining_fraction: "not-a-number" },
            { id: "disabled", name: "Weekly Limit Remaining", remaining_fraction: 0.8, disabled: true },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [{ id: "3p-weekly", name: "Weekly Limit Remaining", remaining_fraction: 0.53, reset_time: "2026-11-29T12:00:00Z" }],
        },
      ],
    },
  },
});
const parsedJson = parseUsageJson(structured, now);
const detected = parsedJson.filter((item) => item.remainingPct != null);
assert.deepStrictEqual(detected.map((item) => item.id), [
  "gemini-5h",
  "gemini-weekly",
  "3p-weekly",
  "gemini-argon-wtu-weekly",
]);
assert.deepStrictEqual(detected.map((item) => item.remainingPct), [0, 82.41, 53, 37]);
assert.strictEqual(parsedJson.find((item) => item.id === "missing").remainingPct, null);
assert.strictEqual(parsedJson.find((item) => item.id === "invalid").remainingPct, null);
assert.ok(!parsedJson.some((item) => item.id === "disabled"));
assert.strictEqual(parsedJson.find((item) => item.id === "gemini-5h").usedPct, 100);
assert.strictEqual(parsedJson.find((item) => item.id === "gemini-argon-wtu-weekly").label, "Gemini 4 Argon 주간 한도");
assert.strictEqual(parsedJson.find((item) => item.id === "gemini-weekly").label, "Gemini 주간 한도");
assert.ok(Number.isFinite(parsedJson.find((item) => item.id === "gemini-argon-wtu-weekly").resetAt));
assert.deepStrictEqual(parseUsageOutput(structured, now), parsedJson);
assert.deepStrictEqual(parseUsageOutput(tsv, now), windows);
assert.deepStrictEqual(parseUsageJson('{"status":"ERROR","command":{"data":{"groups":[]}}}'), []);
assert.deepStrictEqual(parseUsageJson("{invalid"), []);
assert.strictEqual(parseUsageJson('{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","remaining_fraction":null,"name":"Weekly Limit Remaining"}]}]}', now)[0].remainingPct, null);

const separateTsv = parseUsageTsv([
  "Gemini Models\tWeekly Limit Remaining\t70%\t2026-11-29T12:00:00Z",
  "Gemini 4 Argon\tWeekly Limit Remaining\t25%\t2026-11-30T12:00:00Z",
  "Claude and GPT models\tWeekly Limit Remaining\t33%\t2026-12-01T12:00:00Z",
].join("\n"), now);
assert.deepStrictEqual(separateTsv.map((item) => item.id), [
  "gemini-weekly",
  "3p-weekly",
  "gemini-4-argon-weekly",
]);
assert.strictEqual(separateTsv[2].remainingPct, 25);

const fixture = (remaining_fraction, reset_time) => parseUsageJson(JSON.stringify({
  groups: [{ name: "Gemini Models", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction, reset_time }] }],
}), now)[0];
for (const raw of [null, undefined, "", " ", true, false, [], {}, "not-a-number", -0.1, 1.1]) {
  const row = fixture(raw, "2026-09-07T00:00:00Z");
  assert.strictEqual(row.remainingPct, null, "invalid fractions must remain unknown");
  assert.strictEqual(row.usedPct, null);
  assert.strictEqual(row.quotaUnavailable, true);
}
assert.strictEqual(fixture(1, null).remainingPct, null, "full reading without reset evidence must not show 100%");
assert.strictEqual(fixture(1, "2026-08-31T00:00:00Z").remainingPct, null);
assert.strictEqual(fixture(1, "2026-09-07T00:00:00Z").remainingPct, 100);
assert.strictEqual(fixture(1, "1970-01-01T00:00:00Z").remainingPct, 100, "official agy unstarted-window epoch sentinel must display 100%");
assert.strictEqual(fixture(1, "1970-01-01T00:00:00Z").usedPct, 0);
assert.strictEqual(fixture(1, "1970-01-01T00:00:00Z").resetAt, null);
assert.strictEqual(fixture(null, "1970-01-01T00:00:00Z").remainingPct, null, "missing fraction must stay unknown even with epoch sentinel");
assert.strictEqual(fixture(0, "2026-09-07T00:00:00Z").remainingPct, 0);
assert.ok(fixture(0.9999999999, "2026-09-07T00:00:00Z").remainingPct < 100);
assert.strictEqual(parseUsageTsv("Gemini Models\tWeekly Limit Remaining\t100%", now)[0].remainingPct, null);
assert.strictEqual(parseUsageTsv("Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z", now)[0].remainingPct, 100);
assert.strictEqual(parseUsageTsv("Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z", now)[0].resetAt, null);
assert.strictEqual(parseUsageTsv("Gemini Models\tWeekly Limit Remaining\tN/A", now)[0].remainingPct, null);

// Real agy 1.5.25 /usage JSON output (including stray notice line + unstarted 3p-5h).
const agy1525 = [
  "Notice: background check",
  JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.4946, reset_time: "2026-12-13T00:54:09Z" },
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.7452, reset_time: "2026-12-08T05:48:50Z" },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.5, reset_time: "2026-12-14T10:40:25Z" },
              { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            ],
          },
        ],
      },
    },
  }),
].join("\n");
const parsed1525 = parseUsageJson(agy1525, Date.parse("2026-12-08T01:12:32Z"));
assert.deepStrictEqual(parsed1525.map((item) => item.id), ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]);
assert.strictEqual(parsed1525.find((item) => item.id === "3p-5h").remainingPct, 100);
assert.strictEqual(parsed1525.find((item) => item.id === "3p-5h").resetAt, null);
assert.strictEqual(parsed1525.find((item) => item.id === "3p-weekly").remainingPct, 50);
console.log("Antigravity CLI live usage tests passed");
