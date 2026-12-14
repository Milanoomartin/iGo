import { IGO_CONFIG } from './config.js';
import { createBackend } from './backend.js';
import * as G from './gen.js';
import {
  $, h, setKids, openSheet, alertBox, confirmBox, notify, confetti, seg, toggle, stepper, onLongPress,
  relTime, fmtDate, fmtDur, copyText,
} from './ui.js';

import { IGO_VERSION as VERSION } from './version.js';
const GIF = 'assets/loading-dice.gif';
const PRESETS = [
  { key: 'tycoon-cheer', src: 'assets/icons/tycoon-cheer.webp' },
  { key: 'tycoon-scheme', src: 'assets/icons/tycoon-scheme.webp' },
];
const DEFAULT_AVG = 75; // seconds per app until real timings exist
const ACTIVE = ['queued', 'signing'];

// ── Preferences (this device) ───────────────────────────────────
const PREF_KEY = 'igo_prefs_v1';
const prefs = Object.assign({
  autoOpen: false,
  bundlePrefix: IGO_CONFIG.bundlePrefix,
  bundleBase: IGO_CONFIG.bundleBase,
  nameBase: IGO_CONFIG.nameBase,
  customIcons: [],
  matchBundle: true, // bundle ID follows the app name (MonopolyGo1 → monopolygo1)
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } })());
if (prefs.nameBase === 'Tycoon') prefs.nameBase = IGO_CONFIG.nameBase; // old default
const savePrefs = () => localStorage.setItem(PREF_KEY, JSON.stringify(prefs));

// ── State ───────────────────────────────────────────────────────
const S = {
  be: null, user: null,
  apps: [], jobs: [], build: null, links: [], jobByApp: new Map(),
  mode: 'normal', // normal | select | edit
  selected: new Set(), filter: '',
  knownApps: null, knownJobs: new Set(), jobStatus: new Map(),
  hadActive: false, firstLoad: true,
  live: new Set(), tickers: new Set(),
};
const R = {}; // home screen element refs

export const iconSrc = icon => {
  if (!icon || icon === 'mix') return PRESETS[0].src;
  if (icon.startsWith('preset:')) return (PRESETS.find(p => 'preset:' + p.key === icon) || PRESETS[0]).src;
  return icon;
};
const appById = id => S.apps.find(a => a.id === id);
const fullBundle = a => a.bundle_prefix + a.bundle_suffix;
const isOutdated = a => !!(S.build && a.last_installed_at && new Date(a.last_installed_at) < new Date(S.build.uploaded_at));
const neverInstalled = a => !a.last_installed_at;
const takenSuffixes = (exceptId) => new Set(S.apps.filter(a => a.id !== exceptId).map(a => a.bundle_suffix.toLowerCase()));

function stats() {
  const jobs = S.jobs;
  const by = s => jobs.filter(j => j.status === s);
  const signed = by('signed'), failed = by('failed'), queued = by('queued'), signing = by('signing');
  const durs = signed.filter(j => j.started_at && j.finished_at)
    .map(j => (new Date(j.finished_at) - new Date(j.started_at)) / 1000)
    .filter(d => d > 0 && d < 3600).slice(-12);
  const avg = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : DEFAULT_AVG;
  const cur = signing[0] || null;
  const elapsed = cur && cur.started_at ? (Date.now() - new Date(cur.started_at)) / 1000 : 0;
  const curFrac = cur ? Math.min(0.95, elapsed / avg) : 0;
  const total = jobs.length;
  const done = signed.length + failed.length;
  const pct = total ? ((done + curFrac) / total) * 100 : 0;
  const etaSec = queued.length * avg + (cur ? Math.max(5, avg - elapsed) : 0);
  return { total, done, signed, failed, queued, signing, cur, curFrac, avg, pct, etaSec, active: queued.length + signing.length > 0 };
}

function companionOnline() {
  if (S.be.demo) return S.be.simulating;
  if (S.jobs.some(j => j.status === 'signing')) return true;
  return S.links.some(l => l.last_used_at && Date.now() - new Date(l.last_used_at) < 3 * 60e3);
}

// ════════════════════════════════════════════════════════════════
//  Boot & auth
// ════════════════════════════════════════════════════════════════
async function boot() {
  try {
    S.be = await createBackend();
  } catch (e) {
    $('#splash').classList.add('out');
    alertBox({ title: 'Could not start', message: 'The database library failed to load: ' + e.message });
    return;
  }
  S.be.onAuth(user => {
    if (user && !S.user) enterHome(user);
    else if (!user && S.user) leaveHome();
  });
  const user = await S.be.getUser();
  setTimeout(() => $('#splash').classList.add('out'), 700);
  if (user) enterHome(user); else showLock();
  setInterval(tick, 1000);
  tick();
}

function showLock() {
  const stage = $('#stage');
  const dateEl = h('div', { class: 'lock-date' });
  const timeEl = h('div', { class: 'lock-time' });
  const upd = () => {
    const d = new Date();
    dateEl.textContent = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    timeEl.textContent = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
  };
  upd();
  const clock = setInterval(upd, 5000);

  let mode = 'in';
  const email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'email', inputmode: 'email' });
  const pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const go = h('button', { class: 'btn', type: 'submit', text: 'Sign In' });
  const forgot = h('button', { class: 'link-btn', type: 'button', text: 'Forgot password?', style: 'display:block;margin:10px auto 0;font-size:13px' });
  const segc = seg([{ label: 'Sign In', value: 'in' }, { label: 'Create Account', value: 'up' }], mode, v => {
    mode = v;
    go.textContent = v === 'in' ? 'Sign In' : 'Create Account';
    pass.autocomplete = v === 'in' ? 'current-password' : 'new-password';
    forgot.classList.toggle('hidden', v !== 'in' || S.be.demo);
  });
  forgot.classList.toggle('hidden', S.be.demo);

  const google = h('button', { class: 'btn white', type: 'button', onclick: async () => {
    try { await S.be.google(); } catch (e) { alertBox({ title: 'Google sign-in failed', message: e.message }); }
  } }, googleLogo(), 'Continue with Google');

  forgot.addEventListener('click', async () => {
    if (!email.value.trim()) { shakeField(email); return; }
    try { await S.be.resetPassword(email.value.trim()); alertBox({ title: 'Check your email', message: 'We sent a link to reset your password.' }); }
    catch (e) { alertBox({ title: 'Could not send', message: e.message }); }
  });

  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    const em = email.value.trim(), pw = pass.value;
    if (!S.be.demo) {
      if (!/^\S+@\S+\.\S+$/.test(em)) { shakeField(email); return; }
      if (pw.length < 6) { shakeField(pass); return; }
    }
    go.disabled = true;
    go.replaceChildren(h('div', { class: 'spinner' }));
    try {
      if (mode === 'in') await S.be.signIn(em, pw);
      else {
        const r = await S.be.signUp(em, pw);
        if (r.needsConfirm) alertBox({ title: 'Confirm your email', message: `We sent a confirmation link to ${em}. Open it, then sign in.` });
      }
    } catch (err) {
      alertBox({ title: mode === 'in' ? 'Sign in failed' : 'Sign up failed', message: err.message });
    } finally {
      go.disabled = false;
      go.textContent = mode === 'in' ? 'Sign In' : 'Create Account';
    }
  } },
    segc,
    h('div', { class: 'field' }, email),
    h('div', { class: 'field' }, pass),
    go);

  const card = h('div', { class: 'lock-card' },
    h('h2', { text: 'Welcome to iGo' }),
    form,
    h('div', { style: 'text-align:center;color:var(--label-3);font-size:12px;margin:10px 0' }, '— or —'),
    google,
    forgot,
    S.be.demo && h('div', { class: 'lock-note', text: 'Demo mode: nothing leaves this browser. Add your Supabase keys in js/config.js to use real accounts.' }),
    h('div', { class: 'lock-note', style: 'opacity:.6', text: `iGo ${VERSION}` }));

  const lock = h('div', { class: 'lock', id: 'lock' }, dateEl, timeEl,
    h('div', { class: 'lock-brand' }, h('img', { src: PRESETS[0].src, alt: '' }), 'iGo'), card);
  lock._clock = clock;
  stage.replaceChildren(lock);
}

