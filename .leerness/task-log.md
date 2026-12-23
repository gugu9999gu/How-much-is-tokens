---
leernessRole: task-log
readWhen:
  - 작업 이력 확인
updateWhen:
  - 모든 의미 있는 작업 후
doNotStore:
  - 실제 토큰
  - 비밀번호
  - 운영 쿠키
  - 민감한 개인정보 원문
---
<!-- leerness:managed -->
# Task Log

## 2026-09-04
- Leerness v1.36.184 initialized.

## 2026-09-05 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-09-05 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-09-23
- v1.0.34 사용량 카드에 Claude 5시간 한도, Claude/Codex 리셋 쿠폰, CLI 버전·업데이트 가능, 결제·갱신일 표시를 추가. 쿠폰 소비와 결제일 추정은 하지 않음. 공개 릴리스는 미게시.
- 이 PC의 Codex/Claude/agy 자격증명으로 결제일 조회를 확인. Codex 결제 API는 403, Claude는 구독 시작일만, agy는 한도 갱신만 가능. 카드 UI를 메타 칸으로 정리.

## 2026-09-23 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-09-23 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-09-23
- Grok access token 만료 시 OIDC refresh로 잔여량을 유지하고, 실패해도 마지막 잔여량을 남기도록 수정. v1.0.35 공개 배포 run 35816119880.

## 2026-09-23 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-09-27
- Claude 액세스 토큰 만료 후 사용량 추적이 끊기던 문제를 OAuth refresh로 수정. 실패 시 refresh token은 유지하고 마지막 사용량을 남긴다. 이 PC에서 만료 토큰 갱신 후 usage 조회 성공.
- v1.0.37 공개 배포 run 36285104521. EXE SHA-256 7e5b88cddfc997a797a2e4aa85a98ed400e92beb89870933d2f80fe9df0a0bae. 한도 갱신일 표시도 포함.

## 2026-09-27 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-10-21 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-10-26
- The X Subscription 목록가를 v1.0.47에 반영. Ultra 사용량 모델, SuperGrok 개별 가격, 주간 풀 퍼센트는 추정하지 않음.
- 공개 릴리스 run 40256604156. EXE SHA-256 372d1e23fea54d6c62d472c008833a7833857ae155a66d5309c8565faa904f74. Windows CI run 40256627454 success.

## 2026-10-26 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-10-26
- 통합 플래그가 있는 계정은 Cursor, Grok, Grok Bot을 X Subscription 카드 한 장으로 합침. 이 PC는 Premium, 공유 주간 풀, 포함 제품 Cursor · Grok · Grok Bot. 플래그 없는 레거시는 카드를 유지. v1.0.48.
- 공개 릴리스 run 40262162117. EXE SHA-256 3dc4f20aeeece90bdd9071cb99e801868abfc23497cc0856017b5a8518f6d4f4. Windows CI run 40262181718 success.

## 2026-10-26 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-12-04 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-12-04 session-close
- Generated session-handoff.md and refreshed current-state.md.

## 2026-12-18
- v1.0.54 공개 배포 완료 (`main` `6311f02`, `gugu9999gu/How-much-is-tokens-releases` `v1.0.54`, EXE SHA-256 `77ff36a2b06fcff825c34930725a0835f6640067e10bbc8cdc30d5f91eaf74a8`). Windows `codex` CLI 업데이트 `EBUSY` 복구·위젯 소유 `codex app-server` 일시 정지/프로세스 트리 정리 및 Antigravity 사용량·CLI 설치 복구 반영.

## 2026-12-22
- v1.0.55 공개 배포 완료 (`main` `21f16ae`, Windows CI `51205957304`, 공개 배포 `51205957352`, `gugu9999gu/How-much-is-tokens-releases` `v1.0.55`, EXE SHA-256 `1f4f6bd484d4635c9654536449cc2fbcca9ea1fc4af04916f5ca5eecfaea8c78`). 실행 중이던 v1.0.54 위젯의 주기적 추적 멈춤 원인(HTTP 미종료 프로미스 -> `Promise.all` 무기한 대기 -> `fetching` 락 고착) 진단 후 하드 타임아웃·공급자 격리·`RefreshController` 워치독/절전 복구·서브프로세스 트리 종료를 반영.
