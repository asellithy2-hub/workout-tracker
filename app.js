import { days, nutrition, progress, redFlags, sleep, steps, weeks } from './data.js?v=3';

const CFG = window.WT_CONFIG;
const KEY_ENTRIES = 'wt.entries.v1';
const KEY_AUTH = 'wt.auth.v1';
const KEY_QUEUE = 'wt.queue.v1';
const KEY_TAB = 'wt.tab.v1';

/* ---------------- helpers ---------------- */
const $ = (sel) => document.querySelector(sel);
const ar = (n) => Number(n).toLocaleString('ar-EG');
const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtLong = (k) => new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseKey(k));
const fmtShort = (k) => new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(parseKey(k));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sessionById = (id) => days.find((d) => d.id === id) || days[0];
const suggestSession = () => ({ 6: 'A', 1: 'B', 3: 'C' }[new Date().getDay()] || 'D');

function load(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

/* ---------------- state ---------------- */
const state = {
  tab: load(KEY_TAB, 'today'),
  session: suggestSession(),
  open: null,
  planOpen: { rule: true },
  entries: load(KEY_ENTRIES, {}),
  queue: new Set(load(KEY_QUEUE, [])),
  auth: load(KEY_AUTH, null),
  sync: 'idle',
  timer: { left: 0, running: false, total: 60 },
  logLimit: 60
};

const ekey = (day, session) => `${day}|${session}`;
const entryFor = (day, session) => state.entries[ekey(day, session)] || null;

function persistEntries() { save(KEY_ENTRIES, state.entries); }
function persistQueue() { save(KEY_QUEUE, [...state.queue]); }

function counts(day, marks) {
  let done = 0, skip = 0;
  sessionById(day).moves.forEach((m) => {
    const v = marks && marks[m.id];
    if (v === 'done') done += 1;
    if (v === 'skip') skip += 1;
  });
  return { done, skip, total: sessionById(day).moves.length };
}

/* ---------------- supabase client (REST) ---------------- */
const authUrl = (path) => `${CFG.url}/auth/v1/${path}`;
const restUrl = (q) => `${CFG.url}/rest/v1/${CFG.table}${q ? '?' + q : ''}`;

function authHeaders() {
  return { apikey: CFG.key, Authorization: `Bearer ${state.auth.access_token}`, 'Content-Type': 'application/json' };
}

async function signIn(email, password) {
  const res = await fetch(authUrl('token?grant_type=password'), {
    method: 'POST',
    headers: { apikey: CFG.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || 'بيانات الدخول مش مظبوطة');
  setAuth(data);
  return data;
}

function setAuth(data) {
  state.auth = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600) - 30,
    email: (data.user && data.user.email) || (state.auth && state.auth.email) || ''
  };
  save(KEY_AUTH, state.auth);
}

async function refreshAuth() {
  if (!state.auth || !state.auth.refresh_token) throw new Error('no session');
  const res = await fetch(authUrl('token?grant_type=refresh_token'), {
    method: 'POST',
    headers: { apikey: CFG.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: state.auth.refresh_token })
  });
  if (!res.ok) throw new Error('expired');
  setAuth(await res.json());
}

async function token() {
  if (!state.auth) throw new Error('no session');
  if (state.auth.expires_at - 20 < Math.floor(Date.now() / 1000)) await refreshAuth();
  return state.auth.access_token;
}

function signOut() {
  state.auth = null;
  localStorage.removeItem(KEY_AUTH);
  $('#app').hidden = true;
  $('#gate').hidden = false;
}

/* ---------------- sync ---------------- */
let syncTimer = null;
let syncing = false;

function setSync(status) {
  state.sync = status;
  renderSyncChip();
}

function renderSyncChip() {
  const chip = $('#syncChip');
  if (!chip) return;
  const map = {
    ok: ['ok', 'متزامن'], saving: ['busy', 'بيتحفظ'], idle: ['busy', '…'],
    offline: ['off', 'أوفلاين'], error: ['off', 'مش متزامن'], local: ['busy', 'محلي']
  };
  const [cls, text] = map[state.sync] || map.idle;
  chip.className = 'chip ' + cls;
  $('#syncText').textContent = text;
}