function shakeField(input) {
  const f = input.closest('.field');
  if (!f) return;
  f.classList.remove('bad');
  void f.offsetWidth;
  f.classList.add('bad');
  setTimeout(() => f.classList.remove('bad'), 1200);
  input.focus();
}

function googleLogo() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 48 48');
  s.setAttribute('class', 'g-logo');
  s.innerHTML = '<path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>';
  return s;
}

async function enterHome(user) {
  S.user = user;
  const lock = $('#lock');
  if (lock) {
    clearInterval(lock._clock);
    lock.style.transition = 'transform .45s cubic-bezier(.4,0,.2,1), opacity .45s';
    lock.style.transform = 'translateY(-100%)';
    lock.style.opacity = '0';
    await new Promise(r => setTimeout(r, 380));
  }
  buildHome();
  S.unsub = S.be.subscribe(scheduleRefresh);
  await refresh();
  loadLinks();
  S.linkTimer = setInterval(loadLinks, 60e3);
}

function leaveHome() {
  S.user = null;
  S.unsub && S.unsub();
  clearInterval(S.linkTimer);
  S.apps = []; S.jobs = []; S.knownApps = null; S.firstLoad = true; S.jobStatus.clear(); S.mode = 'normal'; S.selected.clear();
  document.querySelectorAll('.sheet-layer > *').forEach(n => n.remove());
  showLock();
}

async function loadLinks() {
  try { S.links = await S.be.listLinks(); } catch { /* ignore */ }
}

// ════════════════════════════════════════════════════════════════
//  Data refresh
// ════════════════════════════════════════════════════════════════
let refreshT = null;
function scheduleRefresh() { clearTimeout(refreshT); refreshT = setTimeout(refresh, 120); }

async function refresh() {
  if (!S.user) return;
  try {
    const [apps, jobs, build] = await Promise.all([S.be.listApps(), S.be.listJobs(), S.be.latestBuild()]);
    S.apps = apps; S.jobs = jobs; S.build = build;
  } catch (e) {
    notify('Sync problem: ' + e.message, { type: 'error' });
    return;
  }
  const m = new Map();
  for (const j of S.jobs) {
    const cur = m.get(j.app_id);
    const rank = x => (ACTIVE.includes(x.status) ? 2 : 1);
    if (!cur || rank(j) > rank(cur) || (rank(j) === rank(cur) && j.queued_at > cur.queued_at)) m.set(j.app_id, j);
  }
  S.jobByApp = m;
  for (const id of [...S.selected]) if (!appById(id)) S.selected.delete(id);
  handleTransitions();
  renderHome();
  S.live.forEach(f => f());
  S.firstLoad = false;
}

function handleTransitions() {
  for (const j of S.jobs) {
    const prev = S.jobStatus.get(j.id);
    if (!S.firstLoad && prev && prev !== j.status) {
      const a = appById(j.app_id);
      const name = a ? a.name : 'App';
      const icon = a ? iconSrc(a.icon) : PRESETS[0].src;
      if (j.status === 'signed') {
        notify(`${name} is signed and ready to install`, { app: 'Ready', icon, type: 'ok' });
        if (prefs.autoOpen && j.itms_url && document.visibilityState === 'visible') {
          if (S.be.demo) notify('Demo: the install link would open now', { app: 'Auto-open', icon });
          else location.href = j.itms_url;
        }
      } else if (j.status === 'failed') {
        notify(`${name} failed: ${j.error || 'unknown error'}`, { app: 'Failed', icon, type: 'error', ms: 4500 });
      } else if (j.status === 'signing') {
        notify(`Signing ${name}…`, { app: 'Queue', icon: GIF, ms: 1800 });
      }
    }
    S.jobStatus.set(j.id, j.status);
  }
  const st = stats();
  if (!S.firstLoad && S.hadActive && !st.active && st.total) {
    if (st.failed.length) notify(`Queue finished: ${st.signed.length} ready, ${st.failed.length} failed`, { app: 'Queue', icon: GIF, type: 'error', ms: 5000 });
    else { notify(`All ${st.signed.length} apps are ready to install!`, { app: 'Queue', icon: GIF, type: 'ok', ms: 5000 }); confetti(); }
  }
  S.hadActive = st.active;
}

// ════════════════════════════════════════════════════════════════
//  Home screen
// ════════════════════════════════════════════════════════════════
function buildHome() {
  R.left = h('div');
  R.pill = h('button', { class: 'pill', text: 'Select', onclick: () => setMode(S.mode === 'normal' ? 'select' : 'normal') });
  R.widget = h('div', { class: 'widget', onclick: () => (stats().active ? openQueue() : openUpdates()) });
  R.grid = h('div', { class: 'grid' });
  R.empty = h('div', { class: 'empty-home hidden' },
    h('img', { src: GIF, alt: '' }), h('div', { text: 'No apps yet.' }), h('div', { text: 'Tap Create in the dock to make your first one.' }));
  R.scroll = h('div', { class: 'home-scroll' }, R.widget, R.grid, R.empty);

  R.searchInput = h('input', { placeholder: 'Search', oninput: () => { S.filter = R.searchInput.value.trim().toLowerCase(); renderGrid(); } });
  R.search = h('div', { class: 'search-pill' }, h('span', { text: '🔍' }), R.searchInput);
  R.search.addEventListener('click', () => { R.search.classList.add('open'); R.searchInput.focus(); });
  R.searchInput.addEventListener('blur', () => { if (!R.searchInput.value) R.search.classList.remove('open'); });

  const sys = (cls, content, label, onclick) => {
    const icon = h('div', { class: 'sys-icon ' + cls }, content);
    const el = h('div', { class: 'app', onclick }, h('div', { class: 'icon-wrap' }, icon), h('div', { class: 'label', text: label }));
    el._icon = icon;
    el._wrap = el.firstChild;
    return el;
  };
  R.qBar = h('div', { class: 'mini-bar' }, h('i'));
  R.dockCreate = sys('sys-create', '＋', 'Create', openCreate);
  R.dockQueue = sys('sys-queue', [h('img', { src: GIF, alt: '' }), R.qBar], 'Queue', openQueue);
  R.dockUpdates = sys('sys-updates', '⤓', 'Updates', openUpdates);
  R.dockSettings = sys('sys-settings', '⚙︎', 'Settings', openSettings);
  R.dock = h('div', { class: 'dock' }, R.dockCreate, R.dockQueue, R.dockUpdates, R.dockSettings);
  R.actionbar = h('div', { class: 'actionbar hidden' });

  R.home = h('div', { class: 'home enter', id: 'home' },
    h('div', { class: 'home-top' }, R.left, R.pill),
    R.scroll, R.search, R.dock, R.actionbar);
  $('#stage').replaceChildren(R.home);
}

function setMode(mode) {
  S.mode = mode;
  if (mode !== 'select') S.selected.clear();
  renderHome();
}

