#!/bin/zsh
# 사용법: ./deploy.sh <도메인>        예) ./deploy.sh qr.example.com
# 워커 주소와 앱 업로드 주소를 같은 도메인으로 맞추고 워커를 배포한다.
set -euo pipefail

host=${1:?"사용법: ./deploy.sh <도메인>   예) ./deploy.sh qr.example.com"}
if [[ ! $host =~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' ]]; then
  echo "도메인 형식이 아닙니다: $host" >&2
  exit 1
fi

root=${0:A:h}
config=$root/worker/wrangler.jsonc
app=$root/Sources/ContentView.swift

sed -i '' -E "s#(\"pattern\": \")[^\"]+#\1$host#" $config
sed -i '' -E "s#(URL\(string: \"https://)[^/\"]+#\1$host#" $app
grep -q "\"pattern\": \"$host\"" $config && grep -q "https://$host/upload" $app || {
  echo "주소 바꾸기 실패. $config, $app 를 확인하세요." >&2
  exit 1
}
echo "주소를 $host 로 맞췄습니다."

(cd $root/worker && wrangler deploy)

cat <<EOF

배포 완료: https://$host/
- 인증서 발급에 1~2분 걸립니다. 그 전에 열면 DNS가 '없음'을 캐시할 수 있으니 잠깐 기다렸다 여세요.
- 앱 업로드 주소가 바뀌었다면 Xcode에서 폰에 다시 설치하세요.
- 내리기: cd $root/worker && wrangler delete
EOF
