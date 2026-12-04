---
leernessRole: plan
readWhen:
  - 작업 시작 전
  - 새 요청 접수
  - 범위 변경
  - 신규 프로젝트 감지
updateWhen:
  - 계획 추가/수정/드랍
  - milestone 변경
  - 목표 변경
doNotStore:
  - 실제 토큰
  - 비밀번호
  - 운영 쿠키
  - 민감한 개인정보 원문
---
<!-- leerness:managed -->
# Plan

## Goal
- Windows 데스크톱에서 AI 서비스별 구독 quota·크레딧·잔액을 정확히 표시하고, 사용자가 명시적으로 등록한 다계정/API 키를 안전하게 선택·전환할 수 있는 위젯을 유지한다.
- 인증정보 원문은 가능한 경우 OS 보안 저장소에만 보관하고, 자동 라우팅은 보수적으로 fail-closed 하며 검증 가능한 CI 증거를 남긴다.
- 기본 설정 UX는 자격증명 파일/경로/토큰 문자열을 직접 다루지 않아도 되도록 공급자별 로그인/연결 중심으로 유지한다.

## Scope
- Claude, Codex/ChatGPT, Cursor, Copilot, Grok/Grok Bot, Antigravity, OpenRouter의 실제 upstream usage/quota/credit 정보 표시.
- CLI 계정 프로필과 API 키 프로필을 서로 격리하고 계정별 상태/캐시를 분리.
- OpenRouter API 키 프로필의 Electron safeStorage 암호화 저장, 사용량 카드, localhost OpenAI-compatible 요청 라우팅.
- Codex/Claude/Grok/Cursor/Copilot/Antigravity의 기존 공식 CLI/OAuth 로그인 흐름을 앱 설정에서 시작하고, Grok Bot은 Cursor 인증 공유 사실을 명시하며, OpenRouter는 localhost OAuth PKCE로 연결.
- 수동 profile 경로/API Key/PAT/cookie 및 Smart Routing 세부값은 삭제하지 않고 접힌 고급 설정으로 제공.
- Windows CI의 회귀 테스트, Leerness gate, secure-storage/renderer/Antigravity smoke, portable EXE build.
- Private 개발 저장소와 Public 바이너리 Release 저장소의 분리 배포.

## Out of Scope / Dropped
| ID | Item | Reason | Date |
|---|---|---|---|
| OOS-0001 | ChatGPT/Codex 구독 로그인 정보를 일반 OpenAI/OpenRouter API Key처럼 사용 | 구독/CLI 인증과 API 자격증명은 별도 보안·과금 표면이며 투명 변환하지 않음 | 2026-09-06 |
| OOS-0002 | localhost 라우터를 LAN/WAN 인터페이스에 공개 | 자격증명 프록시 공격면을 늘리므로 127.0.0.1 전용 유지 | 2026-09-06 |
| OOS-0003 | 스트리밍 응답 전달 시작 후 다른 API Key로 요청 재전송 | 중복 과금·중복 side effect 위험 때문에 금지 | 2026-09-06 |
| OOS-0004 | 공급자 인증 파일을 앱이 복사/교체해 계정을 전환 | 기존 공식 로그인 저장소를 존중하고 계정별 config root만 격리하는 정책 유지 | 2026-09-07 |

## Milestones

### M-0001. 개발/배포 저장소 및 Leerness 운영 경계 구축
Status: done
Progress: 100%

Tasks:
- [x] 개발 저장소를 Private으로 운영
- [x] Public `How-much-is-tokens-releases` 바이너리 배포 저장소 분리
- [x] `RELEASE_REPO_TOKEN` cross-repository read/write 실제 검증
- [x] Leerness v1.36.184 설치 및 Windows CI gate 연동
- [x] v1.0.23 portable EXE/체크섬 공개 배포 경로 검증

### M-0002. v1.0.24 OpenRouter secure multi-key localhost router
Status: done
Progress: 100%

Tasks:
- [x] OpenRouter API/Management Key를 프로필별 safeStorage 암호문으로 격리
- [x] 기존 단일 OpenRouter key를 `default` 프로필로 호환/이전
- [x] 프로필별 usage/credit 카드 표시
- [x] 127.0.0.1 전용 OpenAI-compatible `/v1` request router 구현
- [x] 별도 로컬 Bearer 인증 토큰 및 client credential 헤더 비전달
- [x] priority fallback / max remaining 정책, 401/402/403/429 cooldown/failover, 503 fail-closed 구현
- [x] 비멱등 POST network failure의 502/no-replay 및 안전 메서드 network failover 구현
- [x] 응답 commit 이후 streaming replay 금지
- [x] unit/security/DPAPI/renderer 사전 검증
- [x] PR #26 정식 Windows CI 및 portable EXE build 통과
- [x] main squash merge 및 post-merge Windows CI 통과
- [x] Public v1.0.24 Release에 portable EXE/`SHA256SUMS.txt`/명시적 공개 노트만 게시