function renderHome() {
  if (!R.home || !S.user) return;
  R.home.classList.toggle('editing', S.mode === 'edit');
  R.pill.textContent = S.mode === 'normal' ? 'Select' : 'Done';
  R.pill.classList.toggle('on', S.mode !== 'normal');
  R.left.replaceChildren(S.be.demo ? h('span', { class: 'demo-chip', text: 'DEMO' }) : h('span'));
  renderWidget();
  renderGrid();
  renderDock();
  renderActionbar();
}

function renderWidget() {
  const st = stats();
  const outdated = S.apps.filter(isOutdated);
  const w = R.widget;
  w.className = 'widget';
  let kicker, title, sub;
  if (st.active) {
    kicker = 'Installing';
    title = `${st.done} of ${st.total} done`;
    sub = h('span', { 'data-live': 'eta', text: `about ${fmtDur(st.etaSec)} left` });
  } else if (outdated.length) {
    w.classList.add('warn');
    kicker = 'Update available';
    title = `${outdated.length} app${outdated.length > 1 ? 's need' : ' needs'} updating`;
    sub = `New build added ${relTime(S.build.uploaded_at)} · tap to update`;
  } else {
    w.classList.add('ok');
    kicker = 'All set';
    title = S.apps.length ? 'Everything is up to date' : 'Ready when you are';
    sub = S.build ? `Current build added ${relTime(S.build.uploaded_at)}` : 'Link the companion to track new builds';
  }
  w.replaceChildren(
    h('img', { class: 'w-gif', src: GIF, alt: '', style: st.active ? '' : 'filter:saturate(.7)' }),
    h('div', { class: 'w-main' },
      h('div', { class: 'w-kicker', text: kicker }),
      h('div', { class: 'w-title', text: title }),
      h('div', { class: 'w-sub' }, sub),
      st.active && h('div', { class: 'progress', style: 'height:6px;margin:8px 0 0' }, h('i', { 'data-live': 'pct', style: `width:${st.pct}%` }))));
}

function ringSvg(frac) {
  const c = 2 * Math.PI * 16;
  const wrap = h('div', { class: 'ring signing' });
  wrap.innerHTML = `<svg viewBox="0 0 40 40"><circle class="track" cx="20" cy="20" r="16"/><circle class="bar" cx="20" cy="20" r="16" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>`;
  wrap.append(h('img', { class: 'gif', src: GIF, alt: '' }));
  return wrap;
}

function renderGrid() {
  const st = stats();
  const f = S.filter;
  const list = S.apps.filter(a => !f || a.name.toLowerCase().includes(f) || fullBundle(a).toLowerCase().includes(f));
  const first = S.knownApps == null;
  if (first) S.knownApps = new Set();
  let i = 0;
  const tiles = list.map(a => {
    const isNew = !S.knownApps.has(a.id);
    S.knownApps.add(a.id);
    const j = S.jobByApp.get(a.id);
    const wrap = h('div', { class: 'icon-wrap' }, h('img', { class: 'icon', src: iconSrc(a.icon), alt: '', loading: 'lazy' }));
    if (j && j.status === 'queued') wrap.append(h('div', { class: 'ring queued' }));
    if (j && j.status === 'signing') wrap.append(ringSvg(st.cur && st.cur.id === j.id ? st.curFrac : 0.1));
    if (S.mode === 'normal') {
      if (j && j.status === 'failed') wrap.append(h('div', { class: 'badge', text: '!' }));
      else if (isOutdated(a) && !(j && ACTIVE.includes(j.status))) wrap.append(h('div', { class: 'badge upd', text: '↑' }));
      else if (j && j.status === 'signed' && j.finished_at && Date.now() - new Date(j.finished_at) < 30 * 60e3) wrap.append(h('div', { class: 'badge ok', text: '✓' }));
    }
    if (S.mode === 'edit') wrap.append(h('button', { class: 'minus', text: '−', onclick: e => { e.stopPropagation(); deleteApps([a.id]); } }));
    if (S.mode === 'select') wrap.append(h('div', { class: 'check' }));
    const el = h('div', {
      class: 'app' + (isNew ? ' pop' : '') + (S.selected.has(a.id) ? ' sel' : ''),
      'data-id': a.id,
      style: isNew && first ? `animation-delay:${Math.min(i++ * 30, 600)}ms` : null,
      onclick: () => {
        if (S.mode === 'edit') return;
        if (S.mode === 'select') {
          if (S.selected.has(a.id)) S.selected.delete(a.id); else S.selected.add(a.id);
          el.classList.toggle('sel', S.selected.has(a.id));
          renderActionbar();
          return;
        }
        openDetail(a.id);
      },
    }, wrap, h('div', { class: 'label', text: a.name }));
    onLongPress(el, () => { if (S.mode === 'normal') setMode('edit'); });
    return el;
  });
  R.grid.replaceChildren(...tiles);
  R.empty.classList.toggle('hidden', S.apps.length > 0);
}

function renderDock() {
  const st = stats();
  const outdated = S.apps.filter(isOutdated).length;
  const setBadge = (el, text, cls = '') => {
    el._wrap.querySelectorAll('.badge').forEach(b => b.remove());
    if (text) el._wrap.append(h('div', { class: 'badge ' + cls, text }));
  };
  setBadge(R.dockUpdates, outdated ? String(outdated) : '');
  setBadge(R.dockQueue, st.active ? String(st.queued.length + st.signing.length) : (st.failed.length ? '!' : ''), st.active ? 'ok' : '');
  R.qBar.style.display = st.active ? '' : 'none';
  R.qBar.firstChild.style.width = st.pct + '%';
  const sel = S.mode === 'select';
  R.dock.classList.toggle('hidden', sel);
  R.search.classList.toggle('hidden', sel);
}

function renderActionbar() {
  const sel = S.mode === 'select';
  R.actionbar.classList.toggle('hidden', !sel);
  if (!sel) return;
  const n = S.selected.size;
  const pickSet = ids => { S.selected = new Set(ids); renderGrid(); renderActionbar(); };
  const outdated = S.apps.filter(isOutdated);
  const never = S.apps.filter(neverInstalled);
  const failedIds = S.apps.filter(a => S.jobByApp.get(a.id)?.status === 'failed');
  R.actionbar.replaceChildren(
    h('div', { class: 'ab-quick' },
      h('button', { text: 'All', onclick: () => pickSet(S.apps.map(a => a.id)) }),
      h('button', { text: 'None', onclick: () => pickSet([]) }),
      outdated.length > 0 && h('button', { text: `Needs update (${outdated.length})`, onclick: () => pickSet(outdated.map(a => a.id)) }),
      never.length > 0 && h('button', { text: `Never installed (${never.length})`, onclick: () => pickSet(never.map(a => a.id)) }),
      failedIds.length > 0 && h('button', { text: `Failed (${failedIds.length})`, onclick: () => pickSet(failedIds.map(a => a.id)) })),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn red', style: 'flex:0 0 96px', disabled: !n, text: 'Delete', onclick: () => deleteApps([...S.selected]) }),
      h('button', { class: 'btn', disabled: !n, text: n ? `Install ${n} app${n > 1 ? 's' : ''}` : 'Tap apps to select', onclick: async () => {
        const ids = [...S.selected];
        await enqueue(ids);
        setMode('normal');
        openQueue();
      } })));
}

// ════════════════════════════════════════════════════════════════
//  Actions
// ════════════════════════════════════════════════════════════════
async function enqueue(ids) {
  const before = S.jobs.filter(j => ACTIVE.includes(j.status)).length;
  try {
    await S.be.enqueue(ids);
    await refresh();
    const added = S.jobs.filter(j => ACTIVE.includes(j.status)).length - before;
    notify(added > 0 ? `Added ${added} app${added > 1 ? 's' : ''} to the queue` : 'Those apps are already in the queue', { app: 'Queue', icon: GIF });
  } catch (e) {
    alertBox({ title: 'Could not add to queue', message: e.message });
  }
}

