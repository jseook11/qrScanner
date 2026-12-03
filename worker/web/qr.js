// QR 모듈 행렬 <-> 전송 형식(w + 비트 base64) <-> SVG
import { encode } from "uqr";

export function pack(w, isDark) {
  const bytes = new Uint8Array(Math.ceil((w * w) / 8));
  for (let i = 0; i < w * w; i++) if (isDark(i)) bytes[i >> 3] |= 0x80 >> (i & 7);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function unpack(w, bits) {
  const raw = atob(bits);
  return (i) => (raw.charCodeAt(i >> 3) & (0x80 >> (i & 7))) !== 0;
}

/** 텍스트를 QR로 (페어링 QR, 그리고 원본 행렬을 못 받았을 때의 대체) */
export function encodeText(text, ecc = "M") {
  const { size, data } = encode(text, { ecc, border: 0 });
  return { w: size, bits: pack(size, (i) => data[Math.floor(i / size)][i % size]) };
}

/** 모듈 1칸 = 1단위, 사방 4모듈 여백, 경계가 칼같이 떨어지는 SVG */
export function svg({ w, bits }, label = "QR 코드") {
  const dark = unpack(w, bits);
  let d = "";
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      if (!dark(y * w + x)) continue;
      let run = 1;
      while (x + run < w && dark(y * w + x + run)) run++;
      d += `M${x} ${y}h${run}v1h-${run}z`;
      x += run - 1;
    }
  }
  const q = 4, s = w + 2 * q;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-q} ${-q} ${s} ${s}" shape-rendering="crispEdges" role="img" aria-label="${label}"><rect x="${-q}" y="${-q}" width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
