# Quuari design

- Scope: screens, layout rules, design tokens, brand assets.
- Related: `docs/spec.md`, `worker/web/pages/tokens.css`.

## Tokens

`worker/web/pages/tokens.css` holds the palette, radii, easing, type sizes and font (IBM Plex Sans KR).
Use-named tokens (`--scrim`, `--veil`, `--aim-line`, `--shadow-note`, `--shadow-thumb`, `--clay-hover`, `--clay-glow`)
say what they are for and are built from the palette.

## Stylesheets

- `worker/web/pages/tokens.css`: the only place with color, shadow and type values.
- `worker/web/pages/style.css`: uses token names only. The build concatenates tokens then style into one hashed file.
- UI state is given by attributes (`data-*`, `aria-*`), never by toggling classes, so a state name can never collide
  with a component class. `worker/scripts/check.mjs` enforces this, the token rules, and that every id the room
  script looks up exists in `room.html`.

## Layout

- Mobile first. At 768 px and wider the same single column widens and centers. No cards: content sits on the page.
- The room page draws every control at load and picks them by `body[data-mode]` (`send`, `view`, `closed`) so
  nothing shifts when the connection or camera state changes. The mode is set by an inline script before first paint.
- Send screen actions: "링크 공유" (full row), then "사진에서 고르기" and "공유 끝내기".
  Pasting an image (a screenshot) on the send screen reads it the same way as "사진에서 고르기".
- Receive screen actions: "링크 공유" and "내가 찍어 보내기"; the latter disappears while someone is sending.
- Camera on, off and retry are one button in one place (bottom of the frame).
- The camera preview is blurred so faces and rooms do not show; it clears while a QR (even an unreadable one) is in
  view and blurs again 1.2 s after it leaves. While the camera is on, "흐림 끄기" / "흐림 켜기" sits beside the camera
  button. Blur is on at every page load; turning it off is not remembered.
- A QR the server flags (`warn`) shows on the receive screen as a warning in place of the code: title, one
  sentence, and "알고 있어요, 보기". Pressing it shows the code and every later one in that tab.
- On a new read the aim frame flashes clay and Android vibrates for 30 ms.

## Copy

- Korean, short, no implementation words (방, 토큰, 연결 QR) and no filler ("이 기기에서").
- English name: Quuari. Product name: 큐아리.

## Brand assets

`worker/brand/`: `icon.svg` (three QR finder squares plus an outgoing arrow on clay), `icon-full.svg` (square,
for iOS), `og.html` (one OG image for every page). `worker/brand/render.sh` renders them with
headless Chrome into `worker/web/static/`, which the build copies as-is. Rendered files are committed.
The OG page loads its fonts from `worker/brand/fonts/` (IBM Plex Sans KR, OFL, see `OFL.txt` there).
