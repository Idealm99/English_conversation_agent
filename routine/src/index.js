import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { parseFeed, tag, attr, decodeEntities } from './feed.js';
import { CHARACTERS } from './characters.js';

const MAX_AUDIO = 8 * 1024 * 1024;
const CHAT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const json = (data, status = 200) => Response.json(data, { status });
const kstToday = (now = Date.now()) => new Date(now + 9 * 36e5).toISOString().slice(0, 10);

// --- Auth: Cloudflare Access in front, JWT re-verified here so the Worker fails closed. ---
let jwks;
async function authorized(req, env) {
  if (env.DEV_NO_AUTH === '1') return true; // only set by `npm run dev`
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return false;
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  jwks ??= createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: env.ACCESS_AUD });
    return !env.ALLOWED_EMAIL || String(payload.email).toLowerCase() === env.ALLOWED_EMAIL.toLowerCase();
  } catch {
    return false;
  }
}

export default {
  async fetch(req, env) {
    if (!(await authorized(req, env))) return new Response('Forbidden', { status: 403 });
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e) {
      console.error(e);
      return json({ error: String(e?.message ?? e) }, 500);
    }
  },
};

async function api(req, env, url) {
  const sql = neon(env.DATABASE_URL);
  const [, , res, rawId] = url.pathname.split('/');
  const id = rawId && Number(rawId);
  if (rawId && !Number.isSafeInteger(id)) return json({ error: 'bad id' }, 400);

  switch (`${req.method} ${res}${rawId ? '/:id' : ''}`) {
    case 'GET cards':
      return json(await sql`select id, kind, day, en, ko from cards order by day nulls last, id`);
    case 'POST cards': {
      const items = await req.json();
      if (!Array.isArray(items) || !items.length || items.length > 500) return json({ error: 'items[] 필요' }, 400);
      for (const it of items) {
        if (!['sentence', 'word'].includes(it.kind) || !String(it.en ?? '').trim()) return json({ error: '잘못된 항목' }, 400);
        if (it.day != null && !Number.isSafeInteger(it.day)) return json({ error: '잘못된 day' }, 400);
      }
      await sql.transaction(items.map((it) =>
        sql`insert into cards (kind, day, en, ko) values (${it.kind}, ${it.day ?? null}, ${it.en.trim()}, ${String(it.ko ?? '').trim()})`));
      return json({ ok: true });
    }
    case 'DELETE cards/:id':
      await sql`delete from cards where id = ${id}`;
      return json({ ok: true });

    case 'GET recordings':
      return json(await sql`select id, day, mime, created_at from recordings order by id`);
    case 'GET recordings/:id': {
      const [r] = await sql`select mime, encode(audio, 'base64') as b64 from recordings where id = ${id}`;
      if (!r) return json({ error: 'not found' }, 404);
      return new Response(Uint8Array.fromBase64(r.b64.replace(/\s/g, '')), { headers: { 'content-type': r.mime } });
    }
    case 'POST recordings': {
      const day = Number(url.searchParams.get('day'));
      const mime = (req.headers.get('content-type') || '').split(';')[0];
      if (!Number.isSafeInteger(day) || !mime.startsWith('audio/')) return json({ error: 'day, audio/* 필요' }, 400);
      const buf = new Uint8Array(await req.arrayBuffer());
      if (!buf.length || buf.length > MAX_AUDIO) return json({ error: '녹음 크기가 너무 커요 (8MB 이하)' }, 413);
      const [r] = await sql`insert into recordings (day, mime, audio) values (${day}, ${mime}, decode(${buf.toBase64()}, 'base64')) returning id`;
      return json(r);
    }
    case 'DELETE recordings/:id':
      await sql`delete from recordings where id = ${id}`;
      return json({ ok: true });

    case 'GET checks':
      return json(await sql`select date::text as date, step from checks where date > current_date - 60`);
    case 'POST checks': {
      const { date, step, done } = await req.json();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[a-z]{1,20}$/.test(step)) return json({ error: 'bad check' }, 400);
      if (done) await sql`insert into checks (date, step) values (${date}, ${step}) on conflict do nothing`;
      else await sql`delete from checks where date = ${date} and step = ${step}`;
      return json({ ok: true });
    }

    case 'GET podcasts':
      await pickToday(sql);
      return json(await sql`select date::text as date, feed, title, url, video_id from podcasts order by date desc limit 14`);

    case 'GET characters':
      return json(CHARACTERS.map(({ id, name, emoji, tagline }) => ({ id, name, emoji, tagline })));
    case 'GET chat': {
      const session = url.searchParams.get('session') ?? '';
      if (!UUID.test(session)) return json({ error: 'bad session' }, 400);
      return json(await sql`select role, content from messages where session = ${session} order by id`);
    }
    case 'POST chat': {
      const { session, character, message } = await req.json();
      const persona = CHARACTERS.find((c) => c.id === character);
      const text = String(message ?? '').trim();
      if (!UUID.test(session ?? '') || !persona || !text || text.length > 2000) return json({ error: 'bad chat' }, 400);
      const history = (await sql`select role, content from messages where session = ${session} order by id desc limit 20`).reverse();
      const out = await env.AI.run(CHAT_MODEL, {
        messages: [{ role: 'system', content: persona.prompt }, ...history, { role: 'user', content: text }],
        max_completion_tokens: 400,
        chat_template_kwargs: { enable_thinking: false }, // short chat turns; thinking only adds latency
      });
      const reply = String(out?.choices?.[0]?.message?.content ?? out?.response ?? '').trim();
      if (!reply) {
        console.error('empty AI reply', JSON.stringify(out).slice(0, 1500));
        return json({ error: 'AI 응답이 비어 있어요. 다시 시도해주세요.' }, 502);
      }
      await sql.transaction([
        sql`insert into messages (session, character, role, content) values (${session}, ${character}, 'user', ${text})`,
        sql`insert into messages (session, character, role, content) values (${session}, ${character}, 'assistant', ${reply})`,
      ]);
      return json({ reply });
    }

    case 'GET feeds':
      return json(await sql`select id, url, title from feeds order by id`);
    case 'POST feeds': {
      const { url: input } = await req.json();
      const feed = await resolveFeed(String(input ?? '').trim());
      if (!feed) return json({ error: 'RSS를 찾지 못했어요. 팟캐스트 RSS 주소나 유튜브 채널 주소를 넣어주세요.' }, 400);
      await sql`insert into feeds (url, title) values (${feed.url}, ${feed.title}) on conflict (url) do nothing`;
      return json({ ok: true });
    }
    case 'DELETE feeds/:id':
      await sql`delete from feeds where id = ${id}`;
      return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

// --- Podcast of the day: first request each KST day picks the newest unseen episode, rotating feeds. ---
async function pickToday(sql) {
  const today = kstToday();
  if ((await sql`select 1 from podcasts where date = ${today}`).length) return;
  const feeds = await sql`select url, title from feeds order by id`;
  const seen = new Set((await sql`select url from podcasts`).map((r) => r.url));
  const start = Math.floor(Date.parse(today) / 864e5);
  for (let i = 0; i < feeds.length; i++) {
    const f = feeds[(start + i) % feeds.length];
    try {
      const res = await fetch(f.url, { headers: { 'user-agent': 'Mozilla/5.0 (podcast reader)' } });
      const ep = parseFeed(await res.text()).find((e) => !seen.has(e.url));
      if (!ep) continue;
      await sql`insert into podcasts (date, feed, title, url, video_id)
                values (${today}, ${f.title}, ${ep.title}, ${ep.url}, ${ep.video_id}) on conflict (date) do nothing`;
      return;
    } catch (e) {
      console.error('feed failed', f.url, e);
    }
  }
}

async function resolveFeed(input) {
  let u;
  try { u = new URL(input); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  let text = await (await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  if (!/<(rss|feed)\b/.test(text)) {
    // HTML page (e.g. a YouTube channel): follow its <link rel="alternate" type="application/rss+xml">
    const link = text.match(/<link\b[^>]*type="application\/(?:rss|atom)\+xml"[^>]*>/i)?.[0];
    const href = link && attr(link, 'link', 'href');
    if (!href) return null;
    u = new URL(decodeEntities(href), u);
    text = await (await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  }
  if (!parseFeed(text).length) return null;
  return { url: u.href, title: tag(text, 'title') || u.hostname };
}
