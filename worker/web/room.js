// 방 페이지 하나가 두 역할을 다 한다.
//   보기(/r/<id>)        : 받은 QR만 크게. 아직 없으면 "이걸 찍으면 보내는 사람이 된다"는 연결 QR.
//   보내기(/r/<id>#send, /send): 카메라로 계속 읽어서, 바뀔 때마다(같아도 1분마다) 올린다.
// 스캐너가 우리 방 QR을 읽으면 그 QR을 보내지 않고 그 방으로 들어간다.
import { svg, encodeText } from "./qr.js";

const $ = (id) => document.getElementById(id);
const ORIGIN = location.origin;
const ROOM_RE = new RegExp("^" + ORIGIN.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + "/r/([A-Za-z0-9_-]{30})(?:[?#].*)?$");
const QR_TTL = 180_000;
const RESEND = 60_000; // 같은 QR이어도 이 간격으로 다시 올려 3분 TTL을 이어 간다

const st = {
  room: location.pathname.startsWith("/r/") ? location.pathname.slice(3) : null,
  mode: location.pathname === "/send" || location.hash === "#send" ? "send" : "view",
  online: false, ready: false, taken: false, peers: { sender: false, pending: 0, viewers: 0 },
  item: null, expiresAt: 0, gone: null, endedByMe: false, full: false, blocked: false, camera: "off", cameraError: "", blur: true, flash: 0,
  warnSeen: false, // 이 탭에서 경고를 보고 "보기"를 눌렀다
};

// ── 보내는 사람 토큰: 사용자에게 보이지 않는 이 브라우저만의 표시 ─────────────────────
// localStorage를 못 쓰는 브라우저(일부 사생활 보호 모드)에서는 이 탭에서만 기억한다
const memory = new Map();
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return memory.get(k) ?? null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { memory.set(k, v); } },
  del: (k) => { try { localStorage.removeItem(k); } catch { memory.delete(k); } },
};

function token(create) {
  const key = "qr.sender." + st.room;
  let t = store.get(key);
  if (!t && create) {
    t = crypto.randomUUID().replace(/-/g, "");
    store.set(key, t);
  }
  return t;
}

// ── 연결 ─────────────────────────────────────────────────────────────────────────
let ws = null, backoff = 0, pingTimer = 0, queued = null; // queued: 입장 확인 전에 읽은 QR

function connect() {
  if (!st.room || st.gone || st.full) return;
  const sock = (ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + `/api/rooms/${st.room}/ws`));
  sock.onopen = () => {
    backoff = 0;
    st.online = true;
    const send = st.mode === "send";
    // 보기 화면도 토큰이 있으면 보낸다: 보내던 기기가 보기로 바꾸면 서버가 보내는 자리를 풀어 준다
    sock.send(JSON.stringify({ t: "hello", send, token: token(send) }));
    clearInterval(pingTimer);
    pingTimer = setInterval(() => sock.readyState === 1 && sock.send("ping"), 10_000);
    paint();
  };
  sock.onmessage = (e) => {
    if (e.data === "pong") return;
    const m = JSON.parse(e.data);
    if (m.t === "state") {
      st.ready = true;
      st.taken = m.taken;
      st.blocked = st.mode === "send" && m.taken && m.you !== "sender";
      show(m.item);
      if (st.blocked) stopCamera();
      if (queued && !st.blocked) { const q = queued; queued = null; upload(q); }
    } else if (m.t === "peers") {
      st.peers = m;
      st.taken = m.taken;
      // 보내던 기기가 자리를 내놓으면 막혀 있던 보내기 화면이 다시 열린다
      if (st.blocked && !m.taken) { st.blocked = false; if (st.camera !== "paused") startCamera(); }
    } else if (m.t === "qr") {
      show(m.item, true);
    } else if (m.t === "gone") {
      st.gone = m.reason;
      show(null);
      stopCamera();
    } else if (m.t === "full") {
      st.full = true;
    } else if (m.t === "error" && m.code === "taken") {
      st.blocked = true;
      stopCamera();
    }
    paint();
  };
  sock.onclose = () => {
    clearInterval(pingTimer);
    if (ws !== sock) return;
    st.online = false;
    st.ready = false;
    paint();
    if (!st.gone && !st.full) setTimeout(connect, Math.min(8000, 400 * 2 ** backoff++));
  };
}

function show(item, fresh) {
  st.item = item;
  st.expiresAt = item ? Date.now() + item.left : 0;
  if (item && fresh) st.flash = Date.now();
}

