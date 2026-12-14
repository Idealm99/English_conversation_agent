// Self-check for the RSS/Atom parser:  npm test
import assert from 'node:assert/strict';
import { parseFeed } from './src/feed.js';

const rss = `<rss><channel><title>Show</title>
<item><title><![CDATA[Ep 2 & more]]></title><link>https://x.com/2</link>
<enclosure length="1" type="audio/mpeg" url="http://cdn.x.com/2.mp3?a=1&amp;b=2"/></item>
<item><title>Tom&#39;s ep</title><link>https://x.com/1</link></item>
<item><title>bad</title><enclosure url="javascript:alert(1)"/></item>
<item><title>bbc</title><enclosure url="http://open.live.bbc.co.uk/x/proto/http/vpid/p1.mp3"/></item></channel></rss>`;
assert.deepEqual(parseFeed(rss), [
  { title: 'Ep 2 & more', url: 'https://cdn.x.com/2.mp3?a=1&b=2', video_id: null },
  { title: "Tom's ep", url: 'https://x.com/1', video_id: null },
  { title: 'bbc', url: 'https://open.live.bbc.co.uk/x/proto/https/vpid/p1.mp3', video_id: null },
]);

const atom = `<feed><title>Chan</title><entry><yt:videoId>abcDEF12345</yt:videoId>
<title>Vid</title><link rel="alternate" href="https://www.youtube.com/watch?v=abcDEF12345"/>
<media:group><media:title>Vid</media:title></media:group></entry>
<entry><yt:videoId>shortID1234</yt:videoId><title>A short</title><link rel="alternate" href="https://www.youtube.com/shorts/shortID1234"/></entry></feed>`;
assert.deepEqual(parseFeed(atom), [{ title: 'Vid', url: 'https://www.youtube.com/watch?v=abcDEF12345', video_id: 'abcDEF12345' }]);
console.log('feed parser ok');

// VAPID: public key derives from the private JWK, and the auth header's JWT verifies against it.
import { generateKeyPair, exportJWK, jwtVerify, importJWK, base64url } from 'jose';
import { vapidPublicKey, vapidAuth, dayMatches } from './src/push.js';
const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
const jwk = await exportJWK(privateKey);
const pub = await exportJWK(publicKey);
assert.equal(vapidPublicKey(jwk), base64url.encode(new Uint8Array([4, ...base64url.decode(pub.x), ...base64url.decode(pub.y)])));
assert.equal(base64url.decode(vapidPublicKey(jwk)).length, 65);
const auth = await vapidAuth('https://web.push.apple.com/abc', jwk, 'https://me.example');
const [, t, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/);
const { payload } = await jwtVerify(t, await importJWK(pub, 'ES256'));
assert.equal(payload.aud, 'https://web.push.apple.com');
assert.equal(payload.sub, 'https://me.example');
assert.equal(k, vapidPublicKey(jwk));
assert.ok(dayMatches('weekday', 1) && !dayMatches('weekday', 6) && dayMatches('weekend', 0) && dayMatches('daily', 3));
console.log('vapid ok');
