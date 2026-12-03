# AGENTS.md

큐아리(Quuari): 카메라로 찍은 QR을 다른 화면에 실시간으로 띄우는 웹 앱. Cloudflare Worker 하나와 방마다
Durable Object 하나로 돈다. 운영 주소는 `quuari.co` (Cloudflare lab 계정).

이 파일에는 모든 작업에 걸리는 규칙만 둔다. 동작 설명은 `docs/`에 있다.

| 작업 | 먼저 읽을 것 |
|---|---|
| 제품 결정, 역할, 방 수명, 메시지, 한도 | `docs/spec.md` |
| 화면 배치, 토큰, 문구, 아이콘·OG 그림 | `docs/design.md` |
| 사람용 한국어 안내 | `README.md` |

## 구조

| 경로 | 무엇 |
|---|---|
| `worker/src/index.js` | 엣지 라우팅, 방 ID 서명, Durable Object `Room`(역할·수명·폭파)과 `Stats`(전체 동접) |
| `worker/src/qrdecode.js`, `guard.js` | 서버 쪽 QR 해독(행렬 → 글)과 로그인 QR 경고 판정. 시험은 `worker/scripts/test-guard.mjs` |
| `worker/web/room.js` | 방 페이지 (보내기·받기, 카메라, 연결 표시) |
| `worker/web/scan-worker.js`, `qr.js` | QR 읽기(zxing-wasm) → 모듈 행렬, 행렬 압축과 SVG 그리기 |
| `worker/web/pages/` | 페이지 HTML, `tokens.css`, `style.css`. HTML의 `{{이름}}`은 빌드가 해시 붙은 경로로 바꾼다 |
| `worker/web/static/` | 아이콘·OG 이미지·매니페스트. 이름 그대로 나간다. 그림은 `worker/brand/render.sh`로 만든다 |
| `worker/brand/` | 아이콘·OG 원본(SVG, HTML) |
| `worker/scripts/check.mjs` | 기계로 잡는 규칙 (상태는 속성으로, 색은 토큰으로, id 존재) |
| `worker/build.mjs` | `web/` → `public/` (생성물, 커밋하지 않는다) |
| `deploy.sh` | 검사·빌드·배포, 서명 키가 없으면 만든다 |

## 검사

- `cd worker && npm run check`: 규칙 검사, 해독·경고 시험, 빌드. 커밋과 배포 전에 통과해야 한다. `deploy.sh`도 이걸 먼저 돈다.
- 화면을 바꿨으면 dev 서버(`npm run dev`, localhost:8787)에서 실제로 본다. 받기 화면은 QR이 도착한 상태까지 본다.
  실제 카메라·진동·공유 시트는 폰에서만 확인되니, 못 본 것은 보고에 적는다.
- 서버 동작은 WebSocket을 직접 열어 확인한다 (node의 `WebSocket`). 토큰은 16자 이상이어야 받아들여진다.

## 반드시

- **이모지 금지.** 코드, 문서, 화면 문구, 커밋 모두.
- **사용자에게 하는 보고와 대화는 한국어로 한다.**
- 검사가 실패하면 검사가 아니라 코드를 고친다.
- **고친 결함은 검사로 남긴다.** 기계로 잡을 수 있으면 `worker/scripts/check.mjs`나 구조로 막고, 문서에 주의 문구를 더하지 않는다.
- **상태는 속성으로.** 화면 상태는 `data-*`·`aria-*`로 주고 클래스를 켜고 끄지 않는다. 색·그림자 값은 `tokens.css`에만 둔다.
- **화면 문구에 구현 용어를 쓰지 않는다** (방, 토큰, 연결 QR, 서버). 필요 없는 말("이 기기에서")도 뺀다.
- `docs/spec.md`의 "Product decisions"는 버그가 아니다. 바꾸려면 사용자에게 먼저 묻는다.
- 받는 화면에 QR 말고 다른 내용(해독한 글, 사진)을 띄우지 않는다. 그런 기능 요청은 운영 위험(링크 하나로 아무 내용이나
  여러 화면에 뿌리는 도구)을 먼저 설명한다.
- `ROOM_SECRET`을 바꾸지 않는다. 열려 있는 방 주소가 모두 무효가 된다.
- 리소스 생성·삭제(워커, 계정 서브도메인, DNS), `wrangler.jsonc`의 이름·도메인·바인딩 변경은 요청받았을 때만 한다.
  Durable Object 클래스를 더하거나 지우면 `migrations`에 새 태그를 더한다. 옛 태그는 고치지 않는다.
- 배포는 `./deploy.sh` 하나로 한다.

## 작업 방식 (브랜치·머지)

- **메인 체크아웃에서 새 브랜치를 만들거나 HEAD를 바꾸지 않는다.** 워크트리로 분기해 진행한다 (`EnterWorktree`).
  여러 세션이 같은 저장소에서 동시에 일한다.
- 다른 세션이 쓰는 워크트리·브랜치는 건드리지 않는다.
- **작업 단위가 끝나면 묻지 않고 바로 커밋한다.** 검사(`npm run check`)를 통과한 상태로, 한 커밋에 한 작업.
- 머지는 요청받았을 때만 `git merge --no-ff`로 한다. `--squash`·`--rebase`·fast-forward는 쓰지 않는다.
- 머지 커밋 메시지는 그 작업 요약 한 줄이고 커밋과 같은 꼴로 쓴다: `merge(area): summary`, 여러 곳에 걸친 작업은
  `merge: summary`. `git log --first-parent`의 한 줄이 작업 하나다.
- 머지 뒤에는 워크트리와 `worktree-*` 브랜치를 정리한다:
  `git worktree remove .claude/worktrees/<name>` → `git branch -d worktree-<name>`.
- 새 워크트리에는 `worker/node_modules`와 `worker/.dev.vars`가 없다. `worker/`에서 `npm ci`로 설치하고,
  `.dev.vars`는 메인 체크아웃의 것을 복사한다 (서명 키가 달라지면 로컬 방 주소가 맞지 않는다).
- 운영 배포는 메인에서 머지한 뒤에 한다. 워크트리끼리 배포하면 서로 덮는다.
- 포트를 쥔 다른 프로세스는 죽이지 않는다. 8787이 차 있으면 `npm run dev -- --port <빈 포트>`로 띄운다.

## 커밋

- 메시지는 영문. 첫 줄은 `type(area): summary`, 본문에는 왜와 바뀐 목록을 짧게.
  - `type`: feat / fix / style / refactor / chore / docs / test.
  - `area`: `worker` / `web` / `brand` / `docs`. `web`은 `worker/web/` 아래만 바꾼 커밋이다. 여러 곳이면 괄호 없이 쓴다.
- `Co-Authored-By` 같은 자동 서명 줄은 넣지 않는다.
- 의도한 파일만 `git add` 한다. `worker/public/`, `.wrangler/`, `.dev.vars`, 로그, 임시 파일은 넣지 않는다.
- push는 요청받았을 때만 한다.

## 문서를 쓸 때

- `docs/`는 영어 기술 스펙으로 쓴다: 지금의 규칙, 이유, 데이터 모양. 화면 문구는 한국어 그대로 인용한다.
  `README.md`는 사람이 읽는 한국어 안내라 영어로 옮기지 않는다.
- 코드가 이미 말하는 것을 옮겨 적지 않는다. 날짜 붙은 변경 기록과 예전 동작은 적지 않는다. 이력은 git에 있다.
- 문서와 코드가 다르면 코드가 맞다. 경로·메시지·상수를 바꾸면 같은 커밋에서 `docs/`도 고친다.