// 보내기 화면을 열면 방을 만든다. 동시에 불려도 한 번만
let creating = null;
function ensureRoom() {
  if (st.room) return Promise.resolve(true);
  creating ??= (async () => {
    const res = await fetch("/api/rooms", { method: "POST" });
    if (!res.ok) return false;
    st.room = (await res.json()).id;
    history.replaceState(null, "", `/r/${st.room}#send`);
    connect();
    return true;
  })().catch(() => false).finally(() => (creating = null));
  return creating;
}

// ── 보내기 ────────────────────────────────────────────────────────────────────────
let lastBits = "", lastSent = 0;

async function upload(q) {
  if (st.gone || st.blocked) return;
  if (q.bits === lastBits && Date.now() - lastSent < RESEND) return;
  if (!st.room) {
    queued = q;
    if (!(await ensureRoom())) { queued = null; setNote("연결하지 못했어요. 잠시 뒤 다시 시도해 주세요."); }
    return;
  }
  if (!ws || ws.readyState !== 1 || !st.ready) { queued = q; return; }
  if (q.bits !== lastBits) hit();
  ws.send(JSON.stringify({ t: "qr", w: q.w, bits: q.bits }));
  lastBits = q.bits;
  lastSent = Date.now();
}

function onDecoded(out) {
  if (!out?.text && !out?.bits) return;
  const room = out.text?.match(ROOM_RE);
  if (room) {
    // 우리 방 QR: 보내지 않고 그 방으로 들어간다
    if (room[1] !== st.room) location.replace(`/r/${room[1]}#send`);
    return;
  }
  upload(out);
}

// 새 QR을 읽은 순간: 조준 틀 번쩍 + (되는 폰이면) 짧은 진동
let hitTimer = 0;
function hit() {
  const f = $("frame");
  delete f.dataset.hit;
  void f.offsetWidth; // 연달아 읽어도 움직임을 처음부터 다시
  f.dataset.hit = "";
  clearTimeout(hitTimer);
  hitTimer = setTimeout(() => delete f.dataset.hit, 600);
  navigator.vibrate?.(30);
}

// ── 카메라 ────────────────────────────────────────────────────────────────────────
// 스캔은 워커 하나에 한 장씩만 보낸다(busy). 그래서 돌아온 결과가 어느 요청의 것인지 따로 맞출 필요가 없다
let stream = null, scanner = null, busy = false, scanningCamera = false, loopTimer = 0;
const canvas = document.createElement("canvas");
const ctx2d = canvas.getContext("2d", { willReadFrequently: true });

function getScanner() {
  if (scanner) return scanner;
  scanner = new Worker(__SCAN_URL__, { type: "module" });
  scanner.onmessage = ({ data }) => {
    busy = false;
    if (data.out?.error) console.warn(data.out.error);
    if (data.seen && scanningCamera && stream) sharpen();
    onDecoded(data.out);
  };
  return scanner;
}

// 카메라 프레임(video)이나 고른 사진(ImageBitmap)을 줄여 워커로 넘긴다. 사진은 더 크게 본다
function decode(source) {
  const camera = source instanceof HTMLVideoElement;
  const sw = camera ? source.videoWidth : source.width, sh = camera ? source.videoHeight : source.height;
  const k = Math.min(1, (camera ? 1280 : 2400) / Math.max(sw, sh));
  canvas.width = Math.round(sw * k);
  canvas.height = Math.round(sh * k);
  ctx2d.drawImage(source, 0, 0, canvas.width, canvas.height);
  const img = ctx2d.getImageData(0, 0, canvas.width, canvas.height);
  busy = true;
  scanningCamera = camera;
  getScanner().postMessage({ width: img.width, height: img.height, buffer: img.data.buffer }, [img.data.buffer]);
}

// 얼굴·주변이 보이지 않게 카메라 화면은 늘 흐리다. QR이 보이는 동안만 걷고, 한동안 안 보이면 다시 덮는다
let sharpTimer = 0;
const SHARP_HOLD = 1200;

function sharpen() {
  $("frame").dataset.sharp = "";
  clearTimeout(sharpTimer);
  sharpTimer = setTimeout(blurCamera, SHARP_HOLD);
}

function blurCamera() {
  clearTimeout(sharpTimer);
  delete $("frame").dataset.sharp;
}

// 폰·태블릿은 후면 카메라부터, 노트북은 있는 웹캠을 쓴다. 카메라가 여럿이면 바꾸기 버튼으로 돈다
let cameras = [], cameraId = store.get("qr.camera");

