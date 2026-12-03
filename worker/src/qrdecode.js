// 모듈 행렬 → 글. 서버가 올라온 QR의 내용을 확인할 때만 쓴다 (받는 화면에는 글을 보내지 않는다).
// 카메라 이미지가 아니라 이미 칸칸이 나뉜 행렬이라 위치 찾기 없이 형식 정보 → 마스크 → 코드워드 → RS 오류 정정 → 글 순서로 읽는다.
// 읽지 못하면 null. 표와 배치는 QR 규격(ISO/IEC 18004)을 따른다.

// [L, M, Q, H][버전]
const ECC_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];
const FORMAT_ECL = [1, 0, 3, 2]; // 형식 정보의 2비트 → [L, M, Q, H] 순번

// ── GF(256), 다항식 0x11d ────────────────────────────────────────────────────────
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);
// 오름차순 계수(p[i]가 x^i)의 다항식 값
const evalAsc = (p, x) => { let y = 0; for (let i = p.length - 1; i >= 0; i--) y = mul(y, x) ^ p[i]; return y; };

// 신드롬 S_j = r(α^j). 블록은 앞이 최고차
function syndromes(msg, nsym) {
  const S = new Array(nsym);
  for (let j = 0; j < nsym; j++) {
    let y = 0;
    for (const c of msg) y = mul(y, EXP[j]) ^ c;
    S[j] = y;
  }
  return S;
}

/** 한 블록을 제자리에서 고친다. 못 고치면 false */
export function rsCorrect(msg, nsym) {
  const n = msg.length;
  const S = syndromes(msg, nsym);
  if (S.every((v) => !v)) return true;

  // Berlekamp–Massey: 오류 위치 다항식 C
  let C = [1], B = [1], L = 0, m = 1, b = 1;
  for (let r = 0; r < nsym; r++) {
    let d = S[r];
    for (let i = 1; i <= L; i++) d ^= mul(C[i] ?? 0, S[r - i]);
    if (!d) { m++; continue; }
    const coef = div(d, b);
    const next = C.slice();
    for (let i = 0; i < B.length; i++) next[i + m] = (next[i + m] ?? 0) ^ mul(coef, B[i]);
    if (2 * L <= r) { B = C; L = r + 1 - L; b = d; m = 1; } else m++;
    C = next;
  }
  if (2 * L > nsym) return false;

  // 오류 값 다항식 Ω = S·C mod x^nsym, C의 형식 미분
  const omega = new Array(nsym).fill(0);
  for (let i = 0; i < nsym; i++) for (let j = 0; j < C.length && i + j < nsym; j++) omega[i + j] ^= mul(S[i], C[j]);
  const dC = C.map((c, i) => (i & 1 ? c : 0)).slice(1);

  let found = 0;
  for (let p = 0; p < n; p++) {
    const xInv = EXP[(255 - p) % 255];
    if (evalAsc(C, xInv)) continue;
    const den = evalAsc(dC, xInv);
    if (!den) return false;
    msg[n - 1 - p] ^= mul(EXP[p], div(evalAsc(omega, xInv), den));
    found++;
  }
  return found === L && syndromes(msg, nsym).every((v) => !v);
}

// ── 배치 ──────────────────────────────────────────────────────────────────────────
function alignment(ver, size) {
  if (ver === 1) return [];
  const num = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (num * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < num; pos -= step) out.splice(1, 0, pos);
  return out;
}

function functionModules(ver, size) {
  const f = new Uint8Array(size * size);
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) f[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const pos = alignment(ver, size), last = pos.length - 1;
  for (let i = 0; i <= last; i++) for (let j = 0; j <= last; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(pos[i] + dx, pos[j] + dy);
  }
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  if (ver >= 7) for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); mark(a, b); mark(b, a); }
  return f;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// 유효한 형식 정보 32가지 (BCH(15,5) ^ 0x5412)
const FORMATS = Array.from({ length: 32 }, (_, data) => {
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
});
const popcount = (v) => { let c = 0; for (; v; v &= v - 1) c++; return c; };

// 형식 정보 두 벌 (위치는 QR 규격의 비트 순서대로)
function readFormat(dark, size) {
  const at = (x, y) => (dark(y * size + x) ? 1 : 0);
  const posA = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const posB = Array.from({ length: 15 }, (_, i) => (i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i]));
  const a = posA.reduce((v, [x, y], i) => v | (at(x, y) << i), 0);
  const b = posB.reduce((v, [x, y], i) => v | (at(x, y) << i), 0);
  let best = -1, dist = 99;
  for (let d = 0; d < 32; d++) {
    const k = Math.min(popcount(FORMATS[d] ^ a), popcount(FORMATS[d] ^ b));
    if (k < dist) { dist = k; best = d; }
  }
  return dist <= 3 ? { ecl: FORMAT_ECL[best >> 3], mask: best & 7 } : null;
}

