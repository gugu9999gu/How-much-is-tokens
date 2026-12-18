const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const {
  rpcLine,
  refreshManagedAuth,
  nativeCodexExecutable,
  isCodexAppServerPaused,
  terminateChildTree,
  trackAppServerChild,
  withCodexAppServerPaused,
} = require("../lib/codex-app-server");
const { readAccountRateLimits } = require("../lib/codex-rate-limits");

const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-shim-"));
const shim = path.join(shimDir, "codex.cmd");
const nativeExe = path.join(
  shimDir,
  "node_modules",
  "@openai",
  "codex",
  "node_modules",
  "@openai",
  "codex-win32-x64",
  "vendor",
  "x86_64-pc-windows-msvc",
  "bin",
  "codex.exe",
);
fs.mkdirSync(path.dirname(nativeExe), { recursive: true });
fs.writeFileSync(shim, "@echo off\r\n");
fs.writeFileSync(nativeExe, "");
assert.strictEqual(nativeCodexExecutable(shim, "win32", "x64"), nativeExe, "npm codex.cmd must resolve to the native app-server executable");
assert.strictEqual(nativeCodexExecutable(shim, "linux", "x64"), null);

assert.deepStrictEqual(JSON.parse(rpcLine("account/read", 1, { refreshToken: true })), {
  method: "account/read",
  id: 1,
  params: { refreshToken: true },
});

function fakeSpawn() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.exitCode = 0;
    setImmediate(() => child.emit("exit", 0));
    return true;
  };
  child.stdin = {
    write(line) {
      const msg = JSON.parse(String(line).trim());
      if (msg.method === "initialize") {
        setImmediate(() => child.stdout.write(`${JSON.stringify({ id: 0, result: { userAgent: "codex-test" } })}\n`));
      }
      if (msg.method === "account/read") {
        assert.strictEqual(msg.params.refreshToken, true);
        setImmediate(() => child.stdout.write(`${JSON.stringify({
          id: 1,
          result: { account: { type: "chatgpt", planType: "pro" }, requiresOpenaiAuth: true },
        })}\n`));
      }
      return true;
    },
    end() {},
  };
  return child;
}

(async () => {
  const result = await refreshManagedAuth({
    executable: "codex-test-bin",
    spawnImpl: fakeSpawn,
    timeoutMs: 2_000,
  });
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.account.type, "chatgpt");
  assert.strictEqual(result.account.planType, "pro");

  // Windows process-tree termination must invoke taskkill /t /f so grandchild
  // codex-code-mode-host.exe processes cannot stay alive and lock binaries.
  const killCalls = [];
  const fakeChild = new EventEmitter();
  fakeChild.pid = 42424;
  fakeChild.exitCode = null;
  fakeChild.signalCode = null;
  fakeChild.kill = () => { killCalls.push("kill"); };
  terminateChildTree(fakeChild, {
    platform: "win32",
    execFileImpl(cmd, args) {
      killCalls.push([cmd, args]);
    },
  });
  assert.strictEqual(killCalls[0], "kill");
  assert.deepStrictEqual(killCalls[1], ["taskkill.exe", ["/pid", "42424", "/t", "/f"]]);

  // While Codex CLI is updating, new app-server calls must pause cleanly and
  // any active widget-owned app-server child must be drained before npm runs.
  const tracked = new EventEmitter();
  tracked.pid = 51515;
  tracked.exitCode = null;
  tracked.signalCode = null;
  let drainedEnded = false;
  let drainedKilled = false;
  tracked.stdin = { end() { drainedEnded = true; } };
  tracked.kill = () => {
    drainedKilled = true;
    tracked.exitCode = 0;
    setImmediate(() => tracked.emit("exit", 0));
  };
  trackAppServerChild(tracked);

  assert.strictEqual(isCodexAppServerPaused(), false);
  await withCodexAppServerPaused(async () => {
    assert.strictEqual(isCodexAppServerPaused(), true);
    assert.strictEqual(drainedEnded, true, "active app-server stdin must be closed before CLI update");
    assert.strictEqual(drainedKilled, true, "active app-server must be terminated before CLI update");
    const pausedAuth = await refreshManagedAuth({ executable: "codex-test-bin", spawnImpl: fakeSpawn });
    const pausedRate = await readAccountRateLimits({ executable: "codex-test-bin", spawnImpl: fakeSpawn });
    assert.deepStrictEqual(pausedAuth, { ok: false, reason: "codex-updating" });
    assert.deepStrictEqual(pausedRate, { ok: false, reason: "codex-updating" });
  }, { platform: "linux", drainTimeoutMs: 500 });
  assert.strictEqual(isCodexAppServerPaused(), false, "pause state must always clear after update");

  console.log("Codex app-server managed auth refresh tests passed");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
