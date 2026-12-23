---
leernessRole: progress-tracker
readWhen:
  - 세션 시작
  - 세션 종료
  - 사용자 요청 상태 확인
updateWhen:
  - 작업 상태 변경
  - 검증 결과 추가
  - 사용자 요청 드랍
doNotStore:
  - 실제 토큰
  - 비밀번호
  - 운영 쿠키
  - 민감한 개인정보 원문
---
<!-- leerness:managed -->
# Progress Tracker

Status values: requested, planned, in-progress, waiting, on-hold, blocked, incomplete, done, dropped

| ID | Status | Request | Evidence | Next Action | Updated |
|---|---|---|---|---|---|
| T-0001 | done | Private 개발/Public Release 분리 및 Leerness 운영 경계 | plan:M-0001 · release-token run 33894555788 · PR #24/#25 | 유지보수 | 2026-09-05 |
| T-0002 | done | v1.0.24 OpenRouter secure multi-key localhost smart router | plan:M-0002 · PR #26 CI 33981095152 · main CI 33981334811 · release run 33981622986 · public v1.0.24 SHA-256 d0397fc8e158559f333d0c5b4b2329646a36825021c656c831104d8794a10211 | 운영 피드백 확인 | 2026-09-06 |
| T-0003 | done | 설정을 미니멀 연결 허브로 재구성하고 플랫폼별 공식 로그인 자격증명 흐름 제공 | plan:M-0003 · validation 34076732991/34076905507/34077476812 success · v1.0.25 이후 login/connection 후속 수정 v1.0.27~v1.0.30 배포 | 유지보수 | 2026-09-10 |
| T-0004 | done | v1.0.31 다계정/Smart Routing/프로필별 reset/CLI 유지보수 완성 | PR #35 · package/lock 1.0.31 sync · PR CI 34425225166 success · main CI 34425507838 success · public release run 34425787487 success · v1.0.31 SHA-256 27a6ea04b9025cf3ca6972dd3bd0e6ef4b08457c8b69c348ee29b8e2cee7d035 | 운영 피드백 확인 | 2026-09-10 |
| T-0005 | done | OpenRouter 추가 프로필/API Key를 직관적으로 추가·추적·정렬·삭제하는 설정 UX | PR #37 · PR CI 34454696918 success · main CI 34455308854 success · v1.0.32에 포함 공개 배포 | 운영 피드백 확인 | 2026-09-11 |
| T-0006 | done | 생성형 미디어 공급자 다계정 + 공식 MCP 잔여량 연동 | PR #38 · PR CI 34458617509 success · main CI 34548918824 success · public release run 34549274719 success · package/lock 1.0.32 sync · v1.0.32 SHA-256 56521664b4e8acf75380e0d1c8ac4fd8738cae69e1d9931642108107b8a25b66 | 운영 피드백 확인 | 2026-09-11 |
| T-0007 | done | Claude 5시간 한도, Claude/Codex 리셋 쿠폰 잔여, 설치 CLI 버전·업데이트 가능, 플랫폼별 결제·갱신일 표시 | plan:M-0004 · main 460e1b3 · public release run 35813268949 success · v1.0.34 SHA-256 4711a17aa0008efb3293862c113f9033d973df14547ba3362636c6b2496bac1f | 유지보수 | 2026-09-23 |
| T-0008 | done | 이 PC 자격증명으로 결제일 조회 가능 범위를 확인하고 카드 UI를 칸으로 정리 | 로컬 `npm test` 통과 · `electron test/renderer-layout-smoke.js --disable-gpu` 통과. Codex 구독 API 403, Claude는 구독 시작일만, agy는 한도 갱신 시각만 확인. v1.0.35에 포함 | 유지보수 | 2026-09-23 |
| T-0009 | done | Grok을 몇 시간 사용하지 않아도 잔여량이 카드에서 사라지지 않게 하고 배포 | main 7f13323 · public release run 35816119880 success · v1.0.35 SHA-256 9ed0cd19ff9784a3fd1aba4dfadb31bf45e35ff962eae91ecdc3a98dcd016f32 | 유지보수 | 2026-09-23 |
| T-0010 | done | 스마트 라우팅과 Codex 리셋 쿠폰 자동 사용이 Windows에서 동작하는지 확인하고 배포 | main 76dbd77 · public release run 35820007993 success · v1.0.36 SHA-256 3085e9df413617a941268bd27d45cb3424507e96b8cdcaed7c12adc477d5ef4a · 이 PC read-only 조회는 한도 미도달, 쿠폰 0장 | 유지보수 | 2026-09-23 |
| T-0011 | done | 결제일이 없는 플랫폼에 주간·월간 한도 갱신일을 표시 | main 97e09a8 · public release run 36285104521 success · v1.0.37 SHA-256 7e5b88cddfc997a797a2e4aa85a98ed400e92beb89870933d2f80fe9df0a0bae | 유지보수 | 2026-09-27 |
| T-0012 | done | Claude 사용량이 몇 시간 후 추적을 멈추고 재로그인을 요구하는 문제 | main 97e09a8 · public release run 36285104521 success · v1.0.37 SHA-256 7e5b88cddfc997a797a2e4aa85a98ed400e92beb89870933d2f80fe9df0a0bae · 이 PC 만료 토큰 갱신 후 usage ok, 쿠폰 소비 없음 | 유지보수 | 2026-09-27 |
| T-0013 | done | The X Subscription 목록가를 Cursor, Grok, Grok Bot에 반영하고 v1.0.47로 공개 배포 | aae62e7 · 로컬 `npm test` 통과 · `npm run leerness:gate` 0 실패 · public release run 40256604156 success · Windows CI 40256627454 success · v1.0.47 SHA-256 372d1e23fea54d6c62d472c008833a7833857ae155a66d5309c8565faa904f74 | 유지보수 | 2026-10-26 |
| T-0014 | done | 통합 계정은 X Subscription 카드 한 장으로 표시하고 v1.0.48로 공개 배포 | 1a70f0e · 로컬 `npm test` 통과 · `npm run leerness:gate` 0 실패 · public release run 40262162117 success · Windows CI 40262181718 success · v1.0.48 SHA-256 3dc4f20aeeece90bdd9071cb99e801868abfc23497cc0856017b5a8518f6d4f4 | 유지보수 | 2026-10-26 |
| T-0015 | in-progress | OpenAI·Anthropic API Tracking ID별 월간 비용·토큰·예산 잔여(계산) 및 다계정 저장 | plan:M-0005 · PR #42 · docs/llm-api-usage.md · test/llm-api-providers.test.js · Windows CI 41608804392에서 syntax/npm test/gate/Windows DPAPI/renderer smoke 통과, portable build 최종 확인 중 | PR CI 최종 빌드 확인 및 사용자 소유 관리자 계정으로 라이브 조회 검증 | 2026-11-03 |
| T-0016 | done | 토큰 색상 1% 보간 및 Claude Fable 공용 주간 한도 색상 동기화, v1.0.53 공개 배포 | renderer/app.js; test/visualization.test.js; test/renderer-layout-smoke.js; unit test: 51 Node script suites PASS; Command: npm test; Exit: 0; Windows CI 47259223416/47259854389 success; public release 47259854331 success; .leerness/review-evidence.md | 유지보수 | 2026-12-04 |
| T-0017 | done | v1.0.53 Windows 검증 및 공개 EXE/체크섬 배포 | docs/public-release-notes/v1.0.53.md; .leerness/review-evidence.md; renderer test: 6 Electron scripts PASS; Command: npm run test:renderer-layout; Exit: 0 (Windows CI); PR #48; main 87273fe; CI 47259854389 and release 47259854331 success; https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.53; SHA-256 249eaf93aa5d8cdeb276bf35a93f0ca5c22688550cc6d5e95c91341e596a5fd6 | 유지보수 | 2026-12-04 |
| T-0018 | done | Antigravity 사용량 정상 표시 및 Codex CLI Windows EBUSY 업데이트 오류 개선 후 v1.0.54 배포 | main 6311f02; docs/public-release-notes/v1.0.54.md; npm test 51/51 PASS; test:renderer-layout 6/6 PASS; test:secure-secrets 3/3 PASS; leerness:gate PASS; live updateCli('codex') 0.177.3 -> 0.179.0 PASS; https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.54; SHA-256 77ff36a2b06fcff825c34930725a0835f6640067e10bbc8cdc30d5f91eaf74a8 | 유지보수 | 2026-12-18 |
| T-0019 | done | 실행 중 위젯의 주기적 추적 멈춤(freeze) 원인 진단·수정 및 v1.0.55 배포 | main 21f16ae; docs/public-release-notes/v1.0.55.md; test/refresh-reliability.test.js; npm test 52/52 PASS; test:secure-secrets 3/3 PASS; test:renderer-layout 6/6 PASS; leerness:gate PASS; Windows CI 51205957304 success; public release 51205957352 success; https://github.com/gugu9999gu/How-much-is-tokens-releases/releases/tag/v1.0.55; SHA-256 1f4f6bd484d4635c9654536449cc2fbcca9ea1fc4af04916f5ca5eecfaea8c78 | 유지보수 | 2026-12-22 |
