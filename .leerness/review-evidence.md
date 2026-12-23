---
leernessRole: review-evidence
readWhen:
  - 진행 보고
  - 릴리즈 검토
updateWhen:
  - 검증 결과 기록
doNotStore:
  - 실제 토큰
  - 비밀번호
  - 운영 쿠키
  - 민감한 개인정보 원문
---
<!-- leerness:managed -->

## 2026-12-22 — T-0019: Periodic usage tracking freeze root-cause fix & watchdog recovery (v1.0.55)
- Live diagnosis of running `How-much-is-tokens-1.0.54-portable.exe` (Electron 37.10.3 / Node 22.21.1 / Undici 6.22.0, PID 17844): widget UI stayed frozen at `오전 09:49 갱신` for 7+ hours while process remained alive (`Responding=True`, 0 TCP sockets, 0 child processes). `usage-cache.json` showed 5 of 6 active providers finished between `09:50:52.428` and `09:51:01.865` (with `codex:profile:0af88eb3cfb1` hitting timeout error at `09:50:52.433`, 5ms after `codex:profile:ca63cf2f5a1a` succeeded at `09:50:52.428`), while `codex` default (`codex:c3801b38c9ae6e8e`) never settled, keeping `Promise.all(jobs)` pending forever and permanently locking `main.js`'s bare `fetching` boolean.
- Fixes implemented:
  - `lib/http.js`: added hard `Promise.race`-style deadline timer + response body cancel + late-rejection absorption in `requestJson` so Undici abort/stream hangs cannot leave a forever-pending promise.
  - `lib/usage.js`: added per-provider hard timeout (`40s`) and AGM timeout (`25s`), wrapped `applyUsageFallback` defensively, and switched `fetchAll` to `Promise.allSettled` so one hung provider never stalls healthy providers.
  - `lib/refresh-controller.js` & `main.js`: replaced bare `fetching` lock + raw `setInterval` with a generation-guarded `RefreshController` (55s watchdog, stale-cycle supersede, queued forced refresh, post-completion rescheduling, `powerMonitor` `resume`/`unlock-screen` recovery, preserved stale cards on refresh error, `backgroundThrottling: false`).
  - Subprocesses & I/O: converted `lib/antigravity-cli.js` to async version check + `spawn` with 30s hard timeout, post-exit pipe grace (`250ms`), and Windows `taskkill /t /f` tree cleanup; cached `resolveCodexExecutable()` and added `stdin` `EPIPE` guards in `lib/codex-app-server.js`, `lib/codex-rate-limits.js`, `lib/codex-reset-credit.js`; enforced `MCP_CONNECT_TIMEOUT_MS` on connect/listTools/callTool/close in `lib/media-mcp-client.js`; bounded `fetchText` and `execResult` in `lib/cli-maintenance.js` and `runFile` in `lib/antigravity-account-manager.js`; hardened `writeJson` in `lib/paths.js` with unique temp filenames and Windows lock fallback.
- Regression tests: added `test/refresh-reliability.test.js` (13 assertions covering hung `fetch`, hung `res.text()`, late rejection, per-provider timeout isolation, watchdog recovery + abandoned cycle ignoring, queued forced refresh, power-resume recovery, hung `agy` tree kill, Windows leaky grandchild pipe recovery, `codex` `stdin` `EPIPE`, hung MCP client timeout, `writeJson`, and real HTTP stall).
- Local verification: complete `npm test` (52/52 suites), `npm run test:secure-secrets` (3/3 Electron DPAPI smoke scripts), `npm run test:renderer-layout` (6/6 Electron smoke scripts), `npm run leerness:gate` (0 failures), and local `npm run dist` portable EXE build all passed.
- Main push commit `21f16aeb14414e34b2e9a049d908d952eb285582`: Windows CI run `51205957304` (3m42s) and Publish Public Release run `51205957352` both succeeded. Published `v1.0.55` to `gugu9999gu/How-much-is-tokens-releases` (`2026-12-23T00:17:09Z`). `How-much-is-tokens-1.0.55-portable.exe` (85,666,850 bytes) and `SHA256SUMS.txt` match GitHub's uploaded asset SHA-256 digest: `1f4f6bd484d4635c9654536449cc2fbcca9ea1fc4af04916f5ca5eecfaea8c78`.
- Release: https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.55

