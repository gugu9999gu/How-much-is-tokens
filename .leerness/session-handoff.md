# Session Handoff

Last generated: 2026-12-04T03:38:30.163Z

## Completed
- T-0001 Private 개발/Public Release 분리 및 Leerness 운영 경계 → next: 유지보수
- T-0002 v1.0.24 OpenRouter secure multi-key localhost smart router → next: 운영 피드백 확인
- T-0003 설정을 미니멀 연결 허브로 재구성하고 플랫폼별 공식 로그인 자격증명 흐름 제공 → next: 유지보수
- T-0004 v1.0.31 다계정/Smart Routing/프로필별 reset/CLI 유지보수 완성 → next: 운영 피드백 확인
- T-0005 OpenRouter 추가 프로필/API Key를 직관적으로 추가·추적·정렬·삭제하는 설정 UX → next: 운영 피드백 확인
- T-0006 생성형 미디어 공급자 다계정 + 공식 MCP 잔여량 연동 → next: 운영 피드백 확인
- T-0007 Claude 5시간 한도, Claude/Codex 리셋 쿠폰 잔여, 설치 CLI 버전·업데이트 가능, 플랫폼별 결제·갱신일 표시 → next: 유지보수
- T-0008 이 PC 자격증명으로 결제일 조회 가능 범위를 확인하고 카드 UI를 칸으로 정리 → next: 유지보수
- T-0009 Grok을 몇 시간 사용하지 않아도 잔여량이 카드에서 사라지지 않게 하고 배포 → next: 유지보수
- T-0010 스마트 라우팅과 Codex 리셋 쿠폰 자동 사용이 Windows에서 동작하는지 확인하고 배포 → next: 유지보수
- T-0011 결제일이 없는 플랫폼에 주간·월간 한도 갱신일을 표시 → next: 유지보수
- T-0012 Claude 사용량이 몇 시간 후 추적을 멈추고 재로그인을 요구하는 문제 → next: 유지보수
- T-0013 The X Subscription 목록가를 Cursor, Grok, Grok Bot에 반영하고 v1.0.47로 공개 배포 → next: 유지보수
- T-0014 통합 계정은 X Subscription 카드 한 장으로 표시하고 v1.0.48로 공개 배포 → next: 유지보수
- T-0016 토큰 색상 1% 보간 및 Claude Fable 공용 주간 한도 색상 동기화, v1.0.53 공개 배포 → next: 유지보수
- T-0017 v1.0.53 Windows 검증 및 공개 EXE/체크섬 배포 → next: 유지보수

## In Progress
- T-0015 OpenAI·Anthropic API Tracking ID별 월간 비용·토큰·예산 잔여(계산) 및 다계정 저장 → next: PR CI 최종 빌드 확인 및 사용자 소유 관리자 계정으로 라이브 조회 검증

## Incomplete / Waiting / On Hold / Blocked
- 없음

## Dropped
- 없음

## Verification
```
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
```

## Recommended Direction
- OpenAI·Anthropic API Tracking ID별 월간 비용·토큰·예산 잔여(계산) 및 다계정 저장

## Next Exact Step
- PR CI 최종 빌드 확인 및 사용자 소유 관리자 계정으로 라이브 조회 검증
