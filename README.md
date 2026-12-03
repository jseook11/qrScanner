# qrScanner

사진 속이나 카메라에 비친 QR을 원본과 모듈 단위로 똑같은 깨끗한 흑백 QR로 다시 그리는 iOS 앱과,
그 결과를 3분 동안 웹에 띄워 주는 임시 공유 페이지(Cloudflare Worker + Durable Object).

- 앱(QR 펴기): 사진을 고르거나 실시간 스캔하면 QR 구조(`CIQRCodeDescriptor`)를 그대로 다시 그려 사진 앱에 PNG로 저장하고 서버에 올린다.
- 서버: 마지막 1장만 3분 보관한다. 페이지는 WebSocket으로 새 QR을 바로 받고, 남은 시간 막대와 지금 보는 사람 수를 보여 준다.
- `python/flatten_qr.py`: 같은 일을 하는 데스크톱 스크립트 (OpenCV + zxing-cpp).

## 배포

필요한 것: Cloudflare 계정에 있는 존(도메인), `wrangler` 로그인, Xcode, (프로젝트를 다시 만들 때) XcodeGen.

```sh
./deploy.sh qr.example.com
```

스크립트가 워커 주소(`worker/wrangler.jsonc`)와 앱 업로드 주소(`Sources/ContentView.swift`)를 같은 도메인으로 맞추고
워커를 배포한다. 페이지 이름은 도메인 첫 부분이다 (`qr.example.com` → `qr`).

1. 1~2분 기다렸다 `https://<도메인>/`을 연다. 인증서가 나오기 전에 열면 DNS가 "없는 주소"를 한동안 캐시할 수 있다.
2. Xcode에서 서명 팀(`project.yml`의 `DEVELOPMENT_TEAM`)과 번들 ID를 자기 것으로 바꾸고 폰에 설치한다.
   도메인을 바꿨으면 앱을 다시 설치한다 (업로드 주소가 앱에 들어 있다).

내리기:

```sh
cd worker && wrangler delete
```

워커, 커스텀 도메인, DNS, Durable Object(저장된 QR 포함)가 같이 지워진다.

## 기본값

| 항목 | 기본값 | 위치 |
|---|---|---|
| 보관 시간 | 3분, 마지막 1장만 | `worker/src/index.js` `TTL` |
| 실행 위치 | 서울 (`aws:ap-northeast-2`), Durable Object는 `apac` | `worker/wrangler.jsonc` `placement`, `index.js` `locationHint` |
| 인증 | 없음. 주소를 아는 누구나 보고 올릴 수 있다 | - |
| 앱 저장 | 처리할 때마다 사진 앱에 PNG 저장 + 업로드 | `Sources/ContentView.swift` |

호스트 이름은 인증서 발급 때 공개 CT 로그에 올라가므로 비밀이 아니다. 보호 장치는 3분 TTL뿐이니
민감한 QR이면 쓰고 바로 내린다.

## 구성

```text
deploy.sh              도메인 하나로 워커 + 앱 주소 맞추고 배포
project.yml            XcodeGen 설정 (수정 후 `xcodegen generate`)
Sources/
  QRProcessor.swift    QR 구조를 그대로 다시 그림: 사진 분석(flatten)과 스캔(render)
  QRScanner.swift      실시간 스캔 (셔터·소리 없음)
  ContentView.swift    화면, 사진 저장, 업로드(uploadURL), 공유 버튼
worker/
  wrangler.jsonc       워커 설정 (도메인은 routes[0].pattern)
  src/index.js         업로드·페이지·접속자 수. 상태는 Durable Object `Room` 하나
python/
  flatten_qr.py        데스크톱 버전 (`pip install opencv-python-headless numpy zxing-cpp`)
```

엔드포인트: `GET /`, `PUT /upload` (`Content-Type: image/png`, QR 내용은 `X-QR-Payload` 헤더에 percent-encoding),
`GET /qr.png`, `GET /status`, `GET /ws`.

## 라이선스

MIT
