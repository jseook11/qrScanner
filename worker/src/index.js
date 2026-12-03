// QR 중계: 방(Room)마다 Durable Object 하나. 폰으로 찍는 사람(sender)이 QR을 계속 올리고,
// 받는 사람(viewer, 최대 10명)은 QR 이미지만 본다. 비밀번호 없음: 방 주소(서명된 랜덤 ID)가 곧 입장권이고,
// 처음 QR을 올린 기기(브라우저가 몰래 만든 토큰)가 보내는 사람이 된다.
import { DurableObject } from "cloudflare:workers";
import { decodeMatrix } from "./qrdecode.js";
import { guard } from "./guard.js";

const QR_TTL = 180_000; // QR 한 장 수명 (ms)
const IDLE = 30 * 60_000; // 아무 일 없으면 방 폭파
const MAX_AGE = 24 * 3600_000; // 방 주소 최대 수명 (이후엔 서명이 맞아도 404)
const SENDER_LOST = 45_000; // 보내는 사람 무응답이 이만큼 이어지면 방 폭파
const TICK = 15_000; // 보내는 사람 생존 확인 간격
const MAX_VIEWERS = 10;
const NO_STORE = { "cache-control": "no-store" };

// ── 방 ID: [생성 시각 4B][랜덤 10B][HMAC 8B] → base64url 30자 ──────────────────────────
// 서명이 안 맞거나 오래된 ID는 Durable Object를 깨우기 전에 엣지에서 404로 끝난다.

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

let keyCache;
async function hmacKey(secret) {
  if (!secret) throw new Error("ROOM_SECRET이 없습니다 (wrangler secret put ROOM_SECRET)");
  keyCache ??= crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return keyCache;
}

async function mac(secret, body) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), body);
  return new Uint8Array(sig, 0, 8);
}

async function newRoomId(secret) {
  const body = new Uint8Array(14);
  new DataView(body.buffer).setUint32(0, Math.floor(Date.now() / 1000));
  crypto.getRandomValues(body.subarray(4));
  const id = new Uint8Array(22);
  id.set(body);
  id.set(await mac(secret, body), 14);
  return b64url(id);
}

/** 서명과 나이가 맞으면 생성 시각(ms), 아니면 null */
async function checkRoomId(secret, id) {
  if (!/^[A-Za-z0-9_-]{30}$/.test(id)) return null;
  const bytes = unb64url(id);
  const body = bytes.subarray(0, 14);
  const expect = await mac(secret, body);
  let diff = 0;
  for (let i = 0; i < 8; i++) diff |= expect[i] ^ bytes[14 + i];
  if (diff) return null;
  const created = new DataView(body.buffer, body.byteOffset).getUint32(0) * 1000;
  const age = Date.now() - created;
  return age >= -60_000 && age < MAX_AGE ? created : null;
}

