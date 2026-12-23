---
leernessRole: current-state
readWhen:
  - 세션 시작
  - 작업 이어받기
updateWhen:
  - 현재 상태 변경
  - 다음 작업 변경
doNotStore:
  - 실제 토큰
  - 비밀번호
  - 운영 쿠키
  - 민감한 개인정보 원문
---
<!-- leerness:managed -->
# Current State

Updated: 2026-12-22

## Now
- OpenAI·Anthropic API Tracking ID별 월간 비용·토큰·예산 잔여(계산) 및 다계정 저장 <!-- leerness:auto -->
- T-0019: v1.0.55 (`21f16ae`) 공개 릴리스 배포 완료 (`How-much-is-tokens-1.0.55-portable.exe`, SHA-256 `1f4f6bd484d4635c9654536449cc2fbcca9ea1fc4af04916f5ca5eecfaea8c78`, Windows CI `51205957304` · 공개 배포 `51205957352` 성공). 라이브 실행 중이던 v1.0.54 프로세스(PID 17844)에서 09:50:52 갱신 중 단일 공급자(`codex` 기본 계정) HTTP 타임아웃 경계 미종료 -> `Promise.all` 무기한 대기 -> `main.js` `fetching` 락 영구 고착을 확인하고, `lib/http.js` 하드 타임아웃 레이스, `lib/usage.js` 공급자별 타임아웃 격리·`Promise.allSettled`, `lib/refresh-controller.js` 워치독·수동 재조회 큐·절전/잠금 해제 복구, `agy`/`codex`/`MCP`/`cli-maintenance` 서브프로세스·스트림 타임아웃 및 Windows 트리 종료, `lib/paths.js` 안전 쓰기 적용.
- T-0018: v1.0.54 (`6311f02`) 공개 릴리스 배포 완료 (`How-much-is-tokens-1.0.54-portable.exe`, SHA-256 `77ff36a2b06fcff825c34930725a0835f6640067e10bbc8cdc30d5f91eaf74a8`). Windows `codex` CLI 업데이트 시 잔여 npm retire 폴더(`.codex-*`) 및 실행 중 바이너리(`codex-code-mode-host.exe` 등) `EBUSY` 충돌 해결, 위젯 소유 `codex app-server` 일시 정지·하위 프로세스 트리 정리, Antigravity 미사용 100% epoch-zero 처리·유령 statusline 계정 차단·오래된 스냅샷 오류 은폐 제거·설정 내 1클릭 `agy` CLI 설치 포함.
- T-0016/T-0017: v1.0.53에 1% 색상 보간과 Claude Fable 공용 주간 한도 색상 연동 구현. PR #48 및 main 87273fe의 Windows CI 47259223416/47259854389 성공, 공개 배포 run 47259854331 성공. 공개 EXE와 SHA256SUMS 일치 확인.
- PR #42: OpenAI·Anthropic Tracking ID별 월간 API 비용·토큰·요청 수 조회 및 사용자 예산 잔여 계산(실제 크레딧과 분리) 구현. Windows 테스트·secure-storage·렌더러 smoke 성공, portable build 최종 확인 중.
- 사용량 카드 사실 칸은 계정 → 결제/한도 갱신 → 버전 → 리셋 쿠폰 순으로 고정했다. Claude 계정 ID는 `oauthAccount.accountUuid`와 OAuth profile `account.uuid`로 표시하고, 간소화 모드에서는 그 칸들의 보조 설명을 숨긴다.
- 같은 계정으로 다시 로그인하면 새 프로필을 만들지 않고, 로그아웃으로 비활성화된 기존 프로필을 다시 연다. 계정 ID가 같은 활성 카드는 하나만 남긴다.
- 개발 저장소 `gugu9999gu/How-much-is-tokens`는 Private, `gugu9999gu/How-much-is-tokens-releases`는 Public 바이너리 배포 전용으로 운영 중.
- Leerness v1.36.184를 고정 설치하고 Windows CI에서 `leerness gate`를 필수 검증으로 실행함.
- 기본 설정 UX는 8개 공급자 카드(Codex/Claude/Grok/Cursor/Grok Bot/Copilot/Antigravity/OpenRouter)의 `연결 상태 + 로그인/다시 로그인 + 가능한 경우 계정 추가`와 `항상 위에/시작 시 실행/빈 계정 숨기기` 3개 기본 옵션만 바로 표시함.
- 기존 표시 방식/투명도/밀도/토큰 영역 높이, edge, raw 다계정 profile editor, Smart Routing, 자동화/동기화, OpenRouter 수동 Key/Management Key/router, GitHub PAT, Cursor cookie는 삭제하지 않고 닫힌 `고급 설정`으로 이동함.
- Codex는 `codex login`, Claude는 `claude auth login`, Grok는 `grok login`, Cursor는 `cursor-agent login` 우선/`agent login` fallback, Copilot은 `gh auth login`, Antigravity는 `agy` 실행으로 기존 공급자 인증 흐름을 시작함.
- Grok Bot usage provider는 Cursor 인증을 공유하므로 별도 자격증명을 생성하지 않고 Grok Bot 카드의 로그인도 Cursor 로그인으로 연결함.
- Codex/Claude/Grok의 `+ 계정`은 `%APPDATA%/how-much-is-tokens/profiles/<provider>/account-N`의 충돌 없는 관리형 config root를 자동 선택하고 `CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`GROK_HOME` 환경 경계에서 공식 CLI 로그인을 실행함. 인증 파일을 복사하거나 교체하지 않음.
- Copilot provider는 기존 파일 기반 GitHub 자격증명 외에 `gh auth token`을 credential-manager fallback으로 읽어 `gh auth login` 결과를 수동 PAT 붙여넣기 없이 재사용함.
- OpenRouter는 공식 localhost OAuth PKCE를 사용하며 callback은 `127.0.0.1` 임의 포트에만 bind함. authorization code exchange와 발급 API Key는 main process에서 처리하고 기존 profile safeStorage 저장 함수로 즉시 암호화함; preload/page에는 raw Key를 반환하지 않음.
- OpenRouter v1.0.24 localhost request router의 loopback/fail-closed/no-replay 보안 경계는 변경하지 않음.
- Windows validation run `34076732991`, 기본 옵션 축소 후 `34076905507`, Grok Bot/collision-avoidance까지 포함한 최종 run `34077476812`에서 syntax, complete `npm test`, Leerness gate, DPAPI secure-storage, Electron minimal-layout smoke가 모두 성공함.
- package/package-lock은 npm workflow run `34077244587`로 v1.0.25에 동기화했고 모든 일회성 validation/sync workflow는 feature branch에서 제거함.

## Next
- 계획된 작업 없음 <!-- leerness:auto -->
- PR #42 최종 Windows CI 확인, main 병합 및 사용자 Admin/Analytics API 자격증명으로 실제 조회 확인 필요.
- 소스와 `.leerness`는 비공개 개발 저장소에만 둔다.

## Blockers
- (없음) <!-- leerness:auto -->
- 실제 공급자 로그인은 사용자 브라우저/CLI 상호작용이 필요하므로 CI는 command selection, 격리 environment, OAuth loopback/exchange boundary를 fixture/mock으로 검증함.
