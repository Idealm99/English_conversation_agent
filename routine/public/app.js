// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
};
const ICONS = {
  speaker: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
};
const icon = (name) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.innerHTML = ICONS[name]; // static markup only
  return el;
};
const kst = (offsetDays = 0) => new Date(Date.now() + 9 * 36e5 + offsetDays * 864e5).toISOString().slice(0, 10);
const dowOf = (date) => new Date(date).getUTCDay();
const dayMatches = (days, dow) => days === 'daily' || (days === 'weekend') === (dow === 0 || dow === 6);
const DAYS = { weekday: '평일', weekend: '주말', daily: '매일' };

async function api(path, opts = {}) {
  let res;
  try { res = await fetch('/api/' + path, opts); }
  catch (e) {
    if (confirm('연결이 끊겼어요 (로그인이 만료됐을 수 있어요). 새로고침할까요?')) location.reload();
    throw e;
  }
  if (!res.ok) {
    const msg = (await res.json().catch(() => ({}))).error || `${res.status} ${res.statusText}`;
    toast(msg);
    throw new Error(msg);
  }
  return (res.headers.get('content-type') || '').includes('json') ? res.json() : res.blob();
}
const send = (method) => (path, body) =>
  api(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = send('POST'), put = send('PUT'), patch = send('PATCH');
const del = (path) => api(path, { method: 'DELETE' });

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  if (!t.showPopover) { alert(msg); return; }
  const hide = () => t.matches(':popover-open') && t.hidePopover();
  hide();
  t.showPopover(); // re-show so it lands above any open sheet
  clearTimeout(toast.timer);
  toast.timer = setTimeout(hide, 1800);
}

// Mixed replies ("좋아요! 'How are you?'는 …") are read run by run, each in its own voice;
// one Korean voice for the whole text gives English a Korean accent.
const speechParts = (text) => text.split(/([A-Za-z][^\p{Script=Hangul}]*)/u).filter((p) => /[\p{L}\p{N}]/u.test(p));
function speak(text, onend) {
  if (!window.speechSynthesis) return onend?.();
  speechSynthesis.cancel();
  const parts = speechParts(text);
  if (!parts.length) return onend?.();
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.lang = /[A-Za-z]/.test(p) ? 'en-US' : 'ko-KR';
    u.rate = 0.95;
    if (onend && i === parts.length - 1) u.onend = onend;
    speechSynthesis.speak(u);
  });
}
// iOS only lets speech start from a tap; one silent utterance inside the first tap unlocks later replies.
document.addEventListener('click', () => window.speechSynthesis?.speak(new SpeechSynthesisUtterance('')), { once: true, capture: true });

const speakBtn = (text) => {
  const b = h('button', { className: 'icon-btn speak-btn', title: '듣기' }, icon('speaker'));
  b.onclick = (e) => { e.stopPropagation(); speak(text); };
  return b;
};
const delBtn = (label, path, after) => {
  const b = h('button', { className: 'icon-btn del', title: '삭제' }, icon('trash'));
  b.onclick = async (e) => {
    e.stopPropagation();
    if (!confirm(`"${label}" 삭제할까요?`)) return;
    await del(path);
    await after();
  };
  return b;
};
// "English | 한국어" per line; tab-separated (spreadsheet/Anki paste) also works.
const parseLines = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean)
  .map((l) => { const [en, ...ko] = l.split(/\s*[|\t]\s*/); return { en, ko: ko.join(' ') }; });

const state = { cards: [], recordings: [], checks: new Set(), steps: [], day: 1, range: 0, hide: '', wordTab: 'mine', wordLimit: 200, known: localStorage.wordKnown ?? '', monthOff: 0 };
const sentences = () => state.cards.filter((c) => c.kind === 'sentence');
const words = () => state.cards.filter((c) => c.kind === 'word');
const myWords = () => words().filter((w) => !w.tag).reverse(); // newest first
const ngslWords = () => words().filter((w) => w.tag === 'ngsl'); // imported in frequency order
const maxDay = () => Math.max(0, ...sentences().map((c) => c.day ?? 0));