async function deleteApps(ids) {
  if (!ids.length) return;
  const names = ids.map(id => appById(id)?.name).filter(Boolean);
  const ok = await confirmBox(
    ids.length === 1 ? `Delete "${names[0]}"?` : `Delete ${ids.length} apps?`,
    'This removes the saved name, bundle ID and icon choice. Apps already on your phone stay installed.',
    'Delete', true);
  if (!ok) return;
  ids.forEach(id => R.grid.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.add('leaving'));
  await new Promise(r => setTimeout(r, 320));
  try {
    await S.be.deleteApps(ids);
    ids.forEach(id => S.selected.delete(id));
    await refresh();
    notify(`Deleted ${ids.length} app${ids.length > 1 ? 's' : ''}`, { app: 'iGo' });
  } catch (e) {
    alertBox({ title: 'Delete failed', message: e.message });
    refresh();
  }
}

// ════════════════════════════════════════════════════════════════
//  Shared form pieces
// ════════════════════════════════════════════════════════════════
function cleanSuffix(v, prefix) {
  if (v.toLowerCase().startsWith(prefix.toLowerCase())) v = v.slice(prefix.length);
  return v.replace(/[^A-Za-z0-9-]/g, '');
}

function nameField(value, placeholder = 'App name') {
  const input = h('input', { value: value || '', placeholder, maxlength: 40, autocomplete: 'off', spellcheck: false });
  const el = h('div', { class: 'field' }, input,
    h('button', { class: 'field-btn', type: 'button', title: 'Random guest-style name', text: '🎲', onclick: () => { input.value = G.guestName(); input.dispatchEvent(new Event('input')); } }));
  return { el, input };
}

function bundleField(value, { exceptId, onNext } = {}) {
  const prefix = prefs.bundlePrefix;
  const input = h('input', { value: value || '', placeholder: prefs.bundleBase + '…', maxlength: 64, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, class: 'mono' });
  input.addEventListener('input', () => { const c = cleanSuffix(input.value, prefix); if (c !== input.value) input.value = c; });
  const el = h('div', { class: 'field' }, h('span', { class: 'prefix', text: prefix }), input,
    h('button', { class: 'field-btn', type: 'button', title: `Random: ${prefs.bundleBase} + letters/numbers`, text: '🎲',
      onclick: () => { input.value = G.randomSuffix(prefs.bundleBase, takenSuffixes(exceptId)); input.dispatchEvent(new Event('input')); } }),
    h('button', { class: 'field-btn', type: 'button', title: 'Next number in the sequence', text: '#',
      onclick: () => {
        const n = G.suggestStart(S.apps.filter(a => a.id !== exceptId), prefs.nameBase, prefs.bundleBase);
        input.value = prefs.bundleBase + n;
        onNext && onNext(n);
        input.dispatchEvent(new Event('input'));
      } }));
  return { el, input };
}

function iconPicker(current, onPick, { allowMix = false } = {}) {
  const row = h('div', { class: 'icon-pick' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    upBtn.replaceChildren(h('div', { class: 'up' }, h('div', { class: 'spinner' })));
    try {
      const url = await S.be.uploadIcon(file);
      prefs.customIcons = [url, ...prefs.customIcons.filter(u => u !== url)].slice(0, 24);
      savePrefs();
      current = url;
      onPick(url);
    } catch (e) {
      alertBox({ title: 'Upload failed', message: e.message });
    }
    draw();
  });
  const upBtn = h('button', { type: 'button', title: 'Upload your own image', onclick: () => fileInput.click() });
  function draw() {
    upBtn.replaceChildren(h('div', { class: 'up', text: '＋' }));
    const opts = [...PRESETS.map(p => 'preset:' + p.key), ...prefs.customIcons];
    row.replaceChildren(
      ...(allowMix ? [h('button', { type: 'button', class: current === 'mix' ? 'on' : '', title: 'Mix the icons', onclick: () => { current = 'mix'; draw(); onPick('mix'); } }, h('div', { class: 'up', text: '🎲' }))] : []),
      ...opts.map(v => h('button', { type: 'button', class: v === current ? 'on' : '', onclick: () => { current = v; draw(); onPick(v); } }, h('img', { src: iconSrc(v), alt: '' }))),
      upBtn, fileInput);
  }
  draw();
  return row;
}

// ════════════════════════════════════════════════════════════════
//  App detail
// ════════════════════════════════════════════════════════════════
function openDetail(id) {
  const a0 = appById(id);
  if (!a0) return;
  const dyn = h('div');
  let icon = a0.icon;

  const name = nameField(a0.name);
  const bundle = bundleField(a0.bundle_suffix, { exceptId: id, onNext: n => { if (/^\D*\d*$/.test(name.input.value)) name.input.value = prefs.nameBase + n; } });
  // If this app's bundle ID already matches its name, keep them matched while editing the name
  let linked = a0.bundle_suffix.toLowerCase() === G.bundleFromName(a0.name);
  name.input.addEventListener('input', () => { if (linked) bundle.input.value = G.bundleFromName(name.input.value); });
  bundle.input.addEventListener('input', () => { linked = bundle.input.value.toLowerCase() === G.bundleFromName(name.input.value); });
  const saveBtn = h('button', { class: 'btn', text: 'Save Changes', disabled: true });
  const dirty = () => {
    const a = appById(id);
    saveBtn.disabled = !a || (name.input.value.trim() === a.name && bundle.input.value === a.bundle_suffix);
  };
  name.input.addEventListener('input', dirty);
  bundle.input.addEventListener('input', dirty);
  saveBtn.addEventListener('click', async () => {
    const n = name.input.value.trim(), b = bundle.input.value;
    if (!G.validName(n)) return shakeField(name.input);
    if (!G.validSuffix(b) || takenSuffixes(id).has(b.toLowerCase())) return shakeField(bundle.input);
    try { await S.be.updateApp(id, { name: n, bundle_suffix: b }); await refresh(); notify('Saved', { app: n, icon: iconSrc(icon), type: 'ok' }); dirty(); }
    catch (e) { alertBox({ title: 'Could not save', message: e.message }); }
  });

  const picker = iconPicker(icon, async v => {
    icon = v;
    try { await S.be.updateApp(id, { icon: v }); await refresh(); } catch (e) { alertBox({ title: 'Could not change icon', message: e.message }); }
  });

  const render = () => {
    const a = appById(id);
    if (!a) { s.close(); return; }
    const j = S.jobByApp.get(id);
    const status = j && j.status === 'signing' ? 'Signing' : j && j.status === 'queued' ? 'Queued'
      : isOutdated(a) ? 'Needs update' : a.last_installed_at ? 'Up to date' : 'New';
    let action;
    if (j && j.status === 'signing') {
      action = h('button', { class: 'btn gray', disabled: true }, h('div', { class: 'spinner' }), 'Signing…');
    } else if (j && j.status === 'queued') {
      action = [h('button', { class: 'btn gray', disabled: true, text: 'Waiting in queue…' }),
        h('button', { class: 'btn red', text: 'Remove from Queue', onclick: async () => { await S.be.cancel([j.id]); refresh(); } })];
    } else {
      const label = isOutdated(a) ? 'Update' : a.last_installed_at ? 'Install Again' : 'Install';
      action = [];
      if (j && j.status === 'signed' && j.itms_url) {
        action.push(h('a', { class: 'btn green', href: j.itms_url, text: 'Open Install on iPhone' }));
      }
      if (j && j.status === 'failed') {
        action.push(h('div', { class: 'group', style: 'padding:10px 14px;color:var(--red);font-size:13px' }, '⚠️ Last attempt failed: ' + (j.error || 'unknown error')));
        action.push(h('button', { class: 'btn', text: 'Retry', onclick: async () => { await S.be.retry([j.id]); refresh(); notify('Retrying ' + a.name, { app: 'Queue', icon: GIF }); } }));
      } else {
        action.push(h('button', { class: 'btn' + (j && j.status === 'signed' ? ' gray' : ''), text: label, onclick: () => enqueue([id]) }));
      }
    }
    setKids(dyn,
      h('div', { class: 'detail-head' },
        h('img', { src: iconSrc(a.icon), alt: '' }),
        h('h2', { text: a.name }),
        h('div', { class: 'mono', text: fullBundle(a) }),
        h('div', { class: 'detail-stats' },
          h('div', {}, h('b', { text: a.last_installed_at ? relTime(a.last_installed_at) : 'Never' }), h('span', { text: 'Installed' })),
          h('div', {}, h('b', { text: String(a.installs || 0) }), h('span', { text: 'Installs' })),
          h('div', {}, h('b', { text: status, style: status === 'Needs update' ? 'color:var(--orange)' : status === 'Up to date' ? 'color:var(--green)' : '' }), h('span', { text: 'Status' })))),
      action);
  };

  const s = openSheet({
    full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {}, dyn,
      h('div', { class: 'field-label', text: 'Name' }), name.el,
      h('div', { class: 'field-label', text: 'Bundle ID' }), bundle.el,
      saveBtn,
      h('div', { class: 'field-label', text: 'Icon' }), picker,
      h('div', { style: 'height:14px' }),
      h('button', { class: 'btn red', text: 'Delete App', onclick: async () => { s.close(); await deleteApps([id]); } })),
    onClose: () => S.live.delete(render),
  });
  S.live.add(render);
  render();
}

