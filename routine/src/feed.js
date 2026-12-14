// --- Tiny RSS/Atom reader: enough for podcast RSS (<enclosure>) and YouTube Atom (<yt:videoId>). ---
export const tag = (s, name) => {
  const m = s.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim()) : '';
};
export const attr = (s, name, a) => s.match(new RegExp(`<${name}\\b[^>]*\\s${a}="([^"]*)"`))?.[1];
export const decodeEntities = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&(quot|apos|lt|gt|amp);/g, (_, e) => ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[e]);

export function parseFeed(xml) {
  return [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)].map(([s]) => {
    const video_id = tag(s, 'yt:videoId') || null;
    if (/\/shorts\//.test(attr(s, 'link', 'href') ?? '')) return {}; // skip YouTube Shorts
    const raw = video_id ? `https://www.youtube.com/watch?v=${video_id}`
      : attr(s, 'enclosure', 'url') ?? attr(s, 'link', 'href') ?? tag(s, 'link');
    // BBC's /proto/http/ redirector hops through plain http (mixed content on phones); /proto/https/ stays secure.
    const url = raw ? decodeEntities(raw).replace(/^http:\/\//, 'https://').replace('/proto/http/', '/proto/https/') : '';
    return { title: tag(s, 'title'), url, video_id: /^[\w-]{11}$/.test(video_id ?? '') ? video_id : null };
  }).filter((e) => e.title && /^https:\/\//.test(e.url));
}
