const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");

const { requestJson } = require("../lib/http");
const { createRefreshController } = require("../lib/refresh-controller");
const { safeFetch } = require("../lib/usage");
const { runAgyCommand, fetchLiveUsage } = require("../lib/antigravity-cli");
const { readAccountRateLimits } = require("../lib/codex-rate-limits");
const { refreshManagedAuth } = require("../lib/codex-app-server");
const { fetchMediaMcpUsage } = require("../lib/media-mcp-client");
const { writeJson, readJson } = require("../lib/paths");

(async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);

  try {
    // 1. lib/http.js: must settle cleanly within timeoutMs even if fetch() ignores AbortSignal forever.
    {
      let aborted = false;
      const t0 = Date.now();
      const res = await requestJson("https://example.invalid/never-resolves", {
        timeoutMs: 60,
        fetchImpl: (_url, init) => {
          init.signal.addEventListener("abort", () => { aborted = true; });
          return new Promise(() => {});
        },
      });
      const elapsed = Date.now() - t0;
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.status, 0);
      assert.strictEqual(res.error, "요청 시간 초과");
      assert.strictEqual(aborted, true, "AbortController must still fire on hard timeout");
      assert.ok(elapsed < 1000, `requestJson must not hang when fetch ignores abort (took ${elapsed}ms)`);
    }

    // 2. lib/http.js: must settle cleanly within timeoutMs even if res.text() hangs forever (Undici abort race).
    {
      let bodyCancelled = false;
      const t0 = Date.now();
      const res = await requestJson("https://example.invalid/hung-body", {
        timeoutMs: 60,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          body: {
            cancel: async () => { bodyCancelled = true; },
          },
          text: () => new Promise(() => {}),
        }),
      });
      const elapsed = Date.now() - t0;
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.error, "요청 시간 초과");
      assert.strictEqual(bodyCancelled, true, "hung response body stream must be cancelled on timeout");
      assert.ok(elapsed < 1000, `requestJson must not hang when res.text() never settles (took ${elapsed}ms)`);
    }

    // 3. lib/http.js: late rejection after hard timeout must never leak unhandledRejection.
    {
      let rejectLater;
      const res = await requestJson("https://example.invalid/late-reject", {
        timeoutMs: 40,
        fetchImpl: () => new Promise((_resolve, reject) => { rejectLater = reject; }),
      });
      assert.strictEqual(res.ok, false);
      rejectLater(new Error("late socket reset"));
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(unhandled.length, 0, "late fetch rejection must not trigger unhandledRejection");
    }

    // 4. lib/usage.js: safeFetch per-provider timeout prevents one hung provider from stalling fetchAll.
    {
      const hungProvider = {
        id: "hung-test",
        name: "Hung Provider",
        fetchUsage: () => new Promise(() => {}),
      };
      const healthyProvider = {
        id: "healthy-test",
        name: "Healthy Provider",
        fetchUsage: async () => ({
          id: "healthy-test",
          name: "Healthy Provider",
          status: "ok",
          remainingPct: 77,
        }),
      };
      const t0 = Date.now();
      const [hung, healthy] = await Promise.all([
        safeFetch(hungProvider, {}, {}, null, null, 0, { providerTimeoutMs: 70 }),
        safeFetch(healthyProvider, {}, {}, null, null, 0, { providerTimeoutMs: 70 }),
      ]);
      const elapsed = Date.now() - t0;
      assert.strictEqual(hung.status, "error");
      assert.strictEqual(hung.error, "조회 시간 초과");
      assert.strictEqual(healthy.status, "ok");
      assert.strictEqual(healthy.remainingPct, 77);
      assert.ok(elapsed < 1000, `hung provider must settle at providerTimeoutMs (took ${elapsed}ms)`);
    }

    // 5. lib/refresh-controller.js: watchdog recovers from a hung fetchAll and resumes periodic tracking.
    {
      let callCount = 0;
      const successes = [];
      const errors = [];
      let resolveFirst;
      const controller = createRefreshController({
        loadSettings: () => ({}),
        minIntervalMs: 40,
        defaultIntervalMs: 40,
        cycleTimeoutMs: 80,
        runFetch: () => {
          callCount += 1;
          if (callCount === 1) {
            // Simulate a completely hung fetch cycle.
            return new Promise((resolve) => { resolveFirst = resolve; });
          }
          return Promise.resolve({
            fetchedAt: Date.now(),
            providers: [{ id: "codex", status: "ok", remainingPct: 42 }],
          });
        },
        onSuccess: (result, _settings, meta) => successes.push({ result, meta }),
        onError: (err, _settings, meta) => errors.push({ message: err.message, meta }),
      });

      const first = await controller.refresh(true);
      assert.strictEqual(first.timedOut, true, "hung first cycle must time out via watchdog");
      assert.strictEqual(errors.length, 1);
      assert.strictEqual(errors[0].meta.timedOut, true);
      assert.strictEqual(controller.getState().fetching, false, "fetching lock must clear after watchdog timeout");

      // Late completion of the abandoned first cycle must be ignored.
      resolveFirst({ fetchedAt: 1, providers: [{ id: "stale-zombie", status: "ok" }] });
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(successes.length, 0, "abandoned cycle must never overwrite newer state");

      // Next scheduled tick must run and succeed automatically.
      await new Promise((r) => setTimeout(r, 120));
      controller.stop();
      assert.ok(successes.length >= 1, "periodic tracking must recover automatically after a hung cycle");
      assert.strictEqual(successes[0].result.providers[0].remainingPct, 42);
      assert.strictEqual(controller.getState().stats.timeouts, 1);
    }

    // 6. lib/refresh-controller.js: forced refresh queued while healthy refresh is active runs immediately after.
    {
      let callCount = 0;
      const events = [];
      let releaseFirst;
      const controller = createRefreshController({
        loadSettings: () => ({ refreshSeconds: 60 }),
        minIntervalMs: 60_000,
        cycleTimeoutMs: 2_000,
        runFetch: (_settings, ctx) => {
          callCount += 1;
          events.push({ call: callCount, force: ctx.force, reason: ctx.reason });
          if (callCount === 1) {
            return new Promise((resolve) => {
              releaseFirst = () => resolve({ fetchedAt: Date.now(), providers: [] });
            });
          }
          return Promise.resolve({ fetchedAt: Date.now(), providers: [] });
        },
      });

      const p1 = controller.refresh(false, { reason: "interval" });
      const p2 = controller.refresh(true, { reason: "manual" });
      assert.strictEqual(p1, p2, "in-flight cycle returns existing promise while queueing forced refresh");
      await new Promise((r) => setImmediate(r));
      releaseFirst();
      await p1;
      await new Promise((r) => setTimeout(r, 40));
      controller.stop();
      assert.strictEqual(events.length, 2, "queued forced refresh must execute immediately after in-flight cycle");
      assert.strictEqual(events[1].force, true);
      assert.strictEqual(events[1].reason, "queued-force");
    }

    // 7. lib/refresh-controller.js: system resume supersedes a pre-sleep hung cycle and triggers a fresh fetch.
    {
      let clock = 1_000_000;
      let calls = 0;
      const successes = [];
      const controller = createRefreshController({
        loadSettings: () => ({ refreshSeconds: 60 }),
        now: () => clock,
        cycleTimeoutMs: 55_000,
        resumeDelayMs: 20,
        resumeStaleMs: 5_000,
        runFetch: (_settings, ctx) => {
          calls += 1;
          if (calls === 1) return new Promise(() => {});
          return Promise.resolve({ fetchedAt: clock, reason: ctx.reason, providers: [] });
        },
        onSuccess: (result) => successes.push(result),
      });

      controller.refresh(false);
      // Simulate PC sleeping 20 minutes while cycle 1 was in flight.
      clock += 20 * 60 * 1000;
      controller.onSystemResume(20);
      await new Promise((r) => setTimeout(r, 80));
      controller.stop();
      assert.strictEqual(calls, 2, "power resume must abandon stale pre-sleep cycle and start a fresh one");
      assert.strictEqual(successes.length, 1);
      assert.strictEqual(successes[0].reason, "power-resume");
      assert.strictEqual(controller.getState().stats.recoveredStalls, 1);
    }

    // 8. lib/antigravity-cli.js: hung process times out cleanly and kills Windows process tree.
    {
      const killCalls = [];
      const hungSpawn = () => {
        const child = new EventEmitter();
        child.pid = 77777;
        child.exitCode = null;
        child.signalCode = null;
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => { killCalls.push("kill"); };
        return child;
      };
      const res = await fetchLiveUsage({
        executable: "agy.exe",
        version: [1, 6, 0],
        spawnImpl: hungSpawn,
        platform: "win32",
        timeoutMs: 60,
        execFileImpl: (cmd, args) => killCalls.push([cmd, args]),
      });
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.reason, "usage-command-timeout");
      assert.strictEqual(killCalls[0], "kill");
      assert.deepStrictEqual(killCalls[1], ["taskkill.exe", ["/pid", "77777", "/t", "/f"]]);
    }

    // 9. lib/antigravity-cli.js: child exits with stdout data while grandchild holds stdout pipe open (no close event).
    {
      const killCalls = [];
      const leakyPipeSpawn = () => {
        const child = new EventEmitter();
        child.pid = 88888;
        child.exitCode = null;
        child.signalCode = null;
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => { killCalls.push("kill"); };
        setImmediate(() => {
          child.stdout.write("agy 1.6.0\n");
          child.exitCode = 0;
          child.emit("exit", 0);
          // Deliberately never emit "close" to simulate inherited stdout handle in a Windows grandchild.
        });
        return child;
      };
      const result = await runAgyCommand("agy.exe", ["--version"], {
        spawnImpl: leakyPipeSpawn,
        platform: "win32",
        timeoutMs: 2_000,
        postExitGraceMs: 40,
        execFileImpl: (cmd, args) => killCalls.push([cmd, args]),
      });
      assert.strictEqual(result.ok, true);
      assert.ok(result.stdout.includes("1.6.0"));
      assert.ok(killCalls.includes("kill"), "post-exit grace cleanup must terminate lingering process tree");
    }

    // 10. lib/codex-app-server.js & lib/codex-rate-limits.js: stdin EPIPE error must not crash main process.
    {
      const epipeSpawn = () => {
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.stdin = new EventEmitter();
        child.stdin.write = () => {
          setImmediate(() => {
            const err = new Error("write EPIPE");
            err.code = "EPIPE";
            child.stdin.emit("error", err);
            child.exitCode = 1;
            child.emit("exit", 1);
          });
          return false;
        };
        child.stdin.end = () => {};
        child.kill = () => true;
        return child;
      };
      const authRes = await refreshManagedAuth({ executable: "codex-test", spawnImpl: epipeSpawn, timeoutMs: 500 });
      const rateRes = await readAccountRateLimits({ executable: "codex-test", spawnImpl: epipeSpawn, timeoutMs: 500 });
      assert.strictEqual(authRes.ok, false);
      assert.strictEqual(rateRes.ok, false);
    }

    // 11. lib/media-mcp-client.js: hanging MCP connect must settle at timeoutMs instead of hanging forever.
    {
      class HungClient {
        connect() { return new Promise(() => {}); }
        close() { return new Promise(() => {}); }
      }
      class DummyTransport {}
      const t0 = Date.now();
      const mcpRes = await fetchMediaMcpUsage(
        { id: "higgsfield", name: "Higgsfield", brand: "#22d3ee" },
        { id: "p1", providerId: "higgsfield", mode: "mcp" },
        {
          timeoutMs: 60,
          sdk: {
            Client: HungClient,
            StreamableHTTPClientTransport: DummyTransport,
            UnauthorizedError: class UnauthorizedError extends Error {},
          },
        },
      );
      const elapsed = Date.now() - t0;
      assert.strictEqual(mcpRes.status, "error");
      assert.strictEqual(mcpRes.mcpReason, "mcp-connect-failed");
      assert.ok(elapsed < 4_500, `hung MCP client must fail cleanly at timeout (took ${elapsed}ms)`);
    }

    // 12. lib/paths.js: writeJson writes cleanly without leaving temp files behind.
    {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "how-tokens-writejson-"));
      try {
        const target = path.join(dir, "state.json");
        writeJson(target, { ok: true, count: 1 });
        writeJson(target, { ok: true, count: 2 });
        assert.deepStrictEqual(readJson(target), { ok: true, count: 2 });
        const entries = fs.readdirSync(dir);
        assert.deepStrictEqual(entries, ["state.json"], "writeJson must not leave leftover .tmp files");
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    // 13. Real local HTTP stall against requestJson settles cleanly at timeoutMs.
    {
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "500" });
        res.write('{"partial":');
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const res = await requestJson(`http://127.0.0.1:${server.address().port}/stall`, { timeoutMs: 80 });
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.error, "요청 시간 초과");
      } finally {
        server.close();
      }
    }

    assert.strictEqual(unhandled.length, 0, "no unhandled promise rejections allowed");
    completedAllTests = true;
    console.log("refresh reliability / hang recovery / timeout tests passed");
  } finally {
    process.removeListener("unhandledRejection", onUnhandled);
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

let completedAllTests = false;
process.on("exit", (code) => {
  if (code === 0 && !completedAllTests) {
    console.error("refresh-reliability.test.js exited before completing all assertions");
    process.exitCode = 1;
  }
});