async function startCamera() {
  if (stream || st.gone || st.blocked) return;
  st.camera = "starting";
  paint();
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new TypeError("no mediaDevices");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: cameraId ? { deviceId: { exact: cameraId }, ...size } : { facingMode: { ideal: "environment" }, ...size },
    });
  } catch (e) {
    if (cameraId) { cameraId = null; store.del("qr.camera"); st.camera = "off"; return startCamera(); }
    st.camera = "denied";
    st.cameraError = e?.name ?? "";
    paint();
    return;
  }
  // 켜는 사이에 끄기를 눌렀으면 여기서 멈춘다
  if (st.camera === "paused") { stream.getTracks().forEach((t) => t.stop()); stream = null; return; }
  // 권한을 받은 뒤라야 카메라 목록에 이름·ID가 채워진다
  cameras = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput" && d.deviceId);
  const track = stream.getVideoTracks()[0];
  const set = track.getSettings?.() ?? {};
  cameraId = set.deviceId ?? cameraId;
  // 나를 보는 카메라(노트북 웹캠, 태블릿 전면)는 거울처럼 보여 줘야 QR을 맞추기 쉽다. 인식은 원본 프레임으로 한다
  const label = track.label.toLowerCase();
  const facingUser = set.facingMode === "user" || (!set.facingMode && !/back|rear|environment|후면/.test(label));
  $("video").toggleAttribute("data-mirror", facingUser);
  const v = $("video");
  v.srcObject = stream;
  await v.play().catch(() => {});
  st.camera = "on";
  paint();
  const tick = () => {
    if (!stream) return;
    if (!busy && v.readyState >= 2 && v.videoWidth) decode(v);
    loopTimer = setTimeout(tick, 120);
  };
  tick();
}

function stopCamera() {
  clearTimeout(loopTimer);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $("video").srcObject = null;
  blurCamera();
  if (st.camera === "on" || st.camera === "starting") st.camera = "off";
}

// 사용자가 직접 끄고 켠다. 꺼도 방과 이미 보낸 QR은 그대로다
function pauseCamera() {
  stopCamera();
  st.camera = "paused";
  paint();
}

async function switchCamera() {
  if (cameras.length < 2) return;
  const i = cameras.findIndex((c) => c.deviceId === cameraId);
  cameraId = cameras[(i + 1) % cameras.length].deviceId;
  store.set("qr.camera", cameraId);
  stopCamera();
  startCamera();
}

async function decodeFile(file) {
  if (!file) return;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return setNote("사진을 열지 못했어요.");
  const wait = () => (busy ? setTimeout(wait, 50) : decode(bmp));
  wait();
}

// ── 화면이 꺼지면 보내는 사람이 끊긴 것으로 보고 방이 닫히니, 켜 둔다 ─────────────────
let lock = null;
async function keepAwake() {
  if (document.visibilityState !== "visible" || lock || !("wakeLock" in navigator)) return;
  try {
    lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => (lock = null));
  } catch {}
}
document.addEventListener("visibilitychange", keepAwake);

// ── 그리기 ────────────────────────────────────────────────────────────────────────
let note = "";
function setNote(text) { note = text; paint(); }

// 연결 표시: 폰(보내는 사람) ─ 선 ─ 화면(받는 사람). 연결되면 선이 clay로 흐르고, QR이 올 때마다 점이 지나간다
function presence() {
  const { sender, pending, viewers } = st.peers;
  const on = st.online;
  const phone = on && sender ? "lit" : on && pending ? "half" : "idle";
  const screen = on && viewers ? "lit" : "idle";
  const fresh = Date.now() - st.flash < 900;
  return `<svg viewBox="0 0 112 28" width="112" height="28" aria-hidden="true" data-state="${on ? "on" : "off"}">
    <rect class="dev" data-state="${phone}" x="3" y="4" width="13" height="20" rx="3.5"/>
    <line class="dev-dot" data-state="${phone}" x1="8" y1="20" x2="11" y2="20"/>
    <line class="wire" data-state="${on && sender && viewers ? "flow" : "idle"}" x1="22" y1="14" x2="80" y2="14"/>
    ${fresh ? `<circle class="packet" cx="22" cy="14" r="3"/>` : ""}
    <rect class="dev" data-state="${screen}" x="86" y="6" width="22" height="15" rx="3"/>
    <line class="dev" data-state="${screen}" x1="92" y1="25" x2="102" y2="25"/>
    ${viewers > 1 ? `<g class="count"><circle cx="106" cy="6" r="6"/><text x="106" y="9.2">${viewers}</text></g>` : ""}
  </svg>`;
}