// ════════════════════════════════════════════════════════════════
//  Create (single + bulk)
// ════════════════════════════════════════════════════════════════
function openCreate() {
  // ── single ──
  let icon = 'preset:' + PRESETS[0].key;
  const nextN = G.suggestStart(S.apps, prefs.nameBase, prefs.bundleBase);
  const name = nameField(prefs.matchBundle ? prefs.nameBase + nextN : G.guestName());
  const bundle = bundleField(prefs.matchBundle ? G.bundleFromName(prefs.nameBase + nextN) : G.randomSuffix(prefs.bundleBase, takenSuffixes()),
    { onNext: n => { name.input.value = prefs.nameBase + n; if (prefs.matchBundle) bundle.input.value = G.bundleFromName(name.input.value); } });
  // Bundle ID matches name: typing (or 🎲) in the name fills the bundle ID; typing your own bundle ID switches it off
  let syncing = false;
  const sync = () => { if (prefs.matchBundle) { syncing = true; bundle.input.value = G.bundleFromName(name.input.value); bundle.input.dispatchEvent(new Event('input')); syncing = false; } };
  name.input.addEventListener('input', sync);
  bundle.input.addEventListener('input', () => {
    if (syncing || !prefs.matchBundle) return;
    if (bundle.input.value.toLowerCase() !== G.bundleFromName(name.input.value)) setMatch(false);
  });
  const matchToggle = toggle(prefs.matchBundle, v => setMatch(v, true));
  function setMatch(v, fromToggle) {
    prefs.matchBundle = v; savePrefs();
    if (!fromToggle) matchToggle.querySelector('input').checked = v;
    if (v) sync();
  }
  const single = h('div', {},
    h('div', { class: 'field-label', text: 'Icon' }), iconPicker(icon, v => { icon = v; }),
    h('div', { class: 'field-label', text: 'App name' }), name.el,
    h('div', { class: 'field-label', text: 'Bundle ID' }), bundle.el,
    h('div', { class: 'group', style: 'margin-top:8px' }, h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Bundle ID matches name' }), h('div', { class: 'sub', text: `${prefs.nameBase}${nextN} → ${prefs.bundlePrefix}${G.bundleFromName(prefs.nameBase + nextN)}` })),
      matchToggle)),
    h('div', { class: 'group-foot', style: 'margin:4px 4px 16px', text: '🎲 makes a random one · # continues your number sequence' }),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn gray', text: 'Create', onclick: () => createSingle(false) }),
      h('button', { class: 'btn', text: 'Create & Install', onclick: () => createSingle(true) })));

  async function createSingle(install) {
    const n = name.input.value.trim(), b = bundle.input.value;
    if (!G.validName(n)) return shakeField(name.input);
    if (!G.validSuffix(b)) return shakeField(bundle.input);
    if (takenSuffixes().has(b.toLowerCase())) { shakeField(bundle.input); notify('That bundle ID already exists', { type: 'error' }); return; }
    try {
      const rows = await S.be.createApps([{ name: n, bundle_prefix: prefs.bundlePrefix, bundle_suffix: b, icon }]);
      s.close();
      notify(`Created ${n}`, { app: 'New app', icon: iconSrc(icon), type: 'ok' });
      if (install) { await enqueue(rows.map(r => r.id)); openQueue(); } else refresh();
    } catch (e) { alertBox({ title: 'Could not create', message: e.message }); }
  }

  // ── bulk ──
  const B = { count: 3, nameMode: 'seq', bundleMode: 'seq', nameBase: prefs.nameBase, bundleBase: prefs.bundleBase, icon: 'mix', start: G.suggestStart(S.apps, prefs.nameBase, prefs.bundleBase), rows: [] };
  const preview = h('div', { class: 'group preview-list' });
  const nameBaseIn = h('input', { value: B.nameBase, maxlength: 34, oninput: () => {
    const wasMatched = B.bundleBase.toLowerCase() === G.bundleFromName(B.nameBase);
    B.nameBase = nameBaseIn.value.trim() || 'App';
    if (wasMatched && G.bundleFromName(B.nameBase)) bundleBaseIn.value = B.bundleBase = G.bundleFromName(B.nameBase); // keep the bundle base matching the name base
    autoStart(); replan();
  } });
  const bundleBaseIn = h('input', { value: B.bundleBase, class: 'mono', maxlength: 56, oninput: () => { bundleBaseIn.value = cleanSuffix(bundleBaseIn.value, prefs.bundlePrefix); B.bundleBase = bundleBaseIn.value || prefs.bundleBase; autoStart(); replan(); } });
  const startIn = h('input', { type: 'number', min: 0, value: B.start, inputmode: 'numeric', oninput: () => { B.start = Math.max(0, parseInt(startIn.value, 10) || 0); replan(); } });
  const nameBaseRow = h('div', { class: 'field' }, h('span', { class: 'prefix', text: 'Base' }), nameBaseIn, h('span', { class: 'prefix', text: '+ #' }));
  const startRow = h('div', {}, h('div', { class: 'field-label', text: 'Start numbering at' }), h('div', { class: 'field' }, h('span', { class: 'prefix', text: '#' }), startIn));
  const createN = h('button', { class: 'btn gray', onclick: () => createBulk(false) });
  const createInstallN = h('button', { class: 'btn', onclick: () => createBulk(true) });

  function autoStart() { B.start = G.suggestStart(S.apps, B.nameBase, B.bundleBase); startIn.value = B.start; }
  function pickIcon(i) {
    if (B.icon !== 'mix') return B.icon;
    const all = [...PRESETS.map(p => 'preset:' + p.key), ...prefs.customIcons];
    return all[i % all.length];
  }
  function replan() {
    nameBaseRow.classList.toggle('hidden', B.nameMode !== 'seq');
    bundleBaseRow.classList.toggle('hidden', B.bundleMode === 'match');
    startRow.classList.toggle('hidden', B.nameMode !== 'seq' && B.bundleMode !== 'seq');
    B.rows = G.planBatch({ count: B.count, nameMode: B.nameMode, nameBase: B.nameBase, bundleMode: B.bundleMode, bundleBase: B.bundleBase, start: B.start, existing: S.apps })
      .map((r, i) => ({ ...r, icon: pickIcon(i) }));
    preview.replaceChildren(...B.rows.map(r => h('div', { class: 'pv' },
      h('img', { src: iconSrc(r.icon), alt: '' }),
      h('div', { class: 'grow' }, h('div', { class: 'pn', text: r.name }), h('div', { class: 'pb mono', text: prefs.bundlePrefix + r.bundle_suffix })))));
    createN.textContent = `Create ${B.count}`;
    createInstallN.textContent = `Create & Install ${B.count}`;
  }

  async function createBulk(install) {
    if (!G.validName(B.rows[0]?.name || '') || B.rows.some(r => !G.validName(r.name) || !G.validSuffix(r.bundle_suffix))) {
      alertBox({ title: 'Check the names', message: 'Names must be 1–40 characters without < > & " \' and bundle IDs may only use letters, numbers and hyphens.' });
      return;
    }
    createN.disabled = createInstallN.disabled = true;
    try {
      const rows = await S.be.createApps(B.rows.map(r => ({ name: r.name, bundle_prefix: prefs.bundlePrefix, bundle_suffix: r.bundle_suffix, icon: r.icon })));
      s.close();
      notify(`Created ${rows.length} apps`, { app: 'Bulk create', icon: GIF, type: 'ok' });
      if (install) { await enqueue(rows.map(r => r.id)); openQueue(); } else refresh();
    } catch (e) {
      alertBox({ title: 'Could not create', message: e.message });
      createN.disabled = createInstallN.disabled = false;
    }
  }

  const bundleBaseRow = h('div', { class: 'field' }, h('span', { class: 'prefix', text: prefs.bundlePrefix }), bundleBaseIn, h('span', { class: 'prefix', text: '+ …' }));
  const bulk = h('div', { class: 'hidden' },
    h('div', { class: 'group' }, h('div', { class: 'row' }, h('div', { class: 'grow title', text: 'How many' }), stepper(B.count, 1, 50, v => { B.count = v; replan(); }))),
    h('div', { class: 'field-label', text: 'Names' }),
    seg([{ label: 'Numbered', value: 'seq' }, { label: 'Guest names', value: 'guest' }], B.nameMode, v => { B.nameMode = v; replan(); }),
    nameBaseRow,
    h('div', { class: 'field-label', text: 'Bundle IDs' }),
    seg([{ label: 'Numbered', value: 'seq' }, { label: 'Match name', value: 'match' }, { label: 'Random', value: 'random' }], B.bundleMode, v => { B.bundleMode = v; replan(); }),
    bundleBaseRow,
    startRow,
    h('div', { class: 'field-label', text: 'Icon' }), iconPicker(B.icon, v => { B.icon = v; replan(); }, { allowMix: true }),
    h('div', { class: 'group-title', style: 'margin-top:14px' }, h('span', { text: 'Preview' }), h('button', { class: 'link-btn', text: '🔀 Shuffle', onclick: replan })),
    preview,
    h('div', { class: 'btn-row' }, createN, createInstallN));
  replan();

  const modeSeg = seg([{ label: 'Single', value: 'single' }, { label: 'Bulk', value: 'bulk' }], 'single', v => {
    single.classList.toggle('hidden', v !== 'single');
    bulk.classList.toggle('hidden', v !== 'bulk');
    s.setTitle(v === 'single' ? 'New App' : 'Bulk Create');
  });

  const s = openSheet({
    title: 'New App', full: true,
    left: h('button', { class: 'link-btn', text: 'Cancel', onclick: () => s.close() }),
    body: h('div', {}, modeSeg, single, bulk),
  });
}

