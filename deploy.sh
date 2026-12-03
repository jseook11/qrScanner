#!/bin/zsh
# 사용법: ./deploy.sh   → https://quuari.co (lab 계정)
# 빌드하고 배포한 뒤, 방 ID 서명 키가 없으면 만들어 넣는다.
set -euo pipefail

export CLOUDFLARE_ACCOUNT_ID=${CLOUDFLARE_ACCOUNT_ID:-c0860d595e8c3c07f288b6109402e72a} # lab
cd ${0:A:h}/worker

[[ -d node_modules ]] || npm ci
npm run check   # 검사 + 빌드
npx wrangler deploy

# 서명 키는 처음 한 번만 만든다 (바꾸면 열려 있는 방 주소가 모두 무효가 된다)
if ! npx wrangler secret list 2>/dev/null | grep -q '"ROOM_SECRET"'; then
  openssl rand -hex 32 | npx wrangler secret put ROOM_SECRET
fi

echo "\n배포 완료: https://quuari.co/"
