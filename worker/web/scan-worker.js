// 카메라 프레임·사진에서 QR을 읽어, 원본과 모듈 단위로 같은 행렬을 돌려준다.
// 읽지 못했어도 QR을 찾기는 했으면 seen으로 알린다 (흐린 카메라 화면을 걷을 때 쓴다)
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { pack, encodeText } from "./qr.js";

prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith(".wasm") ? __WASM_URL__ : prefix + path) },
});

const ECC = { L: "L", M: "M", Q: "Q", H: "H" };

self.onmessage = async ({ data: { width, height, buffer } }) => {
  let out = null, seen = false;
  try {
    const image = new ImageData(new Uint8ClampedArray(buffer), width, height);
    // returnErrors: 읽다 실패한 QR도 받는다. 그게 읽힌 QR을 밀어내지 않게 둘까지
    const results = await readBarcodes(image, { formats: ["QRCode"], tryHarder: true, tryInvert: true, returnErrors: true, maxNumberOfSymbols: 2 });
    seen = results.length > 0;
    const r = results.find((x) => x.isValid);
    if (r) {
      const s = r.symbol;
      const w = s?.width;
      if (!r.isMirrored && w && w === s.height && w >= 21 && w <= 177 && (w - 17) % 4 === 0) {
        // 왼쪽 위 모듈은 늘 검정(파인더). 반전된 QR에서 행렬이 뒤집혀 오면 바로잡는다
        const dark = s.data[0] < 128 ? (v) => v < 128 : (v) => v >= 128;
        out = { text: r.text, w, bits: pack(w, (i) => dark(s.data[i])), exact: true };
      } else if (r.text) {
        // 거울상이거나 원본 행렬을 못 받으면 내용으로 다시 만든다 (스캔 결과는 같고 모양만 다를 수 있다)
        out = { text: r.text, ...encodeText(r.text, ECC[r.ecLevel] ?? "M"), exact: false };
      }
    }
  } catch (e) {
    out = { error: String(e) };
  }
  self.postMessage({ out, seen });
};
