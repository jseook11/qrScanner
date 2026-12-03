// 마지막으로 올라온 QR PNG 1장을 3분 동안만 보관하고 보여준다. 인증 없음 (임시용).
// 상태는 Durable Object 하나(Room)가 들고 있다: QR 1장 + 페이지 WebSocket 연결(= 접속자 수).
import { DurableObject } from "cloudflare:workers";

const TTL = 180; // 초
const MAX_BYTES = 1_000_000;
const NO_STORE = { "cache-control": "no-store" };
const OPEN = 1; // WebSocket.readyState

export class Room extends DurableObject {
  async current() {
    const meta = await this.ctx.storage.get("meta");
    if (!meta) return null;
    const left = Math.ceil(TTL - (Date.now() - meta.at) / 1000);
    return left > 0 ? { at: meta.at, payload: meta.payload, left } : null;
  }

  viewers(closing) {
    return this.ctx.getWebSockets().filter((ws) => ws !== closing && ws.readyState === OPEN).length;
  }

  broadcast(message, closing) {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing) continue;
      try { ws.send(text); } catch {}
    }
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/ws") {
      if (request.headers.get("upgrade") !== "websocket") return new Response("WebSocket only\n", { status: 426 });
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server); // 하이버네이션: 연결이 놀고 있을 땐 과금·메모리 없음
      server.send(JSON.stringify({ type: "qr", item: await this.current() }));
      this.broadcast({ type: "viewers", n: this.viewers() });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (pathname === "/upload") {
      const png = await request.arrayBuffer();
      if (png.byteLength === 0 || png.byteLength > MAX_BYTES) return new Response("크기 오류\n", { status: 413 });
      let payload = null;
      try { payload = decodeURIComponent(request.headers.get("x-qr-payload") ?? "") || null; } catch {}
      if (payload && payload.length > 4000) payload = null;

      const at = Date.now();
      await this.ctx.storage.put({ png, meta: { at, payload } });
      await this.ctx.storage.setAlarm(at + TTL * 1000);
      this.broadcast({ type: "qr", item: { at, payload, left: TTL } });
      return Response.json({ ok: true, at, ttl: TTL, viewers: this.viewers() }, { headers: NO_STORE });
    }

    if (pathname === "/qr.png") {
      const png = (await this.current()) && (await this.ctx.storage.get("png"));
      if (!png) return new Response("없음\n", { status: 404, headers: NO_STORE });
      return new Response(png, { headers: { "content-type": "image/png", ...NO_STORE } });
    }

    if (pathname === "/status") {
      return Response.json({ item: await this.current(), viewers: this.viewers() }, { headers: NO_STORE });
    }

    return new Response("Not Found\n", { status: 404 });
  }

  // 3분 뒤 정확히 삭제하고 열린 페이지에 알린다
  async alarm() {
    await this.ctx.storage.delete(["png", "meta"]);
    this.broadcast({ type: "qr", item: null });
  }

  async webSocketMessage(ws, message) {
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code); } catch {}
    this.broadcast({ type: "viewers", n: this.viewers(ws) }, ws);
  }

  async webSocketError(ws) {
    this.broadcast({ type: "viewers", n: this.viewers(ws) }, ws);
  }
}

export default {
  async fetch(request, env) {
    const { pathname, hostname } = new URL(request.url);
    // East Asia 에 한 번 만들어지면 그 자리에 계속 있는다
    const room = () => env.ROOM.get(env.ROOM.idFromName("main"), { locationHint: "apac" });

    if (request.method === "PUT" && pathname === "/upload") {
      if (!(request.headers.get("content-type") ?? "").startsWith("image/png")) {
        return new Response("PNG만 받습니다\n", { status: 415 });
      }
      return room().fetch(request);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed\n", { status: 405 });
    }

    if (pathname === "/") {
      // 페이지 이름은 도메인 첫 부분 (qr.example.com → qr)
      const label = hostname.split(".")[0].replace(/[^a-z0-9-]/gi, "");
      return new Response(page(label), { headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE } });
    }
    if (pathname === "/ws" || pathname === "/qr.png" || pathname === "/status") {
      return room().fetch(request);
    }
    return new Response("Not Found\n", { status: 404 });
  },
};

