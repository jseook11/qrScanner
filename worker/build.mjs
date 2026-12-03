// web/ → public/ (전부 만들어지는 파일. 손대지 말 것)
//   public/*.html          : web/pages/*.html 의 {{이름}} 을 해시 붙은 경로로 바꾼 것. 매번 다시 확인(ETag)
//   public/assets/*-해시.*  : 스크립트·스캔 워커·wasm·css. 내용이 바뀌면 이름이 바뀌니 브라우저가 1년 동안 그대로 쓴다
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";

const OUT = "public", ASSETS = `${OUT}/assets`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(ASSETS, { recursive: true });

// OG 이미지 등 절대 주소가 필요한 곳
const urls = { origin: process.env.SITE_ORIGIN ?? "https://quuari.co" };
function emit(name, data) {
  const ext = extname(name);
  const file = `${basename(name, ext)}-${createHash("sha256").update(data).digest("hex").slice(0, 10)}${ext}`;
  writeFileSync(`${ASSETS}/${file}`, data);
  return (urls[name] = `/assets/${file}`);
}
async function bundle(name, entry, define) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: "esm", minify: true,
    target: ["safari15", "chrome100"], logLevel: "warning", define,
  });
  return emit(name, out.outputFiles[0].contents);
}

// 아래 것이 위 것의 주소를 품으니 순서대로
const wasm = emit("zxing_reader.wasm", readFileSync("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"));
const scan = await bundle("scan-worker.js", "web/scan-worker.js", { __WASM_URL__: JSON.stringify(wasm) });
await bundle("room.js", "web/room.js", { __SCAN_URL__: JSON.stringify(scan) });
emit("style.css", readFileSync("web/pages/tokens.css", "utf8") + readFileSync("web/pages/style.css", "utf8"));

for (const page of readdirSync("web/pages").filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(`web/pages/${page}`, "utf8").replace(/\{\{([\w.-]+)\}\}/g, (m, k) => {
    if (!urls[k]) throw new Error(`${page}: 모르는 자리 ${m}`);
    return urls[k];
  });
  writeFileSync(`${OUT}/${page}`, html);
}
// 아이콘·OG 이미지·매니페스트: 주소가 고정이라 해시 없이 그대로 (그림은 brand/render.sh 로 만든다)
cpSync("web/static", OUT, { recursive: true });
// 검색: 첫 화면만 색인. 방 링크·보내기 화면은 robots로 막지 않고 페이지의 noindex로 뺀다
// (robots로 막으면 메신저 미리보기 수집기가 OG를 못 읽을 수 있다)
writeFileSync(`${OUT}/robots.txt`, `User-agent: *\nDisallow: /api/\n\nSitemap: ${urls.origin}/sitemap.xml\n`);
writeFileSync(`${OUT}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${urls.origin}/</loc></url></urlset>\n`);
writeFileSync(`${OUT}/_headers`, `/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`);
console.log("built", OUT, Object.values(urls).slice(1).join(" "));