async function sha256(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

// ── 방 ────────────────────────────────────────────────────────────────────────────

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 페이지의 ping에 DO를 깨우지 않고 답한다 (하이버네이션 유지). 마지막 ping 시각은 따로 읽을 수 있다.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get("s")) ?? null;
    });
  }

  save() {
    return this.ctx.storage.put("s", this.s);
  }

  sockets() {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  // sender: 올리는 기기 / pending: 보내기 화면을 열었지만 아직 안 올림 / viewer: 보는 사람
  role(ws) {
    return ws.deserializeAttachment()?.role ?? "viewer";
  }

  peers() {
    let sender = false, pending = 0, viewers = 0;
    for (const ws of this.sockets()) {
      const r = this.role(ws);
      if (r === "sender") sender = true;
      else if (r === "pending") pending++;
      else viewers++;
    }
    return { t: "peers", sender, pending, viewers, taken: !!this.s?.senderHash };
  }

  item() {
    const it = this.s?.item;
    if (!it) return null;
    const left = it.at + QR_TTL - Date.now();
    return left > 0 ? { at: it.at, w: it.w, bits: it.bits, left, warn: it.warn ?? null } : null;
  }

  send(ws, msg) {
    try { ws.send(JSON.stringify(msg)); } catch {}
  }

  broadcast(msg) {
    const text = JSON.stringify(msg);
    for (const ws of this.sockets()) try { ws.send(text); } catch {}
  }

  // 접속자가 바뀌면: 방 안에 알리고, 전체 동접 집계(Stats)에 이 방 인원을 보고한다
  changed() {
    this.broadcast(this.peers());
    this.report();
  }

  report(force = false) {
    const n = this.s?.gone ? 0 : this.sockets().length;
    if (!force && n === this.reported) return;
    this.reported = n;
    const stats = this.env.STATS?.get(this.env.STATS.idFromName("global"));
    stats?.set(this.ctx.id.toString(), n).catch(() => { this.reported = undefined; });
  }

  async schedule() {
    const s = this.s;
    let next = Math.min(s.lastActive + IDLE, s.created + MAX_AGE);
    if (s.item) next = Math.min(next, s.item.at + QR_TTL);
    if (s.senderHash) next = Math.min(next, Date.now() + TICK);
    await this.ctx.storage.setAlarm(next);
  }

  async fetch(request) {
    const created = Number(request.headers.get("x-room-created"));
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);

    if (this.s?.gone) {
      this.send(server, { t: "gone", reason: this.s.gone });
      server.close(4004, "gone");
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!this.s) {
      this.s = { created, lastActive: Date.now(), senderHash: null, senderSeen: 0, item: null };
      await this.save();
      await this.schedule();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > 8000 || !this.s || this.s.gone) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    if (m.t === "hello") {
      const token = typeof m.token === "string" && m.token.length >= 16 && m.token.length <= 64 ? m.token : null;
      const hash = token ? await sha256(token) : null;
      if (!this.s || this.s.gone) return;
      const send = !!m.send;
      const mine = !!hash && hash === this.s.senderHash;
      // 보내던 기기가 보기 화면으로 오면 보내는 자리를 내놓는다 (방은 그대로, 다른 기기가 이어서 보낼 수 있다)
      if (mine && !send) {
        this.s.senderHash = null;
        for (const o of this.sockets()) {
          const att = o.deserializeAttachment();
          if (att?.role === "sender") o.serializeAttachment({ ...att, role: "pending" });
        }
      }
      const role = mine && send ? "sender" : send ? "pending" : "viewer";
      const others = this.sockets().filter((o) => o !== ws);
      const full = role === "viewer" ? others.filter((o) => this.role(o) === "viewer").length >= MAX_VIEWERS
        : role === "pending" ? others.filter((o) => this.role(o) === "pending").length >= 3 : false;
      if (full) {
        this.send(ws, { t: "full" });
        ws.close(4003, "full");
        return;
      }
      ws.serializeAttachment({ role, hash });
      if (role === "sender") this.s.senderSeen = Date.now();
      this.s.lastActive = Date.now();
      await this.save();
      await this.schedule();
      this.send(ws, { t: "state", you: role, taken: !!this.s.senderHash, item: this.item(), created: this.s.created });
      this.changed();
      return;
    }

    // 보내는 쪽이 직접 끝낸다. 주인이 있으면 주인만, 아직 없으면 보내기 화면을 연 기기만
    if (m.t === "end") {
      const att = ws.deserializeAttachment() ?? {};
      const owner = this.s.senderHash ? att.hash === this.s.senderHash : att.role === "pending";
      if (att.role === "viewer" || !att.hash || !owner) return;
      return this.explode("ended");
    }

    if (m.t === "qr") {
      const att = ws.deserializeAttachment() ?? {};
      if (att.role === "viewer" || !att.hash) return; // 보기 화면에서는 못 올린다
      if (att.role === "pending") {
        // 아직 주인이 없으면 이 기기가 차지한다. await 없이 바로 정해서 두 기기가 동시에 차지하지 못한다
        if (this.s.senderHash && this.s.senderHash !== att.hash) return this.send(ws, { t: "error", code: "taken" });
        this.s.senderHash = att.hash;
        att.role = "sender";
        ws.serializeAttachment(att);
        this.send(ws, { t: "state", you: "sender", taken: true, item: this.item(), created: this.s.created });
        this.changed();
      }
      const now = Date.now();
      if (now - (att.lastQr ?? 0) < 200) return; // 초당 5장 넘게는 버린다
      att.lastQr = now;
      ws.serializeAttachment(att);

      const w = m.w, bits = m.bits;
      if (!Number.isInteger(w) || w < 21 || w > 177 || (w - 17) % 4 !== 0) return;
      if (typeof bits !== "string" || bits.length !== Math.ceil(Math.ceil((w * w) / 8) / 3) * 4) return;

      const warn = this.s.item?.bits === bits ? this.s.item.warn ?? null : this.check(w, bits);
      if (warn === false) return;

      this.s.item = { at: now, w, bits, warn };
      this.s.lastActive = now;
      this.s.senderSeen = now;
      await this.save();
      await this.schedule();
      this.broadcast({ t: "qr", item: this.item() });
    }
  }

  // 로그인 QR처럼 보이면 받는 화면이 경고부터 띄운다 (guard.js). 내용은 판정에만 쓰고 저장·전달하지 않는다.
  // "login" | "unread" | null, bits가 base64가 아니면 false (버린다)
  check(w, bits) {
    let raw;
    try { raw = atob(bits); } catch { return false; }
    const warn = guard(decodeMatrix(w, (i) => (raw.charCodeAt(i >> 3) & (0x80 >> (i & 7))) !== 0));
    if (warn) console.log(JSON.stringify({ guard: warn }));
    return warn;
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {}
    if (this.role(ws) === "sender" && this.s) {
      this.s.senderSeen = Date.now();
      await this.save();
    }
    this.changed();
  }

  async webSocketError(ws) {
    this.changed();
  }

  async alarm() {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    if (s.gone) {
      // 주소가 어차피 만료됐으니 흔적까지 지운다
      if (now >= s.created + MAX_AGE) await this.ctx.storage.deleteAll();
      else await this.ctx.storage.setAlarm(s.created + MAX_AGE + 60_000);
      return;
    }

    if (s.item && s.item.at + QR_TTL <= now) {
      s.item = null;
      this.broadcast({ t: "qr", item: null });
    }

    if (s.senderHash) {
      // 보내는 사람의 마지막 신호: 올린 시각, 접속/종료 시각, 하이버네이션 중 자동 응답한 ping 시각 중 가장 늦은 것
      let seen = s.senderSeen;
      for (const ws of this.sockets()) {
        if (this.role(ws) !== "sender") continue;
        const ping = this.ctx.getWebSocketAutoResponseTimestamp(ws);
        if (ping) seen = Math.max(seen, ping.getTime());
      }
      s.senderSeen = seen;
      if (now - seen > SENDER_LOST) return this.explode("sender-lost");
    }
    if (now - s.lastActive > IDLE) return this.explode("idle");
    if (now - s.created >= MAX_AGE) return this.explode("expired");

    this.report(true); // 집계 쪽 기록이 낡아 지워지지 않게 가끔 다시 알린다
    await this.save();
    await this.schedule();
  }

  async explode(reason) {
    this.broadcast({ t: "gone", reason });
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4004, "gone"); } catch {}
    const created = this.s.created;
    await this.ctx.storage.deleteAll();
    this.s = { gone: reason, created };
    this.report(true);
    await this.save();
    await this.ctx.storage.setAlarm(created + MAX_AGE + 60_000);
  }
}