function codewords(dark, size, ver, mask) {
  const fn = functionModules(ver, size);
  const raw = Math.floor(rawModules(ver) / 8);
  const out = new Uint8Array(raw);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fn[y * size + x] || i >= raw * 8) continue;
        if (dark(y * size + x) !== MASKS[mask](x, y)) out[i >> 3] |= 0x80 >> (i & 7);
        i++;
      }
    }
  }
  return out;
}

function rawModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

// 엇갈려 놓인 코드워드를 블록으로 되돌리고, 블록마다 고친 뒤 데이터만 이어 붙인다
function dataBytes(cw, ver, ecl) {
  const nb = BLOCKS[ecl][ver], ecc = ECC_PER_BLOCK[ecl][ver];
  const raw = cw.length, shortN = nb - (raw % nb), shortLen = Math.floor(raw / nb);
  const data = shortLen - ecc; // 짧은 블록의 데이터 길이. 긴 블록은 하나 더
  const blocks = Array.from({ length: nb }, (_, j) => new Array(j < shortN ? shortLen : shortLen + 1));
  let k = 0;
  for (let i = 0; i < data; i++) for (let j = 0; j < nb; j++) blocks[j][i] = cw[k++];
  for (let j = shortN; j < nb; j++) blocks[j][data] = cw[k++];
  for (let i = 0; i < ecc; i++) for (let j = 0; j < nb; j++) blocks[j][(j < shortN ? data : data + 1) + i] = cw[k++];
  const out = [];
  for (const blk of blocks) {
    if (!rsCorrect(blk, ecc)) return null;
    out.push(...blk.slice(0, blk.length - ecc));
  }
  return out;
}

const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

function parse(bytes, ver) {
  let pos = 0;
  const total = bytes.length * 8;
  const read = (n) => {
    if (pos + n > total) throw new RangeError("short");
    let v = 0;
    for (let i = 0; i < n; i++, pos++) v = (v << 1) | ((bytes[pos >> 3] >> (7 - (pos & 7))) & 1);
    return v;
  };
  const band = ver <= 9 ? 0 : ver <= 26 ? 1 : 2;
  let text = "";
  const raw = [];
  const flush = () => { if (raw.length) { text += new TextDecoder().decode(new Uint8Array(raw)); raw.length = 0; } };
  while (total - pos >= 4) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 1) {
      flush();
      let n = read([10, 12, 14][band]);
      for (; n >= 3; n -= 3) text += String(read(10)).padStart(3, "0");
      if (n === 2) text += String(read(7)).padStart(2, "0");
      else if (n === 1) text += String(read(4));
    } else if (mode === 2) {
      flush();
      let n = read([9, 11, 13][band]);
      for (; n >= 2; n -= 2) { const v = read(11); text += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45]; }
      if (n === 1) text += ALNUM[read(6)];
    } else if (mode === 4) {
      for (let n = read([8, 16, 16][band]); n > 0; n--) raw.push(read(8));
    } else if (mode === 8 || mode === 13) {
      flush();
      for (let n = read([8, 10, 12][band]); n > 0; n--) { read(13); text += "�"; } // 한자: 영문 낱말 검사에는 필요 없다
    } else if (mode === 7) {
      const first = read(8);
      if ((first & 0xc0) === 0x80) read(8);
      else if ((first & 0xe0) === 0xc0) read(16);
    } else if (mode === 3) read(16); // 여러 장 이어 붙이기 머리
    else if (mode === 9) read(8); // FNC1 둘째 자리
    else if (mode !== 5) throw new RangeError("mode"); // 5: FNC1 첫째 자리, 내용 없음
  }
  flush();
  return text;
}

function decodeOnce(w, dark) {
  const ver = (w - 17) / 4;
  const fmt = readFormat(dark, w);
  if (!fmt) return null;
  const bytes = dataBytes(codewords(dark, w, ver, fmt.mask), ver, fmt.ecl);
  if (!bytes) return null;
  try { return parse(bytes, ver); } catch { return null; }
}

/** 행렬(w, dark(i) = 행 우선 i번 칸이 검정)을 글로. 뒤집힌(전치) 행렬도 읽어 본다. 못 읽으면 null */
export function decodeMatrix(w, dark) {
  if (!Number.isInteger(w) || w < 21 || w > 177 || (w - 17) % 4) return null;
  return decodeOnce(w, dark) ?? decodeOnce(w, (i) => dark((i % w) * w + Math.floor(i / w)));
}