function rowFor(entry) {
  const c = counts(entry.session, entry.marks);
  return {
    day: entry.day, sess: entry.session, marks: entry.marks || {},
    note: entry.note || '', done: c.done, skip: c.skip, total: c.total,
    deleted: !!entry.deleted, updated_at: entry.updated_at || new Date().toISOString()
  };
}

async function pushEntry(key) {
  const entry = state.entries[key];
  if (!entry) return;
  const t = await token();
  const res = await fetch(restUrl('on_conflict=user_id,day,sess'), {
    method: 'POST',
    headers: { ...authHeaders(), Authorization: `Bearer ${t}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([rowFor(entry)])
  });
  if (!res.ok) throw new Error('push failed ' + res.status);
  state.queue.delete(key);
  persistQueue();
}

async function pullAll() {
  const t = await token();
  const res = await fetch(restUrl('select=day,sess,marks,note,deleted,updated_at&order=day.desc&limit=3000'), {
    headers: { apikey: CFG.key, Authorization: `Bearer ${t}` }
  });
  if (!res.ok) throw new Error('pull failed ' + res.status);
  const rows = await res.json();
  let changed = false;
  rows.forEach((r) => {
    const key = ekey(r.day, r.sess);
    const local = state.entries[key];
    if (!local || (r.updated_at || '') > (local.updated_at || '')) {
      state.entries[key] = {
        day: r.day, session: r.sess, marks: r.marks || {}, note: r.note || '',
        deleted: !!r.deleted, updated_at: r.updated_at
      };
      changed = true;
    }
  });
  if (changed) persistEntries();
}

async function flush() {
  if (syncing) return;
  if (!navigator.onLine) { setSync('offline'); return; }
  if (!state.auth) { setSync('local'); return; }
  syncing = true;
  try {
    setSync('saving');
    await pullAll();
    for (const key of [...state.queue]) await pushEntry(key);
    setSync('ok');
    if (state.tab === 'log' || state.tab === 'today') render();
  } catch (err) {
    setSync(err && /expired|no session/.test(err.message) ? 'error' : 'offline');
    if (err && /expired|no session/.test(err.message)) signOut();
  } finally {
    syncing = false;
  }
}

function scheduleSync(delay = 700) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flush, delay);
}

function touchEntry(day, session) {
  const key = ekey(day, session);
  const now = new Date().toISOString();
  const prev = state.entries[key] || { day, session, marks: {}, note: '', deleted: false };
  state.entries[key] = { ...prev, updated_at: now };
  persistEntries();
  state.queue.add(key);
  persistQueue();
  scheduleSync();
}

function setMark(day, session, moveId, value) {
  const key = ekey(day, session);
  const prev = state.entries[key] || { day, session, marks: {}, note: '', deleted: false };
  const marks = { ...(prev.marks || {}) };
  if (marks[moveId] === value) delete marks[moveId];
  else marks[moveId] = value;
  state.entries[key] = { ...prev, marks, deleted: false, updated_at: new Date().toISOString() };
  persistEntries();
  state.queue.add(key);
  persistQueue();
  scheduleSync();
}

function setNote(day, session, note) {
  const key = ekey(day, session);
  const prev = state.entries[key] || { day, session, marks: {}, note: '', deleted: false };
  state.entries[key] = { ...prev, note, updated_at: new Date().toISOString() };
  persistEntries();
  state.queue.add(key);
  persistQueue();
  scheduleSync(1200);
}

function deleteDay(day, session) {
  const key = ekey(day, session);
  const prev = state.entries[key];
  if (!prev) return;
  state.entries[key] = { ...prev, deleted: true, updated_at: new Date().toISOString() };
  persistEntries();
  state.queue.add(key);
  persistQueue();
  scheduleSync(200);
  toast('اتمسح من السجل');
}

/* ---------------- timer ---------------- */
let timerHandle = null;

function startTimer(seconds = 60) {
  state.timer = { left: seconds, total: seconds, running: true };
  clearInterval(timerHandle);
  timerHandle = setInterval(() => {
    state.timer.left -= 1;
    if (state.timer.left <= 0) {
      clearInterval(timerHandle);
      state.timer.running = false;
      state.timer.left = 0;
      renderTimer();
      toast('خلص وقت الراحة، كمّل التمرين');
      try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (e) {}
      return;
    }
    renderTimer();
  }, 1000);
  renderTimer();
}

function stopTimer() {
  clearInterval(timerHandle);
  state.timer.running = false;
  state.timer.left = 0;
  renderTimer();
}

function renderTimer() {
  const bar = $('#timerbar');
  if (!bar) return;
  const t = state.timer;
  if (!t.running && t.left === 0) { bar.hidden = true; return; }
  bar.hidden = false;
  const m = Math.floor(t.left / 60), s = t.left % 60;
  bar.innerHTML = `<span class="t">${m}:${pad(s)}</span><span class="lbl">وقت الراحة</span>
    <button class="tbtn" data-act="timer-add">+٣٠ ث</button>
    <button class="tbtn" data-act="timer-stop">إيقاف</button>`;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(el._h);
  el._h = setTimeout(() => { el.hidden = true; }, 2400);
}

/* ---------------- views ---------------- */
function liveEntries() {
  return Object.values(state.entries).filter((e) => !e.deleted && (e.marks && Object.keys(e.marks).length || e.note));
}

function weekStart(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const diff = (x.getDay() + 1) % 7; // Saturday = 0
  x.setDate(x.getDate() - diff);
  return x;
}

function stats() {
  const list = liveEntries();
  const sessions = list.filter((e) => e.session !== 'D');
  const ws = weekStart(new Date());
  const weekSessions = sessions.filter((e) => parseKey(e.day) >= ws).length;
  const pcts = list.map((e) => { const c = counts(e.session, e.marks); return c.total ? c.done / c.total : 0; });
  const avg = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 100) : 0;
  return { total: list.length, sessions: sessions.length, weekSessions, avg };
}

function ring(pct) {
  const r = 27, c = 2 * Math.PI * r;
  return `<div class="ring"><svg width="64" height="64" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="${r}" fill="none" stroke="#22344b" stroke-width="6"/>
    <circle cx="32" cy="32" r="${r}" fill="none" stroke="#22c55e" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c - (c * pct) / 100}"/></svg><b>${ar(pct)}٪</b></div>`;
}

function moveHtml(move, mark, open) {
  const cls = mark === 'done' ? ' done' : mark === 'skip' ? ' skip' : '';
  const icon = mark === 'done' ? '✓' : mark === 'skip' ? '—' : '';
  const body = open ? `<div class="move-body">
      <ol class="steps">${move.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      ${move.tip ? `<p class="tip">${esc(move.tip)}</p>` : ''}
      <p class="vidsrc">الفيديو: ${esc(move.video.src)} · ${esc(move.video.title)}</p>
      <div class="marks">
        <button class="mbtn ${mark === 'done' ? 'on-done' : ''}" data-act="mark" data-move="${move.id}" data-val="done">عملته</button>
        <button class="mbtn ${mark === 'skip' ? 'on-skip' : ''}" data-act="mark" data-move="${move.id}" data-val="skip">ماعدتهوش</button>
      </div>
      <div class="marks"><button class="mbtn" data-act="rest">راحة ٦٠ ثانية</button></div>
    </div>` : '';
  return `<div class="move${cls}">
    <div class="move-row">
      <button class="move-head" data-act="toggle" data-move="${move.id}" aria-expanded="${open}">
        <span class="move-state">${icon}</span>
        <span class="move-name">${esc(move.name)}</span>
        <span class="move-val">${esc(move.value)}</span>
      </button>
      <button class="playbtn" data-act="video" data-move="${move.id}" aria-label="شوف الحركة">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg> شوف الحركة
      </button>
    </div>${body}</div>`;
}

function viewToday() {
  const day = dateKey();
  const sess = sessionById(state.session);
  const entry = entryFor(day, state.session);
  const marks = entry && !entry.deleted ? entry.marks || {} : {};
  const note = entry && !entry.deleted ? entry.note || '' : '';
  const c = counts(state.session, marks);
  const pct = Math.round((c.done / c.total) * 100);
  const st = stats();
  const suggested = suggestSession();
  const isSuggested = state.session === suggested;

  return `
  <section class="card hero">
    <div class="hero-top">
      <div>
        <h2>${esc(sess.label)} · ${esc(sess.title)}</h2>
        <p class="sub">${fmtLong(day)}</p>
      </div>
      ${ring(pct)}
    </div>
    <div class="chips">
      ${days.map((d) => `<button class="schip ${d.id === state.session ? 'on' : ''}" data-act="session" data-id="${d.id}">${d.id === 'D' ? 'روتين' : d.label.replace('الجلسة ', 'جلسة ')}</button>`).join('')}
    </div>
    <div class="bar"><span style="width:${pct}%"></span></div>
    <div class="hero-foot"><span>خلصت ${ar(c.done)} من ${ar(c.total)}${c.skip ? ` · ${ar(c.skip)} ماعدتهوش` : ''}</span><span>${isSuggested ? 'جلسة النهاردة' : 'جلسة مختارة'}</span></div>
    <p class="hero-note">${esc(sess.note)}</p>
  </section>

  <div class="stats">
    <div class="stat"><div class="k">جلسات الأسبوع</div><div class="v">${ar(st.weekSessions)} <small>/ ٣</small></div></div>
    <div class="stat"><div class="k">أيام مسجلة</div><div class="v">${ar(st.total)}</div></div>
    <div class="stat"><div class="k">متوسط الإنجاز</div><div class="v">${ar(st.avg)}<small>٪</small></div></div>
  </div>

  <section class="sect">
    <div class="sect-h"><h3>تمارين ${esc(sess.label)}</h3><span>دوس على أي تمرين تشوف الصور والخطوات</span></div>
    <div class="card">${sess.moves.map((m) => moveHtml(m, marks[m.id], state.open === m.id)).join('')}</div>
  </section>

  <section class="card notes">
    <label for="noteBox">ملاحظات النهاردة</label>
    <textarea id="noteBox" placeholder="مثال: ضهري كان أحسن، الدفع على الحيطة بقى أسهل…">${esc(note)}</textarea>
    <div class="row-btns">
      ${entry && !entry.deleted ? '<button class="btn ghost" data-act="del">امسح تسجيل اليوم</button>' : '<button class="btn ghost" data-act="rest">ابدأ مؤقت الراحة</button>'}
      <button class="btn primary" data-act="export">تصدير البيانات</button>
    </div>
    <p class="hero-note">اللي بتعلّمه بيتحفظ لوحده على الجهاز، وبيتزامن مع التطبيق على اللابتوب أول ما يكون فيه نت.</p>
  </section>`;
}

function viewLog() {
  const list = Object.values(state.entries).filter((e) => !e.deleted)
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const st = stats();
  const weeksBack = [];
  const base = weekStart(new Date());
  for (let i = 7; i >= 0; i--) {
    const start = new Date(base); start.setDate(start.getDate() - i * 7);
    const end = new Date(start); end.setDate(end.getDate() + 7);
    const n = list.filter((e) => e.session !== 'D' && parseKey(e.day) >= start && parseKey(e.day) < end).length;
    weeksBack.push({ start, n });
  }
  const maxN = Math.max(3, ...weeksBack.map((w) => w.n));

  return `
  <div class="stats">
    <div class="stat"><div class="k">جلسات مسجلة</div><div class="v">${ar(st.sessions)}</div></div>
    <div class="stat"><div class="k">أيام مسجلة</div><div class="v">${ar(st.total)}</div></div>
    <div class="stat"><div class="k">متوسط الإنجاز</div><div class="v">${ar(st.avg)}<small>٪</small></div></div>
  </div>

  <section class="sect">
    <div class="sect-h"><h3>آخر ٨ أسابيع</h3><span>عدد الجلسات في الأسبوع</span></div>
    <div class="card">
      <div class="bars">
        ${weeksBack.map((w) => `<div class="bcol"><em>${ar(w.n)}</em><i class="${w.n ? '' : 'zero'}" style="height:${Math.round((w.n / maxN) * 100)}%"></i><b>${fmtShort(dateKey(w.start))}</b></div>`).join('')}
      </div>
    </div>
  </section>

  <section class="sect">
    <div class="sect-h"><h3>السجل</h3><span>${ar(list.length)} يوم</span></div>
    <div class="card">
      ${list.length === 0 ? '<p class="hero-note">لسه مفيش أيام مسجلة. علّم تمرين واحد من تاب «النهاردة» وهيظهر هنا.</p>' : list.slice(0, state.logLimit).map((e) => {
        const c = counts(e.session, e.marks);
        const pct = Math.round((c.done / c.total) * 100);
        return `<div class="log-row">
          <div class="log-when"><b>${fmtLong(e.day)}</b><span>${esc(sessionById(e.session).label)} · ${ar(c.done)} من ${ar(c.total)}${e.note ? ' · ' + esc(e.note.slice(0, 40)) : ''}</span></div>
          <span class="log-pct">${ar(pct)}٪</span>
          <button class="log-del" data-act="del" data-day="${e.day}" data-session="${e.session}" aria-label="امسح">✕</button>
        </div>`;
      }).join('')}
    </div>
  </section>`;
}

function acc(id, title, body, count) {
  const open = !!state.planOpen[id];
  return `<div class="acc">
    <button class="acc-h" data-act="acc" data-id="${id}" aria-expanded="${open}">
      <span class="t">${esc(title)}</span>${count ? `<span class="c">${esc(count)}</span>` : ''}<span class="x">${open ? '−' : '+'}</span>
    </button>
    ${open ? `<div class="acc-b">${body}</div>` : ''}</div>`;
}

const ul = (items) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
const kvRows = (rows) => rows.map((r) => `<div class="kv"><b>${esc(r[0])}</b><span>${esc(r[1])}</span></div>`).join('');

function viewPlan() {
  const sessionCards = days.map((d) => `<div class="card" style="margin-bottom:9px">
      <div class="sect-h" style="margin-bottom:6px"><h3>${esc(d.label)} · ${esc(d.title)}</h3><span>${ar(d.moves.length)} حركة</span></div>
      <p class="hero-note" style="margin-top:0">${esc(d.note)}</p>
      ${kvRows(d.moves.map((m) => [m.name, m.value]))}
      <div class="row-btns"><button class="btn ghost" data-act="open-session" data-id="${d.id}">افتح الجلسة وعلّم تمرينك</button></div>
    </div>`).join('');

  return `
  <section class="sect" style="margin-top:0">
    <div class="sect-h"><h3>خطتك في البيت</h3><span>٤ أسابيع · ٣ جلسات في الأسبوع</span></div>
    ${acc('rule', 'القاعدة اللي الخطة مبنية عليها',
      `<p>مفيش تمرين بينسف دهون الكرش أو الجوانب أو الصدر لوحده. اللي بينزّل الوزن هو إنك تاخد سعرات أقل من اللي جسمك بيحرقه، والتمرين بيعمل حاجتين: بيحافظ على عضلاتك وانت بتنزل، وبيقوّي ضهرك ووسطك عشان القعدة الطويلة ما تأذيكش.</p>
       ${ul(['ابدأ خفيف. أول أسبوع هدفك تتعلم الحركة صح، مش تخلص العدد.', 'التمرين ما يوجعش. شدّ عضلي خفيف ماشي، ألم حادّ لأ.', 'تنفّس طبيعي طول التمرين، وما تكتمش نفسك.', 'سيب يوم راحة على الأقل بين كل جلسة واللي بعدها.', 'اشرب مياه قبل وأثناء وبعد التمرين.'])}
       <p>الترتيب في الأسبوع: أ، يوم راحة، ب، يوم راحة، ج، وبعدها يومين راحة. مثلًا السبت أ، الاتنين ب، الأربعاء ج.</p>
       <p>ألم أسفل الضهر المزمن مش سبب إنك تبطّل حركة. دليل منظمة الصحة العالمية بيعتبر برنامج تمارين منظم توصية للبالغين اللي عندهم ألم أسفل ضهر مزمن، بدرجة يقين منخفضة في الأدلة. اسأل دكتورك لو عندك شك.</p>
       <p><a href="https://www.ncbi.nlm.nih.gov/sites/books/NBK599213/" target="_blank" rel="noopener">دليل منظمة الصحة العالمية لألم أسفل الضهر المزمن ↗</a></p>`)}

    ${acc('timing', 'امتى تتمارن',
      `<p>القاعدة واحدة للجلسات كلها:</p>
       ${kvRows([
         ['بعد وجبة كاملة', 'استنى ٢ لـ ٣ ساعات قبل التمرين.'],
         ['بعد حاجة خفيفة', 'نص ساعة لساعة كفاية.'],
         ['على معدة مليانة', 'ممنوع. هيتعبك وهتحس بثقل وغازات.'],
         ['وإنت جعان', 'ممنوع كمان. ساندوتش خفيف أو تمر وحليب قبلها بنص ساعة.'],
         ['أحسن معاد', 'العصر بين ٤ و ٦، قبل العشا، وجسمك ساعتها في أحسن حالاته.'],
         ['قبل النوم', 'مفيش تمرين قبل النوم بأقل من ٣ ساعات.'],
         ['بديل الصبح', 'بعد ساعة من الصحيان، وبعد فطار خفيف بساعة.'],
         ['بعد التمرين', 'بروتين في أول ساعتين: بيض، زبادي، فراخ، أو جبنة قريش.'],
         ['الروتين اليومي', 'مفيش قيد أكل. ينفع في أي وقت، وقبل النوم مناسب.'],
         ['المشي', '١٠ دقايق بعد كل أكل. أسهل حاجة في الخطة وبتفرق.']
       ])}
       <p>لو نهارك مش منظم، أهم حاجة إنك تتمرن في نفس الميعاد كل مرة. الجسم بيتعوّد على الميعاد، والنوم بيظبط معاه.</p>`)}

    ${acc('sessions', 'الجلسات الثلاث + الروتين اليومي', sessionCards, '٤')}
    ${acc('focus', 'إزاي الحركات دي بتغطي جسمك',
      `<p>البرنامج اتقلّل لـ ٩ حركات أساسية بس، كل واحدة ليها فيديو موثوق بيتوضّح الحركة صح. مفيش حركة من غير فيديو.</p>
       ${kvRows([
         ['دفع', 'دفع من الحيطة — صدر وكتف وترايسبس.'],
         ['رجلين', 'سكوات، وقعود وقيام من الكرسي — فخذ ومؤخرة وركب.'],
         ['ضهر ومؤخرة', 'جسر المؤخرة، وذراع ورجل معاكسين — أسفل الضهر والوسط.'],
         ['وسط/كور', 'بلانك على الرُكب — شد الوسط وحماية الضهر.'],
         ['قوام وكتاف', 'ملاك على الحيطة، وتمدد الصدر، وسحب الرقبة — تقوّس الكتاف والرقبة من القعدة الطويلة.']
       ])}
       <p>اللي بينزّل الدهون من الكرش والصدر والجوانب هو الأكل والمشي، والحركات دي بتبني العضلة وبتظبّط القوام.</p>`)}

    ${acc('weeks', 'الأسبوع بأسبوع', kvRows(weeks.map((w) => [w.name, w.detail + ' — ' + w.value])))}
    ${acc('food', 'الأكل: من غير حرمان ومن غير دايت قاسي',
      ul(nutrition) + `<p>البروتين هو اللي بيحافظ على عضلاتك وانت بتنزل: من ١.٤ لـ ١.٦ جرام لكل كيلو من وزنك في اليوم. لو مش عارف وزنك، ابدأ بقاعدة كف الإيد في كل وجبة.</p>`)}
    ${acc('sleep', 'النوم جزء من الخطة', ul(sleep))}
    ${acc('steps', 'امشي أكتر من غير ما تحس', ul(steps))}
    ${acc('progress', 'إزاي تعرف إنك ماشي صح', ul(progress))}

    <div class="warn">
      <h4>وقّف وروح لدكتور فورًا</h4>
      <ul>${redFlags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
    </div>

    ${acc('chest', 'كلمة أمانة: دهون الصدر',
      `<p>دهون الصدر بتقل مع نزول الدهون من الجسم كله، والتمارين بتشد شكل الصدر مش بتنزّل دهون من مكانه. لو فيه كتلة صلبة، أو ألم، أو كبر واضح في ناحية واحدة، اعرض نفسك على دكتور. في حالات كتير بتكون حالة اسمها التثدي الرجالي وليها علاج.</p>`)}

    ${acc('sources', 'مصادر الفيديوهات',
      `<p>كل حركة في التطبيق ليها فيديو من جهة موثوقة، واتأكدنا إنه بيوضّح نفس الحركة:</p>
       ${ul([
         'NHS — standing press-up.',
         'NHS Ayrshire & Arran — sit to stand.',
         'Nuffield Health — squat، hip bridge، plank.',
         'Hinge Health — bird dog.',
         'Harris Health System — wall angels.',
         'Potomac Valley Orthopaedic — chin tuck.',
         'Physical Therapy HEP — doorway chest stretch.'
       ])}
       <p>الخطة دي معلومات عامة، مش تشخيص ولا علاج لحالة معينة. لو ألم ضهرك قوي أو مستمر أكتر من أسبوعين أو بيمنعك من الحركة، ابدأ بزيارة دكتور أو أخصائي علاج طبيعي.</p>`)}
  </section>`;
}

/* ---------------- render ---------------- */
function render() {
  const view = $('#view');
  if (state.tab === 'log') view.innerHTML = viewLog();
  else if (state.tab === 'plan') view.innerHTML = viewPlan();
  else view.innerHTML = viewToday();
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === state.tab));
  $('#topDate').textContent = fmtLong(dateKey());
  renderSyncChip();
}

