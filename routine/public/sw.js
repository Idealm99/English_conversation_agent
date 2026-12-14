// Push-only service worker. No fetch handler on purpose: every request still goes
// to the network, through Cloudflare Access.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

// Pushes carry no payload; pick the text from the alarm list the page cached (KST times).
self.addEventListener('push', (e) => e.waitUntil((async () => {
  const res = await caches.match('/alarms.json');
  const steps = res ? await res.json() : [];
  const now = new Date(Date.now() + 9 * 36e5);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const step = steps.find((s) => s.on && Math.abs(toMin(s.time) - mins) <= 3);
  await self.registration.showNotification(step?.title ?? '영어 루틴', {
    body: step?.sub ?? '알림이 잘 오고 있어요 👍',
    icon: '/icon-192.png',
    tag: step?.id ?? 'routine',
    data: { tab: !step ? 'today' : step.id === 'podcast' ? 'podcast' : 'sentences' },
  });
})()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = '/#' + (e.notification.data?.tab ?? 'today');
  e.waitUntil((async () => {
    const [win] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!win) return self.clients.openWindow(url);
    await win.focus();
    return win.navigate(url).catch(() => {});
  })());
});