const CAMERA_ERROR = {
  NotAllowedError: "카메라 권한이 막혀 있어요. 주소창의 카메라 아이콘에서 허용해 주세요.",
  NotFoundError: "카메라를 찾지 못했어요. 사진에서 골라도 돼요.",
  OverconstrainedError: "카메라를 찾지 못했어요. 사진에서 골라도 돼요.",
  NotReadableError: "다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 시도해 주세요.",
  TypeError: "이 주소에서는 카메라를 쓸 수 없어요. 사진에서 골라도 돼요.",
};

const GONE = {
  "sender-lost": "보내던 기기가 끊겨서 끝났어요",
  idle: "30분 동안 쓰지 않아서 끝났어요",
  expired: "오래 지나서 끝났어요",
  ended: "보내는 쪽에서 공유를 끝냈어요",
};

// 서버가 로그인 QR로 보이면 warn을 붙여 보낸다. 받는 사람이 알고 누를 때까지 QR을 그리지 않는다
const WARN = {
  login: ["로그인용 QR일 수 있어요", "이 QR을 찍으면 보낸 사람이 내 계정으로 로그인할 수 있어요. 보낸 사람을 알고, 내가 부탁한 게 맞을 때만 보세요."],
  unread: ["내용을 확인하지 못한 QR이에요", "보낸 사람을 알 때만 보세요. 계정 로그인을 하라는 QR이면 찍지 마세요."],
};

let shownBits = null, shownPresence = null, shownSent = null;
function paint() {
  const send = st.mode === "send";
  const live = !!st.item && st.expiresAt > Date.now();
  document.body.dataset.mode = st.gone || st.full ? "closed" : send ? "send" : "view";
  document.title = st.gone ? "끝난 공유 · 큐아리" : send ? (live ? "보내는 중 · 큐아리" : "QR 보내기 · 큐아리") : live ? "QR 도착 · 큐아리" : "QR 받기 · 큐아리";
  $("card").toggleAttribute("data-live", live);

  // 연결 표시와 그 설명
  const { sender, pending, viewers } = st.peers;
  const near = sender || pending > 0; // 보내기 화면을 연 기기가 있다
  const fresh = Date.now() - st.flash < 900;
  document.body.dataset.camera = st.camera;
  const pkey = [st.online, sender, pending, viewers, fresh && st.flash].join();
  if (pkey !== shownPresence) { $("presence").innerHTML = presence(); shownPresence = pkey; }
  $("who").textContent = st.gone ? "끝남"
    : send && !st.room ? "아직 보는 사람이 없어요"
    : !st.online ? "연결 중…"
    : send ? (viewers ? `${viewers}명이 보고 있어요` : "아직 보는 사람이 없어요")
    : sender ? "보내는 사람 연결됨" : pending ? "보내는 쪽 준비 중" : st.taken ? "보내는 사람 연결 끊김" : "보내는 사람을 기다리는 중";

  // 가운데 칸: 보기 = 받은 QR 또는 연결 QR, 보내기 = 카메라
  const qr = $("qr");
  const warn = !send && live && !st.warnSeen ? WARN[st.item.warn] : null;
  let want = null, invite = false;
  if (!send && !st.gone && !st.full && !warn) {
    if (live) want = st.item;
    else if (st.room && !near) { want = encodeText(`${ORIGIN}/r/${st.room}#send`); invite = true; }
  }
  const key = want ? want.bits + invite : null;
  if (key !== shownBits) {
    qr.innerHTML = want ? svg(want, invite ? "보낼 기기에서 찍을 QR" : "받은 QR 코드") : "";
    qr.dataset.kind = invite ? "invite" : "item";
    shownBits = key;
  }

  $("warn").hidden = !warn;
  if (warn) { $("warn-title").textContent = warn[0]; $("warn-body").textContent = warn[1]; }

  // 시간 막대
  const left = live ? st.expiresAt - Date.now() : 0;
  $("bar").style.width = live ? (left / QR_TTL) * 100 + "%" : "0";
  $("remain").textContent = live ? `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}` : "–";

  // 안내 문구
  let msg = note;
  if (st.gone) msg = st.gone === "ended" && st.endedByMe ? "공유를 끝냈어요" : GONE[st.gone] ?? "끝났어요";
  else if (st.full) msg = "받는 화면이 가득 찼어요 (최대 10개)";
  else if (send && st.blocked) msg = "다른 기기가 이미 보내고 있어요";
  else if (send && st.camera === "denied") msg = CAMERA_ERROR[st.cameraError] ?? "카메라를 열지 못했어요. 사진에서 골라도 돼요.";
  else if (send && st.camera === "paused") msg = "카메라를 껐어요";
  else if (send && st.camera !== "on") msg = "카메라를 켜는 중…";
  else if (!send && !live && near) msg = "보내는 쪽에서 QR을 찾는 중이에요";
  else if (!send && !live && st.room) msg = "보낼 기기에서 이 QR을 찍어 주세요";
  $("note").textContent = msg;

  $("state").textContent = st.gone || st.full ? "" : send
    ? st.camera === "paused" ? (live ? "마지막 QR이 받는 화면에 떠 있어요" : "카메라 꺼짐")
      : live ? "보내는 중 · 바뀌면 바로 따라가요" : "QR을 화면 안에 비춰 주세요"
    : live ? "3분 뒤 사라져요" : "기다리는 중";

  const skey = send && live ? st.item.at : null;
  if (skey !== shownSent) { $("sent").innerHTML = skey ? svg(st.item, "보낸 QR") : ""; shownSent = skey; }
  $("sent").toggleAttribute("data-flash", fresh);
  $("pick-wrap").setAttribute("aria-disabled", String(st.blocked));
  // 이미 누가 보내고 있거나(카메라를 켰거나) 하면 받는 화면에서 보내기로 넘어갈 일이 없다
  $("to-send").hidden = st.taken || sender || pending > 0;
  // 카메라 켜기·끄기·다시 시도는 같은 자리 한 버튼
  const cam = $("cam");
  cam.hidden = !send || st.blocked || !!st.gone || st.camera === "starting";
  cam.textContent = st.camera === "on" ? "카메라 끄기" : st.camera === "denied" ? "카메라 다시 시도" : "카메라 켜기";
  cam.dataset.camera = st.camera;
  // 흐림은 늘 켜진 채로 시작한다. 끈 것은 이 페이지에서만 기억한다
  const blur = $("blur");
  blur.hidden = cam.hidden || st.camera !== "on";
  blur.textContent = st.blur ? "흐림 끄기" : "흐림 켜기";
  blur.setAttribute("aria-pressed", String(st.blur));
  $("frame").dataset.blur = st.blur ? "on" : "off";
  $("flip").hidden = !send || st.camera !== "on" || cameras.length < 2;
}