## 2026-12-18 — T-0018: Antigravity usage accuracy & Codex CLI Windows EBUSY update recovery (v1.0.54)
- Antigravity: handled official `agy` unstarted 100% epoch-zero sentinel (`1970-01-01T00:00:00Z`), prevented unauthenticated statusline records from poisoning `antigravity-status.json`, stopped stale snapshots from masking missing/errored `agy`, added `%LOCALAPPDATA%\agy\bin\agy.exe` fallback lookup and in-settings 1-click `CLI 설치`.
- Codex CLI update: tracked and paused widget-owned `codex app-server` children with Windows `taskkill /t /f` subtree cleanup during updates, evacuated/cleaned stale npm deterministic retire folders (`.codex-*`) before `npm install -g @openai/codex@latest` with atomic rename-and-rollback retry on `EBUSY`, and formatted actionable Korean lock errors.
- Local verification: complete `npm test` (51/51 suites), `npm run test:renderer-layout` (6/6 Electron smoke scripts), `npm run test:secure-secrets` (3/3 Electron DPAPI smoke scripts), and `npm run leerness:gate` (0 failures) all passed.
- Live verification on this Windows PC: `updateCli("codex")` upgraded `0.177.3` -> `0.179.0` and succeeded twice consecutively with zero `EBUSY` errors while 5 external `codex.exe` / `codex-code-mode-host.exe` processes remained running undisturbed; live Antigravity `fetchAll` reported `Google AI Pro` with `Gemini 5h`, `Gemini weekly`, `Claude/GPT 5h (100%)`, and `Claude/GPT weekly`.
- Main push commit `6311f02417d4611c7e6cbe3f37190eaeb6cfaf4a` published `v1.0.54` to `gugu9999gu/How-much-is-tokens-releases` (`2026-12-18T00:56:17Z`). `How-much-is-tokens-1.0.54-portable.exe` (85,663,722 bytes) and `SHA256SUMS.txt` match GitHub's uploaded asset SHA-256 digest: `77ff36a2b06fcff825c34930725a0835f6640067e10bbc8cdc30d5f91eaf74a8`.
- Release: https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.54

## 2026-12-04 — T-0016/T-0017: quota colors and Fable sharing
- Baseline: `leerness bugfix start T-0016 --repro "node test/visualization.test.js" --expect-bad "every 1% must produce a distinct rendered color"` reproduced the old three-color behavior twice (exit 1).
- After the change: `node test/visualization.test.js`, `node --check renderer/app.js`, `node --check test/renderer-layout-smoke.js`, and complete `npm test` passed.
- Renderer smoke now checks 101 actual computed CSS colors, 1% rounding/unknown handling, Fable shared weekly exhaustion, smaller Fable allowance, account/provider isolation, legacy Fable IDs, all detailed modes, and unchanged displayed values/widths.
- Code/design lens: reuse existing tone helpers and theme tokens; preserve quota measurements; warning colors reflect the limiting allowance and remain consistent across views.
- Local Electron install could not finish because the local volume has insufficient free space. Electron smoke and portable packaging are pending Windows GitHub Actions; do not claim those checks passed locally.
- PR #48 Windows CI `47259223416` completed successfully: syntax, complete regression suite, Leerness gate, Windows DPAPI smoke, renderer smoke (including 101 computed colors and Fable cases), Antigravity bridge and portable EXE packaging. Squash-merged to main as `87273fefec8b7b54f2b6bcd391e67bb7f247a1bd`; public release run `47259854331` started.
- Main Windows CI `47259854389` and public release run `47259854331` both completed successfully. Public v1.0.53 is published with `How-much-is-tokens-1.0.53-portable.exe` (85,660,218 bytes) and `SHA256SUMS.txt`. Downloaded checksum matches GitHub's uploaded asset SHA-256 digest: `249eaf93aa5d8cdeb276bf35a93f0ca5c22688550cc6d5e95c91341e596a5fd6`.
- Release: https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.53
# Review Evidence

Verification command/result history. Append-only.

## 2026-09-05 — Private/Public release split final verification
- GitHub Actions release-token verification run `33894555788`: success on latest attempt.
- `RELEASE_REPO_TOKEN` was present only as a masked Actions secret (`GH_TOKEN: ***`); no credential value was written to repository state.
- Verification used the token to read `gugu9999gu/How-much-is-tokens-releases`, create a temporary draft Release, then delete that Release/tag; step ended with `RELEASE_REPO_TOKEN read/write verification passed`.
- Public release repository was checked after cleanup and contained only the intended v1.0.23 Release with portable EXE and `SHA256SUMS.txt`.
- PR #24 Windows CI run `33946076642`: full regression tests, Leerness gate, Windows secure-storage smoke, renderer smoke, Antigravity bridge smoke, and portable EXE build succeeded. PR artifact upload was intentionally skipped after the public GitHub Releases repository became the canonical distribution path.
- Leerness session-close run `33967758023`: `npm run leerness:gate`, `npm run leerness:close`, and handoff commit all succeeded.

## 2026-09-06 — v1.0.24 OpenRouter secure multi-key localhost router pre-PR verification
- Initial validation run `33980256391` found an outdated settings-reset assertion after `openRouterProfiles` became safe-reset-preserved metadata; product code was not bypassed and the regression expectation was updated.
- Validation run `33980334809` passed the complete regression suite and exposed four credential-shaped router test fixtures through Leerness secret scanning. Fixtures were rebuilt at runtime rather than adding a scanner exception.
- Validation run `33980435204` passed the complete regression suite and Leerness gate, then Windows DPAPI smoke exposed a real configured-status cache invalidation bug after profile-secret mutation. The settings status cache now has an explicit invalidation boundary used by profile secret/token mutations.
- Final pre-PR validation run `33980655618`: syntax checks, complete `npm test`, `npm run leerness:gate`, Windows DPAPI multi-profile secure-storage smoke, and Electron renderer smoke all succeeded.
- Router unit tests cover 127.0.0.1 binding, local Bearer auth, 429 cooldown + priority failover, max-remaining selection, all-key 503 fail-closed, and no replay after a streaming response has begun.
- Security tests verify raw API/Management/local router tokens are not persisted in `settings.json`, secret ciphertext is stored through Electron safeStorage, the renderer has no raw-token getter, and the localhost token is copied from main-process code only.
- After pre-PR validation, request forwarding was further hardened to strip client credential-style headers (`x-api-key`, `api-key`, OpenAI key headers, cookie) and unauthenticated `/health` output was reduced to non-sensitive status only.
- Network replay policy was further tightened: explicit 401/402/403/429 may fail over before response commit; network failure only retries idempotent/safe GET/HEAD/OPTIONS, while ambiguous POST failures return 502 without trying another key. Unit coverage was added for both paths.