// ════════════════════════════════════════════════════════════════
//  Queue
// ════════════════════════════════════════════════════════════════
function openQueue() {
  const heroImg = h('img', { src: GIF, alt: '' });
  const stateEl = h('div', { class: 'q-state' });
  const etaEl = h('div', { class: 'q-eta' });
  const bar = h('i');
  const pctEl = h('span'), countEl = h('span');
  const runner = h('div', { class: 'runner-chip' });
  const lists = h('div');
  const controls = h('div');

  const autoRow = h('div', { class: 'group' },
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Auto-open installs' }), h('div', { class: 'sub', text: 'Open each install link on this device as soon as it is signed' })),
      toggle(prefs.autoOpen, v => { prefs.autoOpen = v; savePrefs(); })));

  const tick = () => {
    const st = stats();
    heroImg.classList.toggle('idle', !st.active);
    stateEl.textContent = st.active ? (st.signing.length ? 'Installing…' : 'Starting…') : st.total ? (st.failed.length ? 'Finished with errors' : 'All done!') : 'Queue is empty';
    etaEl.textContent = st.active
      ? `${st.done} of ${st.total} · about ${fmtDur(st.etaSec)} left`
      : st.total ? `${st.signed.length} ready · ${st.failed.length} failed` : 'Select apps on the home screen and tap Install';
    bar.style.width = st.pct + '%';
    pctEl.textContent = Math.round(st.pct) + '%';
    countEl.textContent = st.total ? `${st.done}/${st.total}` : '';
    const online = companionOnline();
    const waiting = st.queued.length && !st.signing.length;
    runner.className = 'runner-chip' + (online ? ' on' : '');
    runner.textContent = S.be.demo
      ? (S.be.simulating ? (st.signing.length ? '● Demo companion is signing' : '● Demo companion ready') : '○ Demo companion is off (Settings)')
      : online ? '● Companion connected' : waiting ? '○ Waiting for the companion: open the install page with iGo Companion running' : '○ Companion idle';
    lists.querySelectorAll('[data-jbar]').forEach(el => {
      const j = S.jobs.find(x => x.id === el.dataset.jbar);
      if (j && st.cur && st.cur.id === j.id) el.style.width = Math.round(st.curFrac * 100) + '%';
    });
    lists.querySelectorAll('[data-jeta]').forEach(el => { el.textContent = st.cur ? `Signing · ~${fmtDur(Math.max(5, st.avg * (1 - st.curFrac)))} left` : 'Signing…'; });
  };

  const jobRow = (j, kind) => {
    const a = appById(j.app_id) || { name: '(deleted app)', icon: null, bundle_prefix: '', bundle_suffix: '' };
    const isNew = !S.knownJobs.has(j.id + j.status);
    S.knownJobs.add(j.id + j.status);
    let sub, action;
    if (kind === 'signing') {
      sub = h('div', {}, h('div', { class: 'js', 'data-jeta': '1', text: 'Signing…' }), h('div', { class: 'jbar' }, h('i', { 'data-jbar': j.id })));
      action = h('img', { src: GIF, alt: '', style: 'width:38px;height:38px;object-fit:contain' });
    } else if (kind === 'queued') {
      sub = h('div', { class: 'js', text: `Waiting · added ${relTime(j.queued_at)}` });
      action = h('button', { class: 'x-btn', title: 'Remove from queue', text: '✕', onclick: async () => { await S.be.cancel([j.id]); refresh(); } });
    } else if (kind === 'failed') {
      sub = h('div', { class: 'js err', text: j.error || 'Failed' });
      action = h('button', { class: 'get-btn retry', text: 'Retry', onclick: async () => { await S.be.retry([j.id]); refresh(); } });
    } else {
      sub = h('div', { class: 'js', text: `Signed ${relTime(j.finished_at)} · ${fullBundle(a)}` });
      action = h('div', { style: 'display:flex;gap:6px;align-items:center' },
        h('button', { class: 'x-btn', title: 'Sign again', text: '↻', onclick: async () => { await S.be.retry([j.id]); refresh(); } }),
        j.itms_url ? h('a', { class: 'get-btn fill', href: j.itms_url, text: 'GET' }) : h('span', { class: 'js', text: 'done' }));
    }
    return h('div', { class: 'job' + (isNew ? ' new' : '') },
      h('img', { class: 'ji', src: iconSrc(a.icon), alt: '' }),
      h('div', { class: 'jm' }, h('div', { class: 'jn', text: a.name }), sub),
      action);
  };

  const section = (title, jobs, kind, extra) => jobs.length ? [
    h('div', { class: 'group-title' }, h('span', { text: `${title} (${jobs.length})` }), extra || null),
    h('div', { class: 'group' }, jobs.map(j => jobRow(j, kind))),
  ] : [];

  const render = () => {
    const st = stats();
    const recent = (a, b) => (b.finished_at || '').localeCompare(a.finished_at || '');
    controls.replaceChildren(h('div', { class: 'btn-row', style: 'margin-bottom:18px' },
      h('button', { class: 'btn small gray', style: 'flex:1', text: '＋ Add apps', onclick: () => { s.close(); setMode('select'); notify('Tap apps to add, then tap Install', { app: 'Queue', icon: GIF }); } }),
      st.failed.length ? h('button', { class: 'btn small', style: 'flex:1;background:var(--orange);color:#241400', text: `Retry failed (${st.failed.length})`, onclick: async () => { await S.be.retry(st.failed.map(j => j.id)); refresh(); } }) : null,
      st.done ? h('button', { class: 'btn small gray', style: 'flex:1', text: 'Clear done', onclick: async () => { await S.be.clearFinished(); refresh(); } }) : null));
    lists.replaceChildren(
      ...section('Signing now', st.signing, 'signing'),
      ...section('Up next', st.queued, 'queued', st.queued.length > 1 ? h('button', { class: 'link-btn', style: 'font-size:13px', text: 'Remove all', onclick: async () => { await S.be.cancel(st.queued.map(j => j.id)); refresh(); } }) : null),
      ...section('Failed', st.failed.slice().sort(recent), 'failed'),
      ...section('Ready to install', st.signed.slice().sort(recent), 'signed'));
    tick();
  };

  const s = openSheet({
    title: 'Queue', full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {},
      h('div', { class: 'q-hero' }, heroImg, stateEl, etaEl,
        h('div', { class: 'progress' }, bar), h('div', { class: 'progress-label' }, pctEl, countEl), runner),
      autoRow, controls, lists),
    onClose: () => { S.live.delete(render); S.tickers.delete(tick); },
  });
  S.live.add(render);
  S.tickers.add(tick);
  render();
}

