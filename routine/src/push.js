import { SignJWT, importJWK, base64url } from 'jose';

// Routine steps double as the alarm list. Times are KST; KV stores only per-step {time, on} overrides.
export const STEPS = [
  { id: 'morning', days: 'weekday', time: '07:50', title: '아침 10분', sub: '오늘 10문장 소리 내어 읽고 녹음' },
  { id: 'commute', days: 'weekday', time: '08:10', title: '출근길', sub: '녹음 반복 듣기 + Anki 단어' },
  { id: 'evening', days: 'weekday', time: '18:30', title: '퇴근길', sub: '녹음 다시 듣기' },
  { id: 'night', days: 'weekday', time: '23:00', title: '자기 전 5분', sub: '오늘·어제 문장 소리 내어 복습' },
  { id: 'weekly', days: 'weekend', time: '10:00', title: '주간 복습', sub: '이번 주 문장 전부 훑기' },
  { id: 'podcast', days: 'daily', time: '12:30', title: '팟캐스트 1편', sub: '오늘의 에피소드 듣기' },
];

export const dayMatches = (days, dow) => days === 'daily' || (days === 'weekend') === (dow === 0 || dow === 6);

export const vapidPublicKey = (jwk) =>
  base64url.encode(new Uint8Array([4, ...base64url.decode(jwk.x), ...base64url.decode(jwk.y)]));

export async function vapidAuth(endpoint, jwk, subject) {
  const jwt = await new SignJWT({ aud: new URL(endpoint).origin, sub: subject })
    .setProtectedHeader({ alg: 'ES256', typ: 'JWT' })
    .setExpirationTime('12h')
    .sign(await importJWK(jwk, 'ES256'));
  return `vapid t=${jwt}, k=${vapidPublicKey(jwk)}`;
}

// Payload-less Web Push (RFC 8030 + VAPID RFC 8292): no payload means no encryption;
// the service worker picks the notification text from its cached alarm list.
export async function sendPush(endpoint, jwk, subject) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { authorization: await vapidAuth(endpoint, jwk, subject), ttl: '3600', urgency: 'high' },
    body: '',
  });
}