## 2026-09-06 — v1.0.24 formal CI, merge, and public release
- PR #26 formal Windows CI run `33981095152`: dependency install, pinned Leerness workspace, syntax checks, complete regression suite, Leerness gate, Windows DPAPI multi-profile secure-storage smoke, renderer smoke, Antigravity smoke, and v1.0.24 portable EXE build all succeeded. This run included the final credential-header stripping, minimal `/health`, POST network no-replay, and safe GET network failover tests.
- PR #26 was squash-merged to main as commit `0e80f71efbd4b8665f3fab19015d8ec39fea3b13`.
- Main post-merge Windows CI run `33981334811`: complete regression suite, Leerness gate, Windows secure-storage/renderer/Antigravity smoke, v1.0.24 portable build, and main artifact upload all succeeded.
- The existing `Publish Public Release` workflow was dispatched for `v1.0.24`; release run `33981622986` succeeded through private source checkout, regression tests, secure-storage/renderer smoke, metadata validation, reproducible portable build, SHA-256 generation, public repository access, and release-asset-only publishing.
- Public latest Release is `v1.0.24` in `gugu9999gu/How-much-is-tokens-releases` and contains exactly the intended release assets: `How-much-is-tokens-1.0.24-portable.exe` and `SHA256SUMS.txt` plus public release notes metadata.
- Published EXE SHA-256: `d0397fc8e158559f333d0c5b4b2329646a36825021c656c831104d8794a10211`.
- The one-time workflow used only to dispatch v1.0.24 was removed from main after successful dispatch; the persistent `publish-public-release.yml` remains the release path.

## 2026-09-07 — v1.0.25 minimal account connection hub pre-PR verification
- The settings UI was reduced to provider connection cards plus three common toggles; legacy display/routing/manual-credential controls remain available in a collapsed advanced disclosure rather than being removed.
- Provider login launchers use fixed command/argument mappings and provider-specific config-root environment variables. Codex/Claude/Grok additional accounts allocate app-managed isolated directories; no auth file copy/swap operations are present.
- Grok Bot is explicitly represented as a separate usage card while reusing Cursor authentication, matching the existing `grokbot` provider implementation.
- OpenRouter OAuth uses a random IPv4 loopback callback path, S256 PKCE, main-process code exchange, and existing safeStorage profile persistence. The raw OAuth-issued key is not exposed through preload/page APIs.
- Copilot now reuses `gh auth token` as a credential-manager fallback after existing auth-file checks, so `gh auth login` can be used without requiring a PAT paste into app settings.
- Windows validation run `34076732991`: syntax checks, complete regression suite, Leerness gate, Windows secure-storage smoke, and Electron minimal-settings renderer smoke all succeeded.
- Windows validation run `34076905507`, after reducing the basic settings surface further, repeated the same complete validation successfully.
- Package/package-lock version sync run `34077244587` used npm's own version command and succeeded; both files now report `1.0.25`.
- Final Windows feature-head validation run `34077476812`, including Grok Bot shared-auth presentation and filesystem collision avoidance for managed login profiles, passed syntax checks, the complete regression suite, Leerness gate, Windows secure-storage smoke, and Electron minimal-settings renderer smoke.
- All one-time validation/version-sync workflows were deleted from the feature branch before opening the formal PR.

## 2026-11-03 — Tracking ID key-level spend and user monthly budget
- OpenAI Organization Costs and Completions Usage APIs document api_key_ids filtering; Anthropic Usage and Cost Analytics API documents the same API Key ID filter. The Tracking ID is not used for authentication.
- Separate API profiles store Admin key and Tracking ID through OS safeStorage, and optional monthlyBudgetUsd in non-secret settings. Budget remaining is computed from official cost and never represented as provider prepaid credit.
- Unit tests cover month boundaries, page completeness, budget normalization/overspending and profile isolation. Windows secure-storage smoke covers distinct Tracking IDs under one Admin key, duplicate checks, budget edit/clear, and encryption at rest.
- PR #42 Windows run 41608804392: syntax, complete npm test, Leerness gate, Windows DPAPI smoke, renderer UI smoke and Antigravity smoke succeeded. Final portable build verification pending at time of this entry.
- User-owned Admin/Analytics credential live billing remains unverified; do not claim production billing reconciliation.