// ════════════════════════════════════════════════════════════════
//  Updates
// ════════════════════════════════════════════════════════════════
function openUpdates() {
  const chosen = new Set(S.apps.filter(a => isOutdated(a) && !ACTIVE.includes(S.jobByApp.get(a.id)?.status)).map(a => a.id));
  const body = h('div');
  const go = h('button', { class: 'btn' });

  const row = a => {
    const ck = h('div', { class: 'check-circle' + (chosen.has(a.id) ? ' on' : '') });
    const j = S.jobByApp.get(a.id);
    const busy = j && ACTIVE.includes(j.status);
    return h('div', { class: 'row tap', onclick: () => { if (busy) return; if (chosen.has(a.id)) chosen.delete(a.id); else chosen.add(a.id); render(); } },
      h('img', { src: iconSrc(a.icon), alt: '', style: 'width:40px;height:40px;border-radius:10px;object-fit:cover' }),
      h('div', { class: 'grow' }, h('div', { class: 'title', text: a.name }),
        h('div', { class: 'sub', text: busy ? (j.status === 'signing' ? 'Signing now…' : 'In the queue') : a.last_installed_at ? `Installed ${relTime(a.last_installed_at)}` : 'Never installed' })),
      busy ? h('img', { src: GIF, alt: '', style: 'width:30px;height:30px;object-fit:contain' }) : ck);
  };

  const render = () => {
    const outdated = S.apps.filter(isOutdated);
    const never = S.apps.filter(neverInstalled);
    const current = S.apps.filter(a => a.last_installed_at && !isOutdated(a));
    for (const id of [...chosen]) if (!appById(id)) chosen.delete(id);
    const sec = (title, list, selectAll) => list.length ? [
      h('div', { class: 'group-title' }, h('span', { text: `${title} (${list.length})` }),
        selectAll ? h('button', { class: 'link-btn', style: 'font-size:13px', text: list.every(a => chosen.has(a.id)) ? 'Deselect all' : 'Select all',
          onclick: () => { const all = list.every(a => chosen.has(a.id)); list.forEach(a => all ? chosen.delete(a.id) : chosen.add(a.id)); render(); } }) : null),
      h('div', { class: 'group' }, list.map(row)),
    ] : [];
    setKids(body,
      h('div', { class: 'group' }, h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⤓' }),
        h('div', { class: 'grow' },
          h('div', { class: 'title', text: S.build ? (S.build.name || 'Current build') : 'No build info yet' }),
          h('div', { class: 'sub', text: S.build ? `Added ${fmtDate(S.build.uploaded_at)} (${relTime(S.build.uploaded_at)})` : 'The companion reports new builds when it runs on the install page.' })))),
      outdated.length ? null : h('div', { class: 'group-foot', style: 'margin:-8px 14px 18px', text: S.apps.length ? '🎉 Every installed app is on the current build.' : '' }),
      ...sec('Needs update', outdated, true),
      ...sec('Never installed', never, true),
      ...sec('Up to date', current, true));
    go.textContent = chosen.size ? `Install ${chosen.size} selected` : 'Select apps to install';
    go.disabled = !chosen.size;
  };
  go.addEventListener('click', async () => {
    const ids = [...chosen];
    s.close();
    await enqueue(ids);
    openQueue();
  });

  const s = openSheet({
    title: 'Updates', full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {}, body, h('div', { style: 'position:sticky;bottom:0;padding-top:8px;background:linear-gradient(transparent,var(--sheet) 30%)' }, go)),
    onClose: () => S.live.delete(render),
  });
  S.live.add(render);
  render();
}

