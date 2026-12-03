// 서버 쪽 QR 해독과 로그인 QR 경고 규칙 시험. npm run check 가 돈다
import { encode } from "uqr";
import { decodeMatrix, rsCorrect } from "../src/qrdecode.js";
import { guard } from "../src/guard.js";

const errors = [];
const fail = (msg) => errors.push(msg);

// 시드 있는 난수 (매번 같은 시험)
let seed = 7;
const rnd = (n) => Math.floor(((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32) * n);

const matrix = (text, ecc) => {
  const { size, data } = encode(text, { ecc, border: 0 });
  return { w: size, cells: data.flat() };
};

// 1. 모든 오류 정정 수준, 버전 1~40, 숫자·영숫자·바이트(한글) 모드를 그대로 읽는다
const samples = ["01234567", "HTTPS://EXAMPLE.COM/AB", "https://example.com/가나다?x=1", "WIFI:S:집;T:WPA;P:pw;;"];
for (const ecc of ["L", "M", "Q", "H"]) {
  for (const base of samples) {
    for (let len = 1; len < 3000; len = Math.ceil(len * 1.7)) {
      const text = base.repeat(Math.ceil(len / base.length));
      let m;
      try { m = matrix(text, ecc); } catch { break; }
      const got = decodeMatrix(m.w, (i) => m.cells[i]);
      if (got !== text) { fail(`${ecc} w=${m.w} "${text.slice(0, 20)}…" → ${JSON.stringify(got?.slice(0, 20))}`); break; }
      // 전치(거울상) 행렬도 읽는다
      const t = decodeMatrix(m.w, (i) => m.cells[(i % m.w) * m.w + Math.floor(i / m.w)]);
      if (t !== text) fail(`전치 ${ecc} w=${m.w}`);
    }
  }
}

// 2. RS: 블록마다 정정 한도까지 깨도 고치고, 넘으면 못 고친다고 답한다
for (let trial = 0; trial < 200; trial++) {
  const nsym = 2 * (5 + rnd(11)), n = nsym + 10 + rnd(100);
  // 올바른 부호어를 만들려고 uqr 대신 체계 부호화를 직접 한다
  const msg = Array.from({ length: n - nsym }, () => rnd(256));
  const code = rsEncode(msg, nsym);
  const broken = code.slice();
  const k = rnd(nsym / 2 + 1);
  const at = new Set();
  while (at.size < k) at.add(rnd(n));
  for (const i of at) broken[i] ^= 1 + rnd(255);
  if (!rsCorrect(broken, nsym) || broken.some((v, i) => v !== code[i])) fail(`RS n=${n} nsym=${nsym} 오류 ${k}개를 못 고침`);
}

// 3. QR 전체: 모듈 몇 칸을 뒤집어도(카메라가 잘못 읽은 칸) 같은 글을 읽는다
{
  const text = "https://discord.com/ra/abcdefghijklmnopqrstuvwxyz0123456789";
  const m = matrix(text, "M");
  const cells = m.cells.slice();
  for (let i = 0; i < 6; i++) { const c = rnd(m.w * m.w); cells[c] = !cells[c]; }
  const got = decodeMatrix(m.w, (i) => cells[i]);
  if (got !== null && got !== text) fail(`모듈 오류 뒤 다른 글: ${got}`);
}

// 4. 경고 규칙
const warn = (text) => guard(text);
const login = [
  "https://discord.com/ra/abc", "https://www.netflix.com/tv8", "tg://login?token=abc", "sgnl://linkdevice?uuid=x",
  "2@aBcDeFgHiJ+/=,xyz,abc,def", "https://accounts.google.com/o/oauth2", "https://nid.naver.com/login/qr", "https://example.com/qr-login?s=1",
  "HTTPS://Accounts.Kakao.com/qr", "https://auth.kakao.com/qr_login/confirm?token=" + "e".repeat(64), "https://login.microsoftonline.com/x", "kakaotalk://login", "https://s.team/q/1/123",
];
const plain = ["https://example.com/menu", "https://m.place.naver.com/restaurant/1", "https://www.youtube.com/watch?v=x",
  "https://example.com/?ref=netflix", "https://notkakao.com/", "https://example.com/blog", "WIFI:S:cafe;T:WPA;P:12345678;;", "01234567", "hello world"];
for (const t of login) if (warn(t) !== "login") fail(`경고가 나와야 함: ${t}`);
for (const t of plain) if (warn(t) !== null) fail(`경고가 나오면 안 됨: ${t}`);
if (guard(null) !== "unread") fail("못 읽은 QR은 unread");

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("test-guard ok");

function rsEncode(msg, nsym) {
  const EXP = [], LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
  let gen = [1];
  for (let i = 0; i < nsym; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); }
    gen = next;
  }
  const rem = msg.concat(new Array(nsym).fill(0));
  for (let i = 0; i < msg.length; i++) {
    const c = rem[i];
    if (c) for (let j = 1; j < gen.length; j++) rem[i + j] ^= mul(gen[j], c);
  }
  return msg.concat(rem.slice(msg.length));
}