// 디자인: L4T 문법 (ui/styles/tokens.css 의 회색·clay·그림자·반경, 클레이 사각형 워드마크)
const page = (label) => `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>QR · ${label}</title>
<style>
  :root {
    --gray-900: oklch(0.210 0.006 286); --gray-500: oklch(0.531 0.012 286); --gray-450: oklch(0.600 0.013 286);
    --gray-300: oklch(0.822 0.006 286); --gray-100: oklch(0.967 0.001 286); --gray-50: oklch(0.979 0.001 286);
    --white: oklch(1 0 0); --clay: #ec5a2c;
    --accent-tint: oklch(from var(--clay) 0.93 calc(c * 0.16) h);
    --accent-deep: oklch(from var(--clay) min(l, 0.47) calc(c * 0.82) h);
    --radius-md: 12px; --radius-xl: 20px; --radius-full: 9999px;
    --shadow-pop: 0 0 0 1px oklch(from var(--clay) 0.42 c h / 0.18), 0 2px 6px oklch(from var(--gray-900) l c h / 0.04), 0 16px 36px oklch(from var(--gray-900) l c h / 0.12);
    --ease-out: cubic-bezier(.16, 1, .3, 1);
    --sans: "IBM Plex Sans KR", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", system-ui, sans-serif;
    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: flex; flex-direction: column; background: var(--white); color: var(--gray-900); font-family: var(--sans); font-size: 15px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
  header { display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px; }
  .wordmark { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; font-size: 17px; letter-spacing: -0.01em; }
  .wordmark::before { content: ""; width: 12px; height: 12px; border-radius: 3px; background: var(--clay); }
  .wordmark span { color: var(--gray-450); font-weight: 500; }
  .viewers { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: var(--radius-full); background: var(--gray-50); color: var(--gray-500); font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; transition: background 360ms var(--ease-out), color 360ms var(--ease-out); }
  .viewers::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--gray-300); }
  .viewers.others { background: var(--accent-tint); color: var(--accent-deep); }
  .viewers.others::before { background: var(--clay); animation: beat 1.6s var(--ease-out) infinite; }
  .viewers.off::before { background: transparent; box-shadow: inset 0 0 0 1px var(--gray-300); }
  @keyframes beat { 0% { box-shadow: 0 0 0 0 oklch(from var(--clay) l c h / 0.5); } 100% { box-shadow: 0 0 0 6px oklch(from var(--clay) l c h / 0); } }
  main { flex: 1; display: grid; place-items: center; padding: 8px 16px 48px; }
  .card { width: min(100%, 440px); padding: 20px; border-radius: var(--radius-xl); background: var(--white); box-shadow: var(--shadow-pop); text-align: center; }
  .frame { aspect-ratio: 1; border-radius: var(--radius-md); background: var(--gray-50); display: grid; place-items: center; overflow: hidden; }
  .frame > * { grid-area: 1 / 1; }
  .frame img { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; background: var(--white); opacity: 0; transition: opacity 360ms var(--ease-out); }
  .live .frame img { opacity: 1; }
  .empty { color: var(--gray-450); font-size: 13px; }
  .live .empty { visibility: hidden; }
  .payload { margin-top: 14px; font-family: var(--mono); font-size: 12px; line-height: 1.6; color: var(--gray-500); word-break: break-all; user-select: all; }
  .payload:empty { display: none; }
  .meter { margin-top: 16px; height: 4px; border-radius: var(--radius-full); background: var(--gray-100); overflow: hidden; }
  .meter i { display: block; height: 100%; width: 0; background: var(--clay); border-radius: inherit; transition: width 1s linear; }
  .meta { margin-top: 10px; display: flex; justify-content: space-between; font-size: 13px; color: var(--gray-500); }
  .meta b { font-weight: 600; color: var(--accent-deep); font-variant-numeric: tabular-nums; }
  .card:not(.live) .meta b { color: var(--gray-450); }
</style>
</head>
<body>
<header>
  <div class="wordmark">QR <span>${label}</span></div>
  <div class="viewers off" id="viewers">연결 중</div>
</header>
<main>
  <div class="card" id="card">
    <div class="frame">
      <img id="qr" alt="QR 코드">
      <div class="empty">올라온 QR 없음</div>
    </div>
    <div class="payload" id="payload"></div>
    <div class="meter"><i id="bar"></i></div>
    <div class="meta"><span id="state">대기 중</span><b id="remain">–</b></div>
  </div>
</main>
<script>
  const TTL = ${TTL};
  const $ = (id) => document.getElementById(id);
  let item = null, expiresAt = 0, viewers = 0, online = false, retry = 0;

  function show(next) {
    item = next;
    if (item) {
      expiresAt = Date.now() + item.left * 1000;
      $("qr").src = "/qr.png?t=" + item.at;
      $("payload").textContent = item.payload ?? "";
    } else {
      $("qr").removeAttribute("src");
      $("payload").textContent = "";
    }
    paint();
  }

  function paint() {
    const left = item ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) : 0;
    const live = left > 0;
    $("card").classList.toggle("live", live);
    $("bar").style.width = live ? (left / TTL * 100) + "%" : "0";
    $("remain").textContent = live ? left + "초" : "–";
    $("state").textContent = !online ? "연결 끊김 · 재연결 중" : live ? "3분 뒤 자동 삭제" : "대기 중";

    const v = $("viewers");
    v.textContent = online ? viewers + "명 보는 중" : "연결 중";
    v.title = "나를 포함한 현재 접속자 수";
    v.classList.toggle("off", !online);
    v.classList.toggle("others", online && viewers > 1);
  }

  function connect() {
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
    ws.onopen = () => { online = true; retry = 0; paint(); };
    ws.onmessage = (e) => {
      if (e.data === "pong") return;
      const m = JSON.parse(e.data);
      if (m.type === "qr") show(m.item);
      if (m.type === "viewers") { viewers = m.n; paint(); }
    };
    ws.onclose = () => {
      online = false; paint();
      setTimeout(connect, Math.min(10000, 500 * 2 ** retry++));
    };
    // 프록시가 놀고 있는 연결을 끊지 않도록 가끔 신호를 보낸다
    const keep = setInterval(() => ws.readyState === 1 ? ws.send("ping") : clearInterval(keep), 30000);
  }

  setInterval(paint, 1000);
  connect();
</script>
</body>
</html>`;