### M-0003. v1.0.25 미니멀 계정 연결 허브
Status: in-progress
Progress: 92%

Tasks:
- [x] 설정 상단에 Codex/Claude/Grok/Cursor/Grok Bot/Copilot/Antigravity/OpenRouter 연결 카드 추가
- [x] 기본 설정을 `계정 연결 + 항상 위에/시작 시 실행/빈 계정 숨기기`로 축소
- [x] 기존 복잡한 다계정/API/Smart Routing/표시 세부 설정을 접힌 고급 설정으로 이동
- [x] Codex `codex login`, Claude `claude auth login`, Grok `grok login`, Cursor `cursor-agent login`, Copilot `gh auth login`, Antigravity `agy` 로그인 실행 경로 추가
- [x] Grok Bot 카드가 별도 인증을 만들지 않고 Cursor 로그인/자격증명 공유 사실을 표시
- [x] Codex/Claude/Grok 추가 계정의 관리형 격리 config root 자동 생성 및 filesystem collision avoidance
- [x] OpenRouter localhost OAuth PKCE 및 main-process-only key exchange/safeStorage 저장 구현
- [x] GitHub CLI credential-manager 토큰을 Copilot 조회 fallback으로 재사용
- [x] unit/static/renderer smoke 테스트 범위 추가
- [x] Windows 사전 검증 run `34076732991` 및 `34076905507`에서 전체 회귀/gate/DPAPI/renderer smoke 통과
- [x] package/package-lock v1.0.25를 npm workflow run `34077244587`로 동기화
- [x] Grok Bot/collision-avoidance 포함 최종 Windows 사전 검증 run `34077476812` 통과
- [ ] 정식 PR Windows CI 및 portable build 통과
- [ ] main 병합 및 Public v1.0.25 Release 게시

### M-0004. v1.0.34 한도·리셋 쿠폰·CLI 버전·결제 주기 표시
Status: done
Progress: 100%

Tasks:
- [x] Claude 세션 한도를 5시간 한도로 표시
- [x] Claude 리셋 쿠폰은 OAuth usage에서 읽기 전용 조회. surface 비공개면 수량을 만들지 않음
- [x] Codex 리셋 쿠폰 수량은 wham `available_count`를 우선하고 만료일은 상세 조회가 될 때만 표시. 소비 API는 호출하지 않음
- [x] 사용량 카드에 설치 CLI 버전과 업데이트 가능 여부 표시
- [x] 공급자가 준 결제·갱신일만 표시하고, 없으면 추정하지 않음
- [x] 커밋 후 Public v1.0.34 Release를 `How-much-is-tokens-releases`에 게시

### M-0005. OpenAI·Anthropic API 분석 계정 추적
Status: in-progress
Progress: 95%

Tasks:
- [x] OpenAI Admin 사용량/비용 API, Anthropic Analytics API(베타) 계약 검증
- [x] API 키 원문은 Electron safeStorage에만 암호화하고 다계정 프로필 격리
- [x] API Key ID별 월간 비용과 토큰 사용량, 페이지네이션 및 권한 오류 처리
- [x] 사용액과 실제 잔여 크레딧을 구별하고 불가능한 잔액 조회는 미지원 표시
- [x] 설정의 API 키 등록 바로가기·설명 및 간소화 UI 표시
- [x] 단위 파서/보안 경계/옵션/페이지네이션 테스트 추가
- [x] Tracking ID별 추가 프로필, 실제 키 식별자 필터, 월 예산 USD 편집·초기화·초과액 및 계산값 구분
- [x] Windows 보안 저장소 및 렌더러 Tracking ID 폼 smoke 테스트 추가
- [ ] 정식 PR Windows CI에서 npm test, 렌더러 스모크, Leerness gate 확인
- [ ] 사용자 소유 관리자 자격증명으로 실제 API 값 검증

### M-0006. 1% 토큰 색상과 Claude Fable 주간 한도 동기화를 검증하고 v1.0.53 배포
Status: in-progress
Progress: 60%
Done-When: 0~100%의 색상 101개 및 Fable 공용 주간 한도 연동 검증, Windows CI 성공, 공개 v1.0.53 EXE/체크섬 게시 확인.

Tasks:
- [x] 1% 색상 보간과 Claude Fable 주간 한도 연동 구현 및 로컬 회귀 테스트
- [ ] Windows 렌더러/보안 저장소/포터블 빌드 검증
- [ ] 공개 v1.0.53 릴리스와 EXE/체크섬 확인