// ── 버튼 ──────────────────────────────────────────────────────────────────────────
async function share(url, button) {
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ url }); return; } catch {}
  }
  await navigator.clipboard?.writeText(url);
  const label = button.textContent;
  button.textContent = "복사됨";
  setTimeout(() => (button.textContent = label), 1400);
}

$("share").onclick = (e) => share(`${ORIGIN}/r/${st.room}`, e.currentTarget);
$("send-share").onclick = async (e) => {
  const btn = e.currentTarget;
  if (!st.room) {
    btn.disabled = true;
    const ok = await ensureRoom();
    btn.disabled = false;
    if (!ok) return setNote("연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    paint();
  }
  share(`${ORIGIN}/r/${st.room}`, btn);
};
$("to-send").onclick = () => { location.hash = "send"; location.reload(); };
$("flip").onclick = switchCamera;
$("blur").onclick = () => { st.blur = !st.blur; paint(); };
$("cam").onclick = () => {
  if (st.camera === "on") return pauseCamera();
  st.camera = "off";
  startCamera();
};
// 공유 끝내기: 잘못 누르지 않게 한 번 더 눌러야 끝난다
let endTimer = 0;
$("end").onclick = (e) => {
  const btn = e.currentTarget;
  if (!btn.hasAttribute("data-armed")) {
    btn.toggleAttribute("data-armed", true);
    btn.textContent = "한 번 더 누르면 끝나요";
    endTimer = setTimeout(() => { btn.removeAttribute("data-armed"); btn.textContent = "공유 끝내기"; }, 3000);
    return;
  }
  clearTimeout(endTimer);
  if (!st.room) { location.href = "/"; return; }
  st.endedByMe = true;
  if (ws?.readyState === 1) ws.send(JSON.stringify({ t: "end" }));
};
$("warn-ok").onclick = () => { st.warnSeen = true; paint(); };
$("pick").onchange = (e) => decodeFile(e.target.files[0]);
// 스크린샷을 붙여넣어도 사진에서 고른 것과 같이 읽는다
document.addEventListener("paste", (e) => {
  if (st.mode !== "send" || st.gone || st.blocked) return;
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (!file) return;
  e.preventDefault();
  decodeFile(file);
});

setInterval(paint, 250);
paint();
connect();
keepAwake();
if (st.mode === "send") {
  // 링크를 미리 만들어 둔다: 공유 시트는 누른 직후에만 열리니, 누른 뒤에 만들면 늦을 수 있다
  ensureRoom();
  startCamera();
}