// ── 전체 동접: 방마다 지금 연결된 사람 수를 받아 더한다 (대략치) ─────────────────────
// 방이 닫히면 0을 보내지만, 배포 등으로 보고 없이 사라진 방은 STALE 뒤에 빠진다 (방은 알람 때마다 다시 보고한다)
const STALE = IDLE + 2 * 60_000;

export class Stats extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.rooms = new Map(Object.entries((await ctx.storage.get("rooms")) ?? {}));
    });
  }

  prune(now) {
    for (const [id, [, at]] of this.rooms) if (now - at > STALE) this.rooms.delete(id);
  }

  async set(room, n) {
    const now = Date.now();
    if (n > 0) this.rooms.set(room, [n, now]);
    else this.rooms.delete(room);
    this.prune(now);
    await this.ctx.storage.put("rooms", Object.fromEntries(this.rooms));
  }

  total() {
    this.prune(Date.now());
    let people = 0;
    for (const [n] of this.rooms.values()) people += n;
    return { people, rooms: this.rooms.size };
  }
}

// ── 엣지 ──────────────────────────────────────────────────────────────────────────

const notFound = () => new Response("Not Found\n", { status: 404, headers: NO_STORE });

async function limited(limiter, key) {
  if (!limiter) return false; // 바인딩이 없으면(로컬 등) 통과
  const { success } = await limiter.limit({ key });
  return !success;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const ip = request.headers.get("cf-connecting-ip") ?? "local";

    if (pathname === "/api/rooms") {
      if (request.method !== "POST") return new Response("Method Not Allowed\n", { status: 405 });
      if (await limited(env.CREATE_LIMIT, ip)) return new Response("Too Many Requests\n", { status: 429 });
      return Response.json({ id: await newRoomId(env.ROOM_SECRET) }, { headers: NO_STORE });
    }

    if (pathname === "/api/stats") {
      const stats = env.STATS.get(env.STATS.idFromName("global"));
      return Response.json(await stats.total(), { headers: { "cache-control": "public, max-age=10" } });
    }

    const ws = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)\/ws$/);
    if (ws) {
      if (request.headers.get("upgrade") !== "websocket") return new Response("WebSocket only\n", { status: 426 });
      if (await limited(env.JOIN_LIMIT, ip)) return new Response("Too Many Requests\n", { status: 429 });
      const created = await checkRoomId(env.ROOM_SECRET, ws[1]);
      if (!created) return notFound();
      const stub = env.ROOM.get(env.ROOM.idFromName(ws[1]), { locationHint: "apac" });
      const fwd = new Request(request);
      fwd.headers.set("x-room-created", String(created));
      return stub.fetch(fwd);
    }

    if (pathname.startsWith("/api/")) return notFound();

    // /send: 아직 방 없이 카메라부터. /r/<id>: 방 페이지 (서명이 맞을 때만)
    if (pathname === "/send" || pathname.startsWith("/r/")) {
      if (pathname !== "/send" && !(await checkRoomId(env.ROOM_SECRET, pathname.slice(3)))) {
        const gone = await env.ASSETS.fetch(new URL("/gone", url));
        return new Response(gone.body, { status: 404, headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE } });
      }
      // 방마다 같은 정적 페이지: ETag를 넘겨 바뀌지 않았으면 304로 끝낸다
      return env.ASSETS.fetch(new URL("/room", url), { headers: request.headers });
    }

    return env.ASSETS.fetch(request);
  },
};
