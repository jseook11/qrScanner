# Quuari (큐아리) spec

- Scope: what the product does, the room protocol, limits and why. Code lives in `worker/`.
- Related: `AGENTS.md` (rules), `docs/design.md` (UI and tokens), `README.md` (Korean overview for people).

## Product

A person holds a camera (phone, tablet, laptop webcam) in front of a QR code that only they can see and relays
it live to up to 10 screens elsewhere. The sender is the beneficiary; viewers just display the code.

Product decisions (not bugs):

- Web only. The iOS app and the Python script were dropped.
- No accounts, no passwords, no visible keys. A room is one signed random URL; holding it is the ticket.
- 1 sender : N viewers, N <= 10. N:N may come later, so the room stores its item per sender.
- Sending is always continuous and automatic. Target QR codes rotate, so the scanner uploads on every change and
  re-uploads an unchanged code every 60 s to keep it alive.
- An item lives 3 minutes (`QR_TTL`). Viewers see only the QR image, never the decoded text. No payload encryption: the
  server reads the text only for the login-QR guard below, and a 3-minute code does not justify key exchange.
- Login-QR guard: the server decodes each new matrix (`worker/src/qrdecode.js`) and classifies the text
  (`worker/src/guard.js`). A QR that looks like a login or device-link code, or that the server cannot read, reaches
  viewers with `warn`, and the receive screen shows a warning instead of the code until the viewer presses
  "알고 있어요, 보기" (once per tab). Relaying a rotating login QR live is exactly the account-takeover pattern
  (QRLJacking), so the room warns the person who would scan it. It warns rather than blocks so a legitimate relay
  (logging in a family TV) still works. Rules are plain string checks: the URL host against a list of login
  services, app-link schemes, the WhatsApp link format, and "login" anywhere. Hosts common on everyday QR codes
  (naver.com, youtube.com) are listed only by their login host. The text is
  used only for this check: never stored, never sent to viewers. Detections are logged as `{"guard": kind}` only.
  The check runs on the server because a sender can skip any client-side check.
- The re-rendered QR is module-exact when possible (zxing-wasm `ReadResult.symbol`), otherwise re-encoded from the
  decoded text (mirrored reads, invalid sizes).
- The scanner recognizes our own room URL in a QR and joins that room as sender instead of relaying it.
- A per-room OG image is not made: messengers cache preview images for days, a QR in a preview is never scanned,
  and a cached room QR would outlive the room. One static OG image serves every page.
- Only the landing page is indexed. Room and send pages carry `noindex` and are not blocked in `robots.txt`, so
  messenger preview scrapers can still read their OG tags.

## Roles

A WebSocket's role is stored in its attachment.

| Role | Who | Counted as viewer | Cap |
|---|---|---|---|
| `sender` | the device whose token hash equals the room's `senderHash` and that opened the send screen | no | 1 |
| `pending` | a send screen that has not uploaded yet | no | 3 |
| `viewer` | a receive screen | yes | 10 |

- The first upload from a `pending` socket claims the room synchronously (no `await` between check and set), so two
  devices racing cannot both claim it. Others get `error {code: "taken"}` and stop their camera.
- The token is a random string kept in `localStorage` (in-memory fallback). The server stores only its SHA-256.
- A sender that opens the receive screen with the same token releases the role; the room stays alive and any
  device may claim it with its next upload. The UI no longer offers this switch, but the path stays for a reopened link.

## Room lifecycle

| Event | Rule | Constant |
|---|---|---|
| Sender silent (no upload, no ping) | room explodes | `SENDER_LOST` 45 s, checked every `TICK` 15 s |
| Nothing happens | room explodes | `IDLE` 30 min |
| Room ID age | room explodes; ID rejected at the edge | `MAX_AGE` 24 h |
| Sender presses "공유 끝내기" twice | room explodes with reason `ended` | - |

Exploding broadcasts `gone {reason}`, closes sockets with 4004, deletes storage, and keeps a tombstone until
`created + MAX_AGE` so a late join still gets `gone`. Reasons: `sender-lost`, `idle`, `expired`, `ended`.

`end` is accepted only from the room's sender, or from a `pending` socket while nobody has claimed the room.

## Room ID

`base64url( created_seconds[4] | random[10] | HMAC-SHA256(ROOM_SECRET)[8] )`, 30 characters. The edge rejects a
bad signature or an ID older than `MAX_AGE` with 404 before waking the Durable Object. There is no room listing.
Rotating `ROOM_SECRET` invalidates every open room.

## Protocol

`/api/rooms/<id>/ws`. Text frames are JSON except `ping`/`pong`, which the Durable Object answers without waking
(hibernation auto-response); the last ping time is the sender's liveness signal.

Client to server:

| Message | Meaning |
|---|---|
| `hello {send, token}` | join; `send` asks for the send side |
| `qr {w, bits}` | upload a matrix: `w` in 21..177 with `(w - 17) % 4 == 0`, `bits` = padded base64 of `ceil(w*w/8)` bytes, row-major, 1 = dark. At most 5 per second per socket |
| `end` | explode the room |

Server to client:

| Message | Meaning |
|---|---|
| `state {you, taken, item, created}` | reply to `hello`, and to a claim |
| `peers {sender, pending, viewers, taken}` | on every join and leave |
| `qr {item}` | new item `{at, w, bits, left, warn}` or `null` when it expired. `warn` is `"login"`, `"unread"` or `null` |
| `gone {reason}` | room exploded |
| `full` | role cap reached; socket closes with 4003 |
| `error {code: "taken"}` | upload from a device that is not the sender |

The client sends uploads only after `state` arrives; earlier reads are queued.

HTTP:

| Route | Meaning |
|---|---|
| `POST /api/rooms` | new room ID. Rate limit `CREATE_LIMIT` 10/min/IP |
| `GET /api/rooms/<id>/ws` | WebSocket. Rate limit `JOIN_LIMIT` 60/min/IP |
| `GET /api/stats` | `{people, rooms}`: approximate global concurrency |
| `/send`, `/r/<id>` | the room page; a bad `<id>` gets the closed-link page with 404 |

## Global concurrency

Each room reports its open socket count to one `Stats` Durable Object (`idFromName("global")`) when the count
changes, on every alarm, and 0 when it explodes. `Stats` drops entries not refreshed for `IDLE` + 2 min, so a room
that vanished without reporting (a deploy) disappears within ~32 min. The number is an estimate by design; the
landing page shows it and hides it at 0.

## Caching

Hashed files under `/assets/` are `immutable` for a year. HTML revalidates by ETag; the room page is the same file
for every room, so `/r/<id>` revalidates to 304. Icons and OG images keep fixed names.
