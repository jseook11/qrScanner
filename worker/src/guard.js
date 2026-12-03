// 받는 사람을 지키는 경고. 로그인·기기 연결 QR은 찍은 사람의 계정이 QR을 띄운 기기(보낸 사람 쪽)에 로그인된다.
// 바뀌는 로그인 QR을 실시간으로 다른 화면에 옮기는 것은 그대로 계정 탈취 수법이라, 그렇게 보이는 QR은
// 받는 화면에서 바로 보여 주지 않고 경고를 먼저 띄운다. 막지는 않는다 (가족 TV 로그인 같은 정상 사용).
// 규칙은 문자열 비교뿐이다: 주소의 호스트, 앱 링크의 앞머리, "login" 낱말.

// 호스트가 이것이거나 이것의 하위 도메인이면 (naver.com 처럼 가게 QR에 흔한 곳은 로그인 호스트만 둔다)
// 카카오톡 PC 로그인: https://auth.kakao.com/qr_login/confirm?token=<64자>
const HOSTS = [
  "netflix.com", "kakao.com", "nid.naver.com", "discord.com", "discordapp.com", "s.team", "steampowered.com",
  "steamcommunity.com", "telegram.org", "t.me", "whatsapp.com", "wa.me", "line.me", "accounts.google.com",
  "appleid.apple.com", "login.microsoftonline.com", "login.live.com", "toss.im", "roblox.com", "weixin.qq.com",
];
// 앱 링크 앞머리
const SCHEMES = ["tg:", "sgnl:", "line:", "kakaotalk:", "kakaolink:", "whatsapp:", "steam:", "discord:"];
// WhatsApp 웹 연결 QR: "2@긴base64,…,…"
const WHATSAPP_RE = /^\d@[\w+/=]{8,},/;
// 주소 안 어디든 login (qrlogin, log-in 포함)
const LOGIN_RE = /log-?in/i;

/** 해독한 글(못 읽었으면 null) → "login" | "unread" | null */
export function guard(text) {
  if (typeof text !== "string") return "unread";
  const t = text.trim().toLowerCase();
  if (WHATSAPP_RE.test(t) || SCHEMES.some((s) => t.startsWith(s)) || LOGIN_RE.test(t)) return "login";
  const host = t.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]+)/)?.[1];
  if (host && HOSTS.some((h) => host === h || host.endsWith("." + h))) return "login";
  return null;
}
