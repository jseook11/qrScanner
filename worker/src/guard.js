// 받는 사람을 지키는 경고. 로그인·기기 연결 QR은 찍은 사람의 계정이 QR을 띄운 기기(보낸 사람 쪽)에 로그인된다.
// 바뀌는 로그인 QR을 실시간으로 다른 화면에 옮기는 것은 그대로 계정 탈취 수법이라, 그렇게 보이는 QR은
// 받는 화면에서 바로 보여 주지 않고 경고를 먼저 띄운다. 막지는 않는다 (가족 TV 로그인 같은 정상 사용).
// 넓게 잡는다: 잘못 잡으면 한 번 더 누르면 되고, 놓치면 계정이 넘어간다.

// 로그인 QR을 쓰는 서비스 (주소나 앱 링크에 이 이름이 들어 있으면)
const SERVICES = [
  "netflix", "kakao", "naver", "discord", "steam", "s\\.team", "telegram", "t\\.me/", "tg:", "whatsapp", "wa\\.me",
  "line\\.me", "line:", "weixin", "wechat", "qq\\.com", "accounts\\.google", "appleid", "icloud", "microsoftonline",
  "login\\.live", "tiktok", "toss\\.im", "roblox", "instagram", "facebook", "coupang", "disneyplus", "tving", "wavve",
  "youtube\\.com/activate", "spotify",
];
// 로그인·기기 연결을 뜻하는 낱말 (앞뒤가 영문자가 아닐 때만: author 같은 낱말은 넘긴다)
const WORDS = ["log-?in", "sign-?in", "o?auth\\d?", "sso", "qr-?login", "link-?device", "pair(?:ing)?", "session", "2fa", "otp", "verify"];

const SERVICE_RE = new RegExp(`(?:^|[^a-z])(?:${SERVICES.join("|")})`, "i");
const WORD_RE = new RegExp(`(?:^|[^a-z])(?:${WORDS.join("|")})(?:[^a-z]|$)`, "i");
// WhatsApp 웹 연결 QR: "2@긴base64,…,…"
const WHATSAPP_RE = /^\d@[\w+/=]{8,},/;

/** 해독한 글(못 읽었으면 null) → "login" | "unread" | null */
export function guard(text) {
  if (typeof text !== "string") return "unread";
  if (WHATSAPP_RE.test(text) || SERVICE_RE.test(text) || WORD_RE.test(text)) return "login";
  return null;
}
