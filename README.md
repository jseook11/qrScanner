# 큐아리

카메라(폰·태블릿·노트북 웹캠)로 찍은 QR을 다른 화면에 실시간으로 띄우는 웹 앱.
Cloudflare Worker + 방마다 Durable Object 하나. 설치할 앱은 없다.

- **보내는 사람**(찍는 사람, 수혜자): 카메라가 계속 QR을 읽고, 내용이 바뀌면 바로(같아도 1분마다) 올린다.
  원본 QR의 모듈 행렬을 그대로 보내므로 받는 화면의 QR은 원본과 모듈 단위로 같다.
- **받는 사람**(최대 10명): QR 이미지만 본다. 내용 텍스트는 보여 주지 않는다.
- QR 한 장은 3분 뒤 사라진다.

## 연결

비밀번호는 없다. 링크 하나가 전부다.

1. 누구든 시작한다. 받는 쪽은 "이 화면에서 받기", 보내는 쪽은 "QR 찍어 보내기".
2. 받는 화면에 뜬 QR을 보낼 기기로 찍으면 그 기기가 보내는 쪽으로 들어간다.
   폰 기본 카메라로 찍어도 되고, 이 사이트의 스캐너로 찍어도 된다 (스캐너는 우리 링크 QR을 보내지 않고 그 링크로 들어간다).
3. 보내는 쪽은 "링크 공유"로 받는 사람을 더 부를 수 있다.
4. **처음 QR을 올린 기기가 보내는 사람**이 된다 (브라우저가 만든 토큰을 `localStorage`에 둔다). 다른 기기는 못 올린다.
5. 보내는 쪽은 "공유 끝내기"로 바로 닫을 수 있다.

## 방이 닫히는 때

| 조건 | 값 | 위치 (`worker/src/index.js`) |
|---|---|---|
| 보내는 사람 무응답 (10초마다 ping) | 45초 이상 | `SENDER_LOST` |
| 아무 일 없음 | 30분 | `IDLE` |
| 보내는 쪽이 "공유 끝내기" | 바로 | - |
| 방 주소 최대 수명 | 24시간 | `MAX_AGE` |

보내는 화면은 Wake Lock으로 화면을 켜 둔다. 화면을 끄거나 다른 앱으로 가면 끊긴 것으로 보고 방이 닫힌다.

## 남용 막기

- 방 ID = 생성 시각 + 랜덤 80bit + HMAC(`ROOM_SECRET`) 64bit. 서명이 안 맞거나 24시간 지난 ID는
  Durable Object를 깨우지 않고 엣지에서 404로 끝난다. 방 목록 API는 없다.
- IP당 방 만들기 분당 10번, 방 접속 분당 60번 (Workers Rate Limiting, `wrangler.jsonc` `ratelimits`).
- 방당 받는 사람 10명, 업로드 초당 5번, 행렬 크기 검사(QR 버전 1~40).
- 로그인 QR 경고: 서버가 올라온 QR을 해독해 로그인·기기 연결 QR로 보이거나 읽을 수 없으면, 받는 화면이 QR 대신
  경고를 먼저 띄운다 ("알고 있어요, 보기"를 눌러야 보인다). 바뀌는 로그인 QR을 실시간으로 옮기는 계정 탈취 수법을 막기 위해서다.
  판정 규칙은 `worker/src/guard.js`.

## 개발

```sh
cd worker
npm ci
printf 'ROOM_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npm run dev            # http://localhost:8787
```

카메라는 HTTPS(또는 localhost)에서만 열린다. 폰에서 시험하려면 배포하거나 HTTPS 터널을 쓴다.

## 배포

```sh
./deploy.sh
```

lab 계정의 https://quuari.co 로 빌드·배포하고, `ROOM_SECRET`이 없으면 만들어 넣는다.
도메인은 Spaceship에서 샀고 네임서버만 Cloudflare(lab 계정 존)로 돌렸다. 갱신은 Spaceship에서.
내리기: `cd worker && CLOUDFLARE_ACCOUNT_ID=c0860d595e8c3c07f288b6109402e72a npx wrangler delete`.

## 구성

구조·규칙은 `AGENTS.md`, 동작 스펙(메시지, 역할, 한도)은 `docs/spec.md`, 화면과 디자인 토큰은 `docs/design.md`.

```sh
cd worker
npm run check          # 규칙 검사 + 빌드
./brand/render.sh      # 아이콘·OG 그림을 고쳤을 때만
```

## 라이선스

MIT
