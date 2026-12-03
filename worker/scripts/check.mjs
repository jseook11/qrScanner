// 기계로 잡을 수 있는 결함은 여기서 막는다. npm run check (빌드 전에 돈다)
import { readFileSync, readdirSync } from "node:fs";

const read = (f) => readFileSync(f, "utf8");
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

const scripts = readdirSync("web").filter((f) => f.endsWith(".js")).map((f) => `web/${f}`);
const pages = readdirSync("web/pages").filter((f) => f.endsWith(".html")).map((f) => `web/pages/${f}`);

// 1. 상태는 속성(data-*, aria-*)으로 준다. 클래스로 주면 부품 이름과 겹쳐 화면이 깨진다 (.live 사고)
for (const f of [...scripts, ...pages]) {
  read(f).split("\n").forEach((line, i) => {
    if (/\bclassList\b|\.className\s*=/.test(line)) fail(`${f}:${i + 1}`, "상태를 클래스로 바꾸지 않는다. data-*/aria-* 속성을 쓴다");
  });
}

// 2. 스크립트가 찾는 id는 그 페이지에 있어야 한다
const ids = (html) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const roomIds = ids(read("web/pages/room.html"));
for (const [, id] of read("web/room.js").matchAll(/\$\("([^"]+)"\)/g)) if (!roomIds.has(id)) fail("web/room.js", `room.html 에 없는 id "${id}"`);
for (const f of pages) {
  const html = read(f), have = ids(html);
  for (const [, id] of html.matchAll(/getElementById\("([^"]+)"\)/g)) if (!have.has(id)) fail(f, `없는 id "${id}"`);
}

// 3. 색·그림자 값은 tokens.css 에만. style.css 는 이름만 쓰고, 쓰는 이름은 모두 정의돼 있고, 정의한 이름은 모두 쓰인다
const tokens = read("web/pages/tokens.css"), style = read("web/pages/style.css");
// 주석을 지우되 줄 수는 지켜 줄 번호가 맞게
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
strip(style).split("\n").forEach((line, i) => {
  // 마스크는 색이 아니라 투명도라 검정·투명을 그대로 쓴다
  if (/oklch\(|rgba?\(|hsla?\(|#[0-9a-f]{3,8}\b/i.test(line) && !/mask/.test(line)) fail(`web/pages/style.css:${i + 1}`, "색은 tokens.css 의 이름으로 쓴다");
});
const defined = new Set([...strip(tokens).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const used = new Set([...(strip(tokens) + strip(style)).matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
// 한 부품 안에서만 쓰는 변수(style.css 안에서 선언, 또는 스크립트가 style.setProperty 로 넣는 값)는 토큰이 아니다
const local = new Set([...strip(style).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
for (const f of scripts) for (const [, v] of read(f).matchAll(/setProperty\("(--[\w-]+)"/g)) local.add(v);
for (const t of used) if (!defined.has(t) && !local.has(t)) fail("web/pages/style.css", `정의되지 않은 토큰 ${t}`);
for (const t of defined) if (!used.has(t)) fail("web/pages/tokens.css", `쓰이지 않는 토큰 ${t}`);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("check ok");
