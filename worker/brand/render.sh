#!/bin/zsh
# brand/*.svg, og.html → web/static/ 의 PNG. 그림을 고친 뒤에만 돌리면 된다 (결과는 커밋한다)
set -euo pipefail
cd ${0:A:h}
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT=../web/static
mkdir -p $OUT
shot() { "$CH" --headless --disable-gpu --hide-scrollbars --allow-file-access-from-files --default-background-color=00000000 --virtual-time-budget=2000 --window-size=$2,$3 --screenshot=$OUT/$4 "file://$PWD/$1" 2>/dev/null; }
# 헤드리스 Chrome은 작은 창을 제대로 못 찍어서 512로 찍고 줄인다
shot icon.svg 512 512 icon-512.png
shot icon-full.svg 512 512 apple-touch-icon.png   # iOS가 모서리를 직접 깎는다
sips -z 180 180 $OUT/apple-touch-icon.png >/dev/null
sips -z 192 192 $OUT/icon-512.png --out $OUT/icon-192.png >/dev/null
sips -z 32 32 $OUT/icon-512.png --out $OUT/icon-32.png >/dev/null
shot og.html 1200 630 og.png
shot "og.html?room" 1200 630 og-room.png
cp icon.svg $OUT/favicon.svg
ls -la $OUT