// ════════════════════════════════════════════════════════════════
//  Settings
// ════════════════════════════════════════════════════════════════
function openSettings() {
  const body = h('div');
  const linksBox = h('div');

  const renderLinks = async () => {
    await loadLinks();
    linksBox.replaceChildren(S.links.length
      ? h('div', { class: 'group' }, S.links.map(l => h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '🔗' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: l.label }),
          h('div', { class: 'sub', text: `Created ${relTime(l.created_at)} · last used ${relTime(l.last_used_at)}` })),
        h('button', { class: 'btn small red', text: 'Revoke', onclick: async () => {
          if (!await confirmBox('Revoke this link?', 'The companion using it will stop syncing until you paste a new code.', 'Revoke', true)) return;
          await S.be.revokeLink(l.id); renderLinks();
        } }))))
      : h('div', { class: 'group-foot', style: 'margin:0 14px 18px', text: 'No companion linked yet.' }));
  };

  const prefField = (label, key, mono) => {
    const input = h('input', { value: prefs[key], class: mono ? 'mono' : '', onchange: () => {
      let v = input.value.trim();
      if (key === 'bundleBase') v = v.replace(/[^A-Za-z0-9-]/g, '');
      if (key === 'bundlePrefix' && v && !v.endsWith('.')) v += '.';
      if (!v) { input.value = prefs[key]; return; }
      prefs[key] = input.value = v; savePrefs(); notify('Saved', { app: 'Settings' });
    } });
    return h('div', { class: 'row' }, h('div', { class: 'title', style: 'flex:0 0 120px', text: label }), input);
  };

  const importInput = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden', onchange: () => importJson(importInput) });

  body.append(
    h('div', { class: 'big-title', text: 'Settings' }),
    h('div', { class: 'group' }, h('div', { class: 'row' },
      h('img', { src: PRESETS[0].src, alt: '', style: 'width:54px;height:54px;border-radius:50%;object-fit:cover' }),
      h('div', { class: 'grow' }, h('div', { class: 'title', style: 'font-weight:600', text: S.user.email || 'Signed in' }),
        h('div', { class: 'sub', text: `${S.apps.length} apps · ${S.be.demo ? 'Demo mode' : 'Synced to your database'}` })))),

    h('div', { class: 'group-title', text: 'Companion' }),
    h('div', { class: 'group' },
      h('div', { class: 'row tap', onclick: () => makeLink().then(renderLinks) },
        h('div', { class: 'row-icon', style: 'background:var(--green)', text: '＋' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Create link code' }), h('div', { class: 'sub', text: 'Paste it into iGo Companion so it can load and save your apps' })),
        h('span', { class: 'chev', text: '›' })),
      S.be.demo && h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: 'background:var(--orange)', text: '🎲' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Demo companion' }), h('div', { class: 'sub', text: 'Pretend-sign queued apps so you can try the queue' })),
        toggle(S.be.simulating, v => { S.be.simulating = v; S.tickers.forEach(f => f()); })),
      h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: 'background:var(--gray, #8e8e93)', text: 'ℹ︎' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'iGo version' }), h('div', { class: 'sub', text: 'iGo Companion shows its own version and whether it matches this one' })),
        h('b', { text: VERSION, style: 'font-variant-numeric:tabular-nums' }))),
    linksBox,

    h('div', { class: 'group-title', text: 'Defaults for new apps' }),
    h('div', { class: 'group' },
      prefField('Bundle prefix', 'bundlePrefix', true),
      prefField('Bundle base', 'bundleBase', true),
      prefField('Name base', 'nameBase', false)),
    h('div', { class: 'group-foot', text: `Numbered apps look like ${prefs.nameBase}5 / ${prefs.bundlePrefix}${prefs.bundleBase}5. Random bundle IDs look like ${prefs.bundleBase}k3x9. Keep the bundle base the lowercase of the name base so they match.` }),

    h('div', { class: 'group-title', text: 'Your data' }),
    h('div', { class: 'group' },
      h('div', { class: 'row tap', onclick: exportJson },
        h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⬇' }), h('div', { class: 'grow title', text: 'Export apps (JSON)' }), h('span', { class: 'chev', text: '›' })),
      h('div', { class: 'row tap', onclick: () => importInput.click() },
        h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⬆' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Import apps (JSON)' }), h('div', { class: 'sub', text: 'iGo exports and older saved-apps backups both work' })),
        h('span', { class: 'chev', text: '›' }))),
    importInput,

    h('button', { class: 'btn red', text: 'Sign Out', onclick: async () => { s.close(); await S.be.signOut(); } }),
    h('div', { class: 'group-foot', style: 'text-align:center;margin-top:14px', text: `iGo ${VERSION}` }));

  const s = openSheet({ full: true, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }), body });
  renderLinks();
}

async function makeLink() {
  try {
    const code = await S.be.createLink('Companion ' + new Date().toLocaleDateString());
    const box = h('div', { class: 'code-box', style: 'margin-top:12px;text-align:left', text: code });
    const v = await alertBox({
      title: 'Link code',
      message: 'In iGo Companion open Settings → Link account and paste this code. Anyone with it can read and change your apps, so keep it private.',
      content: box,
      buttons: [{ text: 'Close', value: false }, { text: 'Copy', value: true, bold: true }],
    });
    if (v) notify(await copyText(code) ? 'Link code copied' : 'Copy failed: select the code and copy it by hand', { app: 'Companion' });
    loadLinks();
  } catch (e) {
    alertBox({ title: 'Could not create a link code', message: e.message });
  }
}

function exportJson() {
  const data = {
    igo: 1, exportedAt: new Date().toISOString(),
    apps: S.apps.map(a => ({ name: a.name, bundle_prefix: a.bundle_prefix, bundle_suffix: a.bundle_suffix, icon: a.icon, last_installed_at: a.last_installed_at, installs: a.installs, created_at: a.created_at })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = h('a', { href: url, download: `igo-apps-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  notify(`Exported ${S.apps.length} apps`, { app: 'Export', type: 'ok' });
}

async function importJson(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.apps;
    if (!Array.isArray(list)) throw new Error('No "apps" list found in that file');
    const taken = new Set(S.apps.map(a => fullBundle(a).toLowerCase()));
    const rows = [];
    for (const x of list) {
      if (!x || typeof x.name !== 'string') continue;
      const prefix = x.bundle_prefix || x.prefix || prefs.bundlePrefix;
      const suffix = x.bundle_suffix || x.suffix;
      if (!G.validName(x.name.slice(0, 40)) || !G.validSuffix(suffix)) continue;
      const k = (prefix + suffix).toLowerCase();
      if (taken.has(k)) continue;
      taken.add(k);
      const last = x.last_installed_at || (x.lastInstalled ? new Date(x.lastInstalled).toISOString() : null);
      const created = x.created_at || (x.created ? new Date(x.created).toISOString() : undefined);
      rows.push({ name: x.name.slice(0, 40), bundle_prefix: prefix, bundle_suffix: suffix, icon: typeof x.icon === 'string' ? x.icon : 'preset:' + PRESETS[0].key,
        last_installed_at: last, installs: Number(x.installs) || 0, ...(created ? { created_at: created } : {}) });
    }
    if (!rows.length) { alertBox({ title: 'Nothing new to import', message: 'Every app in that file is already saved (or the file had none).' }); return; }
    for (let i = 0; i < rows.length; i += 100) await S.be.createApps(rows.slice(i, i + 100));
    await refresh();
    notify(`Imported ${rows.length} apps`, { app: 'Import', type: 'ok' });
  } catch (e) {
    alertBox({ title: 'Import failed', message: e.message });
  }
}

// ════════════════════════════════════════════════════════════════
//  Ticker: clock, island, live progress
// ════════════════════════════════════════════════════════════════
function tick() {
  const t = $('#sb-time');
  if (t) t.textContent = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
  if (!S.user || !S.be) return;
  const st = stats();
  const island = $('.island');
  island.classList.toggle('active', st.active);
  $('.island-pct').textContent = Math.round(st.pct) + '%';
  $('#sb-dot').classList.toggle('on', companionOnline());
  document.querySelectorAll('[data-live="pct"]').forEach(el => { el.style.width = st.pct + '%'; });
  document.querySelectorAll('[data-live="eta"]').forEach(el => { el.textContent = `about ${fmtDur(st.etaSec)} left`; });
  if (st.cur) {
    const c = 2 * Math.PI * 16;
    document.querySelectorAll('.ring.signing .bar').forEach(el => el.setAttribute('stroke-dashoffset', String(c * (1 - st.curFrac))));
  }
  if (R.qBar) R.qBar.firstChild.style.width = st.pct + '%';
  S.tickers.forEach(f => f());
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleRefresh(); });
boot();