// ---------- tabs & sheets ----------
const TABS = ['today', 'sentences', 'talk', 'words', 'podcast'];
function showTab(tab) {
  if (!TABS.includes(tab)) tab = 'today';
  $$('main > section').forEach((s) => s.hidden = s.id !== tab);
  $$('.tabbar button').forEach((b) => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#title').textContent = $('#' + tab).dataset.title;
  if (location.hash.slice(1) !== tab) history.replaceState(null, '', '#' + tab);
  scrollTo(0, 0);
  if (tab === 'podcast') renderPodcast();
  if (tab === 'talk') loadTalk();
}
$$('.tabbar button').forEach((b) => b.onclick = () => showTab(b.dataset.tab));
addEventListener('hashchange', () => showTab(location.hash.slice(1)));

$$('dialog.sheet').forEach((d) => d.addEventListener('click', (e) => {
  if (e.target === d || e.target.closest('[data-close]')) d.close(); // backdrop tap or close button
}));
$$('[data-edit]').forEach((b) => b.onclick = () => {
  const on = $('#' + b.dataset.edit).classList.toggle('editing');
  b.textContent = on ? '완료' : '편집';
});

// ---------- 오늘 ----------
const isDone = (date, step) => state.checks.has(`${date}|${step}`);
const stepsOn = (date) => state.steps.filter((s) => dayMatches(s.days, dowOf(date)));
const activeDay = (date) => [...state.checks].some((k) => k.startsWith(date));

function renderToday() {
  const today = kst(), steps = stepsOn(today);
  $('#todayDate').textContent = `${+today.slice(5, 7)}월 ${+today.slice(8)}일 ${'일월화수목금토'[dowOf(today)]}요일`;
  const done = steps.filter((s) => isDone(today, s.id)).length;
  $('#progressText').textContent = done && done === steps.length ? '오늘 루틴 완료 🎉' : `${done} / ${steps.length} 완료`;
  $('#progressBar').style.setProperty('--p', steps.length ? done / steps.length : 0);
  let streak = 0;
  for (let i = activeDay(today) ? 0 : -1; activeDay(kst(i)); i--) streak++;
  $('#streakText').textContent = streak ? `🔥 ${streak}일 연속` : '';

  $('#checklist').replaceChildren(...steps.map((s) => {
    const on = isDone(today, s.id);
    const row = h('button', { className: `item check${on ? ' done' : ''}`, role: 'checkbox' },
      h('span', { className: 'tick' }),
      h('span', { className: 'main' }, h('b', { textContent: s.title }), h('small', { textContent: s.sub })),
      s.on && h('span', { className: 'meta', textContent: s.time }));
    row.setAttribute('aria-checked', on);
    row.onclick = () => toggleCheck(today, s.id);
    return row;
  }));

  renderMonth();

  const cnt = sentences().filter((c) => c.day === state.day).length;
  $('#todayDayTitle').textContent = `Day ${state.day} 문장`;
  $('#todayDaySub').textContent = cnt ? `${cnt}문장 · 녹음 ${state.recordings.filter((r) => r.day === state.day).length}개` : '아직 문장이 없어요 — 눌러서 추가';
  const ons = state.steps.filter((s) => s.on).length;
  $('#alarmSummary').textContent = ons ? `${ons}개 시간 설정됨` : '꺼짐';
}
function renderMonth() {
  const today = kst(), [ty, tm] = today.split('-').map(Number);
  const first = new Date(Date.UTC(ty, tm - 1 + state.monthOff, 1)), ym = first.toISOString().slice(0, 7);
  const y = first.getUTCFullYear(), m = first.getUTCMonth();
  const oldest = [...state.checks].reduce((a, k) => (k < a ? k : a), today).slice(0, 7);
  $('#monthLabel').textContent = `${y}년 ${m + 1}월`;
  $('#prevMonth').disabled = ym <= oldest;
  $('#nextMonth').disabled = state.monthOff >= 0;
  const cells = Array.from({ length: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() }, (_, i) => {
    const d = `${ym}-${String(i + 1).padStart(2, '0')}`, st = stepsOn(d), done = st.filter((s) => isDone(d, s.id));
    const a = st.length ? done.length / st.length : 0;
    const b = h('button', { className: `${d === today ? 'today' : ''} ${a >= .5 ? 'full' : ''}`, style: `--a:${a}`, textContent: i + 1, disabled: d > today });
    b.onclick = () => toast(`${m + 1}/${i + 1} · ${done.length ? done.map((s) => s.title).join(', ') : '기록 없음'}`);
    return b;
  });
  $('#streak').replaceChildren(...[...'일월화수목금토'].map((w) => h('small', { textContent: w })),
    ...Array.from({ length: first.getUTCDay() }, () => h('i')), ...cells);
}
$('#prevMonth').onclick = () => { state.monthOff--; renderMonth(); };
$('#nextMonth').onclick = () => { state.monthOff++; renderMonth(); };
async function toggleCheck(date, step) {
  const key = `${date}|${step}`, next = !state.checks.has(key);
  next ? state.checks.add(key) : state.checks.delete(key);
  renderToday();
  try { await post('checks', { date, step, done: next }); }
  catch { next ? state.checks.delete(key) : state.checks.add(key); renderToday(); }
}
$('#goSentences').onclick = () => showTab('sentences');
$('#openAlarms').onclick = () => { renderAlarms(); $('#alarmSheet').showModal(); };
document.addEventListener('visibilitychange', () => !document.hidden && renderToday()); // midnight rollover

// ---------- 문장 & 녹음 ----------
const shownDays = () => { const out = []; for (let d = state.day; d >= Math.max(1, state.day - state.range); d--) out.push(d); return out; };
function setDay(d) {
  state.day = Math.max(1, Math.min(maxDay() + 1, d));
  renderDay();
  renderToday();
}
function renderDay() {
  const days = shownDays(), here = sentences().filter((c) => c.day === state.day);
  $('#dayLabel').textContent = `Day ${state.day}`;
  $('#dayMeta').textContent = `${here.length}문장 · 녹음 ${state.recordings.filter((r) => r.day === state.day).length}개`;
  $('#prevDay').disabled = state.day <= 1;
  $('#nextDay').disabled = state.day > maxDay();
  $$('#ranges button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.range === state.range));
  $$('#hides button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.hide === state.hide));
  $('#recLabel').textContent = recorder?.state === 'recording' ? $('#recLabel').textContent : `Day ${state.day} 녹음하기`;

  const groups = days.map((d) => {
    const items = sentences().filter((c) => c.day === d).map((c) => {
      const row = h('div', { className: 'item sentence tappable' },
        h('span', { className: 'main' }, h('span', { className: 'en', textContent: c.en }), c.ko && h('span', { className: 'ko', textContent: c.ko })),
        speakBtn(c.en),
        delBtn(c.en, `cards/${c.id}`, loadCards));
      row.onclick = () => getSelection().isCollapsed && row.classList.toggle('show');
      return row;
    });
    return [days.length > 1 && h('h2', { className: 'group-title', textContent: `Day ${d}` }), items.length && h('div', { className: 'list' }, ...items)];
  }).flat().filter(Boolean);
  const list = $('#sentenceList');
  list.className = state.hide;
  list.replaceChildren(...(here.length || days.length > 1 ? groups
    : [h('div', { className: 'card empty', textContent: `Day ${state.day}에 문장이 없어요. "＋ 문장 추가"로 10문장을 넣어주세요.` })]));

  const recs = state.recordings.filter((r) => days.includes(r.day)).reverse();
  $('#recList').replaceChildren(...recs.map((r) => {
    const audio = h('audio', { controls: true, loop: true, preload: 'none' });
    blobUrl(r.id).then((u) => audio.src = u);
    const when = new Date(r.created_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return h('div', { className: 'item rec-item' },
      h('span', { className: 'main' }, h('b', { textContent: `Day ${r.day}` }), h('small', { textContent: when })),
      delBtn(`Day ${r.day} 녹음`, `recordings/${r.id}`, loadRecordings),
      audio);
  }));
}
// Fetch recordings as blobs: iOS Safari won't play <audio> from a URL without Range support.
const urls = new Map();
const blobUrl = (id) => {
  if (!urls.has(id)) urls.set(id, api(`recordings/${id}`).then((b) => URL.createObjectURL(b)));
  return urls.get(id);
};
async function loadCards() { state.cards = await api('cards'); renderDay(); renderWords(); renderToday(); }
async function loadRecordings() { state.recordings = await api('recordings'); renderDay(); renderToday(); }

$('#prevDay').onclick = () => setDay(state.day - 1);
$('#nextDay').onclick = () => setDay(state.day + 1);
$$('#ranges button').forEach((b) => b.onclick = () => { state.range = +b.dataset.range; renderDay(); });
$$('#hides button').forEach((b) => b.onclick = () => { state.hide = b.dataset.hide; renderDay(); });
$('#openAddSentences').onclick = () => {
  $('#addDay').value = sentences().some((c) => c.day === state.day) && state.day === maxDay() ? maxDay() + 1 : state.day;
  $('#sentenceSheet').showModal();
};
$('#addSentenceBtn').onclick = async () => {
  const day = +$('#addDay').value;
  const items = parseLines($('#sentenceInput').value).map((x) => ({ ...x, kind: 'sentence', day }));
  if (!day || !items.length) return toast('Day와 문장을 입력해주세요');
  await post('cards', items);
  $('#sentenceInput').value = '';
  $('#sentenceSheet').close();
  state.cards = await api('cards');
  setDay(day);
  renderWords();
  toast(`Day ${day}에 ${items.length}문장 추가됨`);
};

let recorder, recTimer;
$('#rec').onclick = async () => {
  if (recorder?.state === 'recording') return recorder.stop();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return toast('마이크 권한이 필요해요'); }
  const day = state.day, chunks = [], started = Date.now();
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = async () => {
    clearInterval(recTimer);
    stream.getTracks().forEach((t) => t.stop());
    $('#rec').classList.remove('on');
    $('#recLabel').textContent = '저장 중…';
    try {
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      await api(`recordings?day=${day}`, { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
      await loadRecordings();
      toast('녹음 저장됨');
    } finally {
      $('#recLabel').textContent = `Day ${state.day} 녹음하기`;
      $('#recSub').textContent = '제일 잘 읽은 버전을 남겨두세요';
    }
  };
  recorder.start();
  $('#rec').classList.add('on');
  $('#recSub').textContent = '다시 누르면 저장돼요';
  recTimer = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $('#recLabel').textContent = `● 녹음 중 ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
};

// ---------- 회화 ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SR) document.body.classList.add('no-sr');
const talk = { chars: null, char: localStorage.character };
const sessionId = () => localStorage['session:' + talk.char] ??= crypto.randomUUID();
let recog;

async function loadTalk() {
  if (!talk.chars) {
    talk.chars = await api('characters');
    if (!talk.chars.some((c) => c.id === talk.char)) talk.char = talk.chars[0].id;
  }
  renderChips();
  const msgs = await api(`chat?session=${sessionId()}`);
  const c = talk.chars.find((x) => x.id === talk.char);
  $('#chatLog').replaceChildren(...(msgs.length ? [] : [h('div', { className: 'empty' },
    h('div', { textContent: `${c.emoji} ${c.name}에게 영어로 말을 걸어보세요.` }),
    h('div', { textContent: '모르는 단어는 길게 눌러 선택하면 바로 단어장에 넣을 수 있어요.' }))]));
  msgs.forEach((m) => bubble(m.role, m.content, false));
  scrollTo({ top: document.body.scrollHeight });
}
function renderChips() {
  $('#chars').replaceChildren(...talk.chars.map((c) => {
    const b = h('button', { className: 'chip', textContent: `${c.emoji} ${c.name}` });
    b.setAttribute('aria-pressed', c.id === talk.char);
    b.onclick = () => { talk.char = localStorage.character = c.id; loadTalk(); };
    return b;
  }));
  $('#charLine').textContent = talk.chars.find((c) => c.id === talk.char)?.tagline ?? '';
}
function bubble(role, text, scroll = true) {
  $('#chatLog .empty')?.remove();
  const el = h('div', { className: `msg ${role}`, textContent: text });
  if (role === 'assistant') el.onclick = () => getSelection().isCollapsed && speak(el.textContent);
  $('#chatLog').append(el);
  if (scroll) el.scrollIntoView({ block: 'end', behavior: 'smooth' });
  return el;
}
const listenAgain = () => { if ($('#handsFree').checked && SR) listen(); };
async function sendChat(text) {
  text = text.trim();
  if (!text) return;
  $('#chatInput').value = '';
  bubble('user', text);
  const pending = bubble('assistant', '…');
  pending.classList.add('typing');
  try {
    const { reply } = await post('chat', { session: sessionId(), character: talk.char, message: text });
    pending.textContent = reply;
    pending.classList.remove('typing');
    pending.scrollIntoView({ block: 'end', behavior: 'smooth' });
    $('#speak').checked ? speak(reply, listenAgain) : listenAgain();
  } catch { pending.remove(); }
}
function listen() {
  recog?.abort();
  let heard = '';
  recog = new SR();
  recog.lang = 'en-US'; // conversation is English-only
  recog.interimResults = true;
  recog.onresult = (e) => { heard = [...e.results].map((r) => r[0].transcript).join(''); $('#chatInput').value = heard; };
  recog.onend = () => { $('#mic').classList.remove('on'); recog = null; sendChat(heard); };
  recog.onerror = (e) => { if (e.error === 'not-allowed') toast('마이크/음성 인식 권한이 필요해요'); };
  $('#mic').classList.add('on');
  recog.start();
}
$('#mic').onclick = () => { window.speechSynthesis?.cancel(); recog ? recog.stop() : listen(); };
$('#composer').onsubmit = (e) => { e.preventDefault(); sendChat($('#chatInput').value); };
$('#chatInput').onkeydown = (e) => { if (e.key === 'Enter' && e.isComposing) e.preventDefault(); }; // finish Korean IME first
$('#newChat').onclick = () => {
  if (!$('#chatLog .msg')) return; // already a fresh conversation
  localStorage.removeItem('session:' + talk.char);
  loadTalk();
  toast('이전 대화는 "기록"에서 다시 볼 수 있어요');
};
$('#openHistory').onclick = renderHistory;
async function renderHistory() {
  const chats = await api('chats');
  const when = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  $('#historyList').replaceChildren(...(chats.length ? chats.map((c) => {
    const ch = talk.chars?.find((x) => x.id === c.character);
    const current = localStorage['session:' + c.character] === c.session;
    const del = delBtn(c.title || '이 대화', `chat?session=${c.session}`, async () => { if (current) await loadTalk(); await renderHistory(); });
    del.style.display = 'grid';
    const row = h('div', { className: 'item tappable', role: 'button' },
      h('span', { className: 'main' },
        h('b', { className: 'one-line', textContent: c.title || '(내용 없음)' }),
        h('small', { textContent: `${ch ? `${ch.emoji} ${ch.name}` : c.character} · ${when(c.last)} · ${c.n}개${current ? ' · 지금 대화' : ''}` })),
      del);
    row.onclick = () => {
      localStorage['session:' + c.character] = c.session;
      talk.char = localStorage.character = c.character;
      $('#historySheet').close();
      loadTalk();
    };
    return row;
  }) : [h('div', { className: 'empty', textContent: '아직 대화 기록이 없어요.' })]));
  if (!$('#historySheet').open) $('#historySheet').showModal();
}

// ---------- 단어장 ----------
const tabWords = () => (state.wordTab === 'ngsl' ? ngslWords() : myWords());
const visibleWords = () => {
  const q = $('#wordSearch').value.trim().toLowerCase(), k = state.known;
  return tabWords().filter((w) => (!k || (k === 'done') === w.known) && (!q || `${w.en} ${w.ko}`.toLowerCase().includes(q)));
};
async function toggleKnown(w) {
  w.known = !w.known;
  renderWords();
  try { await patch(`cards/${w.id}`, { known: w.known }); }
  catch { w.known = !w.known; renderWords(); }
}
function renderWords() {
  const all = tabWords(), matched = visibleWords(), q = $('#wordSearch').value.trim();
  const shown = matched.slice(0, state.wordLimit); // ponytail: paged render; 2800 rows at once lag on phones
  $$('#wordTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.wt === state.wordTab));
  $$('#knownTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.k === state.known));
  $('#wordCount').textContent = `${state.known || q ? `${matched.length}개 · ` : ''}외움 ${all.filter((w) => w.known).length} / ${all.length}`;
  $('#wordMore').hidden = matched.length <= shown.length;
  $('#wordMore').textContent = `더 보기 (${matched.length - shown.length}개 남음)`;
  $('#wordList').replaceChildren(...shown.map((w) => {
    const tick = h('button', { className: 'tick', role: 'checkbox', ariaLabel: `${w.en} 외웠어요` });
    tick.setAttribute('aria-checked', w.known);
    tick.onclick = (e) => { e.stopPropagation(); toggleKnown(w); };
    const row = h('div', { className: `item word tappable check${w.known ? ' done' : ''}`, title: '눌러서 뜻 고치기' }, tick,
      h('span', { className: 'main' }, h('b', { textContent: w.en }), w.ko && h('small', { textContent: w.ko })),
      speakBtn(w.en),
      delBtn(w.en, `cards/${w.id}`, loadCards));
    row.onclick = async () => {
      if (!getSelection().isCollapsed) return;
      const ko = prompt(`“${w.en}” 뜻`, w.ko);
      if (ko == null || ko.trim() === w.ko) return;
      await patch(`cards/${w.id}`, { ko });
      w.ko = ko.trim();
      renderWords();
    };
    return row;
  }));
  if (!shown.length) $('#wordList').replaceChildren(h('div', { className: 'empty', textContent: q ? '검색 결과가 없어요.'
    : state.known === 'done' && all.length ? '아직 외운 단어가 없어요. 단어 왼쪽 동그라미를 눌러 체크하세요.'
    : state.known === 'todo' && all.length ? '다 외웠어요 🎉'
    : state.wordTab === 'ngsl' ? 'NGSL 단어가 아직 없어요.'
    : '아직 단어가 없어요. 오른쪽 위 ＋단어를 누르거나, 문장·대화에서 모르는 단어를 길게 눌러 선택하세요.' }));
}
$('#wordSearch').oninput = () => { state.wordLimit = 200; renderWords(); };
$('#wordMore').onclick = () => { state.wordLimit += 300; renderWords(); };
$$('#wordTabs button').forEach((b) => b.onclick = () => { state.wordTab = b.dataset.wt; state.wordLimit = 200; renderWords(); scrollTo(0, 0); });
$$('#knownTabs button').forEach((b) => b.onclick = () => { state.known = localStorage.wordKnown = b.dataset.k; state.wordLimit = 200; renderWords(); });
$('#addWordBulk').onclick = async () => {
  const items = parseLines($('#wordBulk').value).map((x) => ({ ...x, kind: 'word' }));
  if (!items.length) return;
  await post('cards', items);
  $('#wordBulk').value = '';
  await loadCards();
  toast(`${items.length}개 추가됨`);
};
$('#exportAnki').onclick = () => {
  const clean = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');
  const tsv = visibleWords().map((w) => `${clean(w.en)}\t${clean(w.ko)}`).join('\n');
  h('a', { href: URL.createObjectURL(new Blob([tsv], { type: 'text/plain' })), download: `${state.wordTab === 'ngsl' ? 'ngsl' : 'words'}-${kst()}.txt` }).click();
};

// Quick add: header button, or select any text in a sentence / chat bubble.
let wordCtx = '', keepOpen = false;
function openWordSheet(word = '', context = '') {
  wordCtx = context;
  keepOpen = !word; // from the header button: stay open for the next word
  $('#wEn').value = word;
  $('#wKo').value = '';
  $('#wCtx').textContent = context ? `“${context.length > 140 ? context.slice(0, 140) + '…' : context}”` : '';
  $('#wordSheet').showModal();
  if (word) define(); else $('#wEn').focus();
}
async function define() {
  const word = $('#wEn').value.trim();
  if (!word) return;
  $('#wKo').placeholder = '뜻 찾는 중…';
  $('#wDefine').disabled = true;
  try {
    const { ko } = await post('define', { word, context: wordCtx });
    if (!$('#wKo').value && $('#wEn').value.trim() === word) $('#wKo').value = ko;
  } finally {
    $('#wKo').placeholder = '뜻 (비워두면 자동으로 찾아요)';
    $('#wDefine').disabled = false;
  }
}
$('#quickWord').onclick = () => openWordSheet();
$('#wDefine').onclick = define;
$('#wEn').onkeydown = (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  $('#wKo').focus();
  if (!$('#wKo').value) define();
};
$('#wordForm').onsubmit = async (e) => {
  e.preventDefault();
  const en = $('#wEn').value.trim();
  if (!en) return $('#wEn').focus();
  if (myWords().some((w) => w.en.toLowerCase() === en.toLowerCase())) return toast('이미 내 단어에 있어요');
  if (!$('#wKo').value.trim()) await define().catch(() => {});
  await post('cards', [{ kind: 'word', en, ko: $('#wKo').value.trim() }]);
  toast(`“${en}” 내 단어에 저장됨`);
  await loadCards();
  if (!keepOpen) return $('#wordSheet').close();
  $('#wEn').value = $('#wKo').value = $('#wCtx').textContent = wordCtx = '';
  $('#wEn').focus();
};

let selText = '', selCtx = '', pillTimer;
document.addEventListener('selectionchange', () => {
  const sel = getSelection(), text = sel.toString().trim().replace(/\s+/g, ' ');
  const node = sel.anchorNode?.parentElement;
  const ok = text && text.length <= 60 && node?.closest('main') && !node.closest('input, textarea') && !$('#wordSheet').open;
  clearTimeout(pillTimer);
  if (!ok) { pillTimer = setTimeout(() => $('#selPill').hidden = true, 300); return; }
  selText = text;
  selCtx = node.closest('.en, .msg, .pod-today a')?.textContent ?? '';
  $('#selPill').textContent = `＋ “${text.length > 22 ? text.slice(0, 22) + '…' : text}” 단어장에 추가`;
  $('#selPill').hidden = false;
});
// pointerdown, not click: act before the tap clears the selection
$('#selPill').onpointerdown = (e) => {
  e.preventDefault();
  $('#selPill').hidden = true;
  getSelection().removeAllRanges();
  openWordSheet(selText, selCtx);
};

// ---------- 팟캐스트 ----------
async function renderPodcast() {
  $('#podToday').replaceChildren(h('div', { className: 'card empty', textContent: '오늘의 에피소드 가져오는 중…' }));
  const [pods, feeds] = await Promise.all([api('podcasts'), api('feeds')]);
  const today = kst(), cur = pods.find((p) => p.date === today);
  const link = (p) => h('a', { href: p.url, target: '_blank', rel: 'noopener', textContent: p.title });
  const player = (p, big) => p.video_id
    ? big && h('iframe', { src: `https://www.youtube-nocookie.com/embed/${p.video_id}`, allow: 'encrypted-media; picture-in-picture', allowFullscreen: true, loading: 'lazy' })
    : h('audio', { controls: true, preload: 'none', src: p.url });

  if (cur) {
    const doneBtn = h('button', { className: 'btn wide' });
    const paint = () => doneBtn.textContent = isDone(today, 'podcast') ? '✓ 다 들었어요' : '다 들었으면 체크';
    doneBtn.onclick = async () => { await toggleCheck(today, 'podcast'); paint(); };
    paint();
    $('#podToday').replaceChildren(h('div', { className: 'card pod-today' }, h('small', { textContent: `오늘 · ${cur.feed}` }), link(cur), player(cur, true), doneBtn));
  } else {
    $('#podToday').replaceChildren(h('div', { className: 'card empty', textContent: '오늘 에피소드를 가져오지 못했어요. 아래 피드를 확인해주세요.' }));
  }
  const past = pods.filter((p) => p !== cur);
  $('#podHistoryTitle').hidden = !past.length;
  $('#podHistory').replaceChildren(...past.map((p) => h('div', { className: 'item pod-item' },
    h('span', { className: 'main' }, link(p), h('small', { textContent: `${p.date} · ${p.feed}` })),
    !p.video_id && player(p, false))));
  $('#feedList').replaceChildren(...feeds.map((f) => {
    const b = delBtn(f.title, `feeds/${f.id}`, renderPodcast);
    b.style.display = 'grid'; // feeds are few; always show delete
    return h('div', { className: 'item' }, h('span', { className: 'main' }, h('b', { textContent: f.title }), h('small', { className: 'one-line', textContent: f.url })), b);
  }));
}
$('#feedForm').onsubmit = async (e) => {
  e.preventDefault();
  const url = $('#feedInput').value.trim(), btn = $('#feedForm button');
  if (!url) return;
  btn.disabled = true;
  try { await post('feeds', { url }); $('#feedInput').value = ''; toast('피드 추가됨'); await renderPodcast(); }
  finally { btn.disabled = false; }
};

// ---------- 알림 ----------
const cacheAlarms = () => window.caches?.open('routine')
  .then((c) => c.put('/alarms.json', new Response(JSON.stringify(state.steps)))).catch(() => {});
let saveTimer;
function saveAlarms() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    state.steps = await put('alarms', state.steps.map(({ id, time, on }) => ({ id, time, on })));
    cacheAlarms();
    renderToday();
    toast('알림 시간 저장됨');
  }, 500);
}
function renderAlarms() {
  $('#alarmList').replaceChildren(...state.steps.map((s) => {
    const time = h('input', { type: 'time', value: s.time });
    const sw = h('input', { type: 'checkbox', className: 'switch', checked: s.on, ariaLabel: `${s.title} 알림` });
    time.onchange = () => { if (time.value) { s.time = time.value; saveAlarms(); } };
    sw.onchange = () => { s.on = sw.checked; saveAlarms(); };
    return h('div', { className: 'item' }, h('span', { className: 'main' }, h('b', { textContent: s.title }), h('small', { textContent: DAYS[s.days] })), time, sw);
  }));
  renderPushStatus();
}
async function renderPushStatus() {
  const box = $('#pushStatus');
  const iosBrowser = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    box.replaceChildren(
      h('b', { textContent: iosBrowser ? '홈 화면에 추가하면 알림을 받을 수 있어요' : '이 브라우저는 알림을 지원하지 않아요' }),
      iosBrowser && h('small', { className: 'muted', style: 'display:block;margin-top:4px', textContent: 'Safari 아래 공유 버튼 → "홈 화면에 추가" → 홈 화면의 "영어 루틴" 앱으로 열고 여기서 알림을 켜주세요.' }));
    return;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    const test = h('button', { className: 'btn', textContent: '테스트 알림' });
    test.onclick = async () => { await post('pushtest', {}); toast('보냈어요. 잠시 후 알림이 와요'); };
    box.replaceChildren(h('div', { className: 'row' }, h('span', { className: 'main' }, h('b', { textContent: '알림 켜짐 ✓' }), h('small', { className: 'muted', textContent: '켜둔 시간에 이 기기로 알려드려요' })), test));
  } else {
    const on = h('button', { className: 'btn primary wide', textContent: '이 기기에서 알림 켜기' });
    on.onclick = enablePush;
    box.replaceChildren(h('b', { textContent: '알림이 꺼져 있어요' }), on);
  }
}
async function enablePush() {
  if (await Notification.requestPermission() !== 'granted') return toast('알림 권한이 거부됐어요. 설정에서 허용해주세요');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('vapid');
  const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  await post('push', { endpoint: sub.endpoint });
  await cacheAlarms();
  toast('알림이 켜졌어요');
  renderPushStatus();
}

// ---------- boot ----------
(async () => {
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
  const [cards, recordings, checks, steps] = await Promise.all([api('cards'), api('recordings'), api('checks'), api('alarms')]);
  Object.assign(state, { cards, recordings, steps, checks: new Set(checks.map((c) => `${c.date}|${c.step}`)) });
  state.range = dayMatches('weekend', dowOf(kst())) ? 4 : 0;
  state.day = Math.max(1, maxDay());
  cacheAlarms();
  renderDay();
  renderWords();
  renderToday();
  showTab(location.hash.slice(1));
  // Keep the server's push list in sync with this device (re-adds it if KV lost it).
  const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
  if (sub) post('push', { endpoint: sub.endpoint }).catch(() => {});
})();