/* ---------------- export ---------------- */
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

function exportRows() {
  return Object.values(state.entries).filter((e) => !e.deleted)
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map((e) => {
      const c = counts(e.session, e.marks);
      const done = sessionById(e.session).moves.filter((m) => e.marks && e.marks[m.id] === 'done').map((m) => m.name);
      const skipped = sessionById(e.session).moves.filter((m) => e.marks && e.marks[m.id] === 'skip').map((m) => m.name);
      return { day: e.day, session: e.session, session_label: sessionById(e.session).label, done_count: c.done, skip_count: c.skip, total: c.total, note: e.note || '', done_moves: done, skipped_moves: skipped };
    });
}

function exportJSON() {
  const payload = { app: 'تماريني', exported_at: new Date().toISOString(), days: exportRows() };
  download(`workout-backup-${dateKey()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  closeSheet();
  toast('اتحمّل ملف JSON');
}

function exportCSV() {
  const rows = exportRows();
  const head = ['التاريخ', 'الجلسة', 'التمارين اللي عملتها', 'التمارين اللي ماعدتهاش', 'الإجمالي', 'ملاحظات'];
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [head.map(cell).join(',')].concat(rows.map((r) => [r.day, r.session_label, `${r.done_count}/${r.total}`, r.skip_count, r.total, r.note].map(cell).join(',')));
  download(`workout-log-${dateKey()}.csv`, '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  closeSheet();
  toast('اتحمّل ملف CSV');
}

function openVideo(moveId) {
  const day = sessionById(state.session);
  const move = day.moves.find((m) => m.id === moveId) || days.flatMap((d) => d.moves).find((m) => m.id === moveId);
  if (!move || !move.video) return;
  const v = move.video;
  const sheet = $('#sheet');
  sheet.hidden = false;
  sheet.innerHTML = `<div class="sheet-in video-sheet">
    <div class="video-frame"><iframe src="https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0&playsinline=1" title="${esc(v.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>
    <h3>${esc(move.name)}</h3>
    <p class="vidsrc">${esc(v.src)} · ${esc(v.title)}</p>
    <button class="btn ghost" data-act="close-sheet">قفل الفيديو</button>
  </div>`;
}

function openSheet() {
  const sheet = $('#sheet');
  sheet.hidden = false;
  sheet.innerHTML = `<div class="sheet-in">
    <h3>تصدير البيانات</h3>
    <p>ملف فيه كل الأيام اللي سجلتها — تقدر تحتفظ بيه أو تفتحه في إكسل.</p>
    <button class="btn primary" data-act="exp-json">تنزيل نسخة JSON (كل التفاصيل)</button>
    <button class="btn ghost" data-act="exp-csv">تنزيل جدول CSV (يفتح في إكسل)</button>
    <button class="btn ghost" data-act="close-sheet">إلغاء</button>
    <p style="margin-top:14px;text-align:center"><a href="#" data-act="logout" style="color:#8b9db8;font-size:12px">تسجيل الخروج من ${esc((state.auth && state.auth.email) || '')}</a></p>
  </div>`;
}

function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; }

/* ---------------- events ---------------- */
function bindEvents() {
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    state.tab = tab.dataset.tab;
    save(KEY_TAB, state.tab);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'session') { state.session = el.dataset.id; state.open = null; render(); }
    else if (act === 'toggle') { state.open = state.open === el.dataset.move ? null : el.dataset.move; render(); }
    else if (act === 'mark') { setMark(dateKey(), state.session, el.dataset.move, el.dataset.val); render(); }
    else if (act === 'rest') { startTimer(60); }
    else if (act === 'timer-add') { state.timer.left += 30; state.timer.total += 30; renderTimer(); }
    else if (act === 'timer-stop') { stopTimer(); }
    else if (act === 'del') {
      const day = el.dataset.day || dateKey();
      const session = el.dataset.session || state.session;
      if (confirm('تمسح تسجيل اليوم ده؟')) { deleteDay(day, session); render(); }
    }
    else if (act === 'acc') { state.planOpen[el.dataset.id] = !state.planOpen[el.dataset.id]; render(); }
    else if (act === 'open-session') { state.session = el.dataset.id; state.tab = 'today'; save(KEY_TAB, 'today'); render(); window.scrollTo({ top: 0 }); }
    else if (act === 'video') { openVideo(el.dataset.move); }
    else if (act === 'export') { openSheet(); }
    else if (act === 'exp-json') { exportJSON(); }
    else if (act === 'exp-csv') { exportCSV(); }
    else if (act === 'close-sheet') { closeSheet(); }
    else if (act === 'logout') { e.preventDefault(); closeSheet(); if (confirm('تسجيل الخروج؟ البيانات المحفوظة على الجهاز هتفضل موجودة.')) signOut(); }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'noteBox') setNote(dateKey(), state.session, e.target.value);
  });

  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

  window.addEventListener('online', () => { setSync('saving'); flush(); });
  window.addEventListener('offline', () => setSync('offline'));

  const form = $('#loginForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#loginBtn');
    const err = $('#loginErr');
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'بيتم الدخول…';
    try {
      await signIn($('#email').value.trim(), $('#pass').value);
      showApp();
    } catch (ex) {
      err.textContent = ex.message || 'مش عارف أدخل، جرّب تاني';
      err.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'تسجيل الدخول';
    }
  });
}

/* ---------------- boot ---------------- */
function showApp() {
  $('#gate').hidden = true;
  $('#app').hidden = false;
  render();
  if (navigator.onLine) flush(); else setSync('offline');
}

function boot() {
  bindEvents();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (state.auth) showApp();
  else { $('#gate').hidden = false; $('#app').hidden = true; }
}

boot();
