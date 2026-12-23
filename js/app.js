import { IGO_CONFIG } from './config.js';
import { createBackend } from './backend.js';
import * as G from './gen.js';
import {
  $, h, setKids, openSheet, alertBox, confirmBox, notify, confetti, seg, toggle, stepper,
  relTime, fmtDate, fmtDur, copyText,
} from './ui.js';

import { IGO_VERSION as VERSION } from './version.js';
import { readImportFiles } from './importer.js';
import { initAlbum, openAlbum, albumWidget, mergePending, acctName } from './album.js';
import { initRewards, openRewards, rewardsWidget } from './rewards.js';
import { ALBUM, albumStats, TOTAL } from './album-data.js';
import { brand, applyBrand, validIcon, DEFAULT_ICON } from './branding.js';
import { native, APP_SCHEME } from './native.js';
const GIF = 'assets/loading-dice.gif';
const PRESETS = [
  { key: 'tycoon-cheer', src: 'assets/icons/tycoon-cheer.webp' },
  { key: 'tycoon-scheme', src: 'assets/icons/tycoon-scheme.webp' },
];
const DEFAULT_AVG = 75; // seconds per app until real timings exist
// Short account ID shown in Settings and in iGo Companion, so you can see both use the same account
const accountCode = id => String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase();
const signInMethod = u => {
  const p = (u && u.app_metadata && u.app_metadata.providers) || [];
  return p.length ? p.map(x => x === 'google' ? 'Google' : x === 'email' ? 'Email' : x).join(' + ') : 'Email';
};
const ACTIVE = ['queued', 'signing'];

// ── Preferences (this device) ───────────────────────────────────
const PREF_KEY = 'igo_prefs_v1';
const prefs = Object.assign({
  autoOpen: false,
  bundlePrefix: IGO_CONFIG.bundlePrefix,
  bundleBase: IGO_CONFIG.bundleBase,
  nameBase: IGO_CONFIG.nameBase,
  customIcons: [],
  space: 'personal', // which space the home screen shows
  matchBundle: true, // bundle ID follows the app name (MonopolyGo1 → monopolygo1)
  openTemplate: 'Open {name}', // Open App runs the Shortcut with this name
  albumTab: 'sets',
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } })());
if (prefs.nameBase === 'Tycoon') prefs.nameBase = IGO_CONFIG.nameBase; // old default
const savePrefs = () => localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
applyBrand(prefs.appIcon);

// ── State ───────────────────────────────────────────────────────
const S = {
  be: null, user: null,
  apps: [],        // apps in the space you're looking at (Personal or one shared group)
  allApps: [],     // every app you can see
  groups: [], space: prefs.space || 'personal', schemaOk: true,
  profiles: [],    // game accounts saved on apps (all visible apps)
  jobs: [], build: null, builds: [], links: [], jobByApp: new Map(),
  albums: [], trades: [], rewards: [], playOk: true, // sticker album + free rewards (1.7)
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
const appById = id => S.allApps.find(a => a.id === id);
// ── Spaces (Personal / shared groups) and folders ──
const curGroup = () => (S.space && S.space !== 'personal' ? S.space : null);
const inSpace = (a, space = S.space) => (space === 'personal' || !space ? !a.group_id : a.group_id === space);
const spaceLabel = sp => (!sp || sp === 'personal' ? 'Personal' : (S.groups.find(g => g.id === sp)?.name || 'Group'));
const foldersOf = apps => [...new Set(apps.map(a => a.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const validFolder = v => !!v && v.length <= 30 && !/[<>&"'\r\n\t]/.test(v);
// ── Home-screen order: apps by sort_order; a folder sits where its first app sits ──
const keyOf = a => (a.sort_order != null ? a.sort_order : Date.parse(a.created_at) / 1000);
const byOrder = (a, b) => keyOf(a) - keyOf(b) || (a.created_at || '').localeCompare(b.created_at || '') || a.name.localeCompare(b.name, undefined, { numeric: true });
const folderApps = (name, apps = S.apps) => apps.filter(a => a.folder === name).sort(byOrder);
// [{ key:'a:<id>', app } | { key:'f:<name>', name, apps }] in home-screen order
function homeItems(apps = S.apps) {
  const items = [], folders = new Map();
  for (const a of apps.slice().sort(byOrder)) {
    if (!a.folder) items.push({ key: 'a:' + a.id, app: a, k: keyOf(a) });
    else if (!folders.has(a.folder)) { const f = { key: 'f:' + a.folder, name: a.folder, apps: [], k: keyOf(a) }; folders.set(a.folder, f); items.push(f); }
    if (a.folder) folders.get(a.folder).apps.push(a);
  }
  return items;
}
// ── Game accounts saved on an app ──
const profilesOf = id => S.profiles.filter(p => p.app_id === id).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || (a.created_at || '').localeCompare(b.created_at || ''));
const safeHref = u => { const s = String(u || '').trim(); if (/^https?:\/\//i.test(s)) return s; if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)) return 'https://' + s; return null; };
const initials = n => (String(n || '?').match(/[A-Za-z0-9]/g) || ['?']).slice(0, 2).join('').toUpperCase();
function avatarEl(p, size = 44) {
  return p && p.avatar
    ? h('img', { class: 'avatar', src: p.avatar, alt: '', style: `width:${size}px;height:${size}px` })
    : h('div', { class: 'avatar ph', style: `width:${size}px;height:${size}px;font-size:${Math.round(size * .38)}px`, text: initials(p && p.name) });
}
function needsSchema() {
  if (S.schemaOk) return false;
  alertBox({ title: 'One more setup step', message: 'Shared groups and folders need the updated database. In Supabase open SQL Editor → New query, paste all of supabase/schema.sql from the new iGo files, press Run, then reload iGo. Your apps are kept.' });
  return true;
}
// the sticker album / free rewards need the 1.7 tables
function playReady() {
  if (S.playOk) return true;
  alertBox({ title: 'One more setup step', message: 'The sticker album, trades and free rewards need the updated database. In Supabase open SQL Editor → New query, paste all of supabase/schema.sql from the new iGo files, press Run, then reload iGo. Your apps and accounts are kept.' });
  return false;
}

// ── Open App: iPhone can't open an app by bundle ID from a web page, so iGo runs a Shortcut named after the app ──
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const shortcutName = a => (prefs.openTemplate || 'Open {name}').replace(/\{name\}/g, a.name);
// If the Shortcut doesn't exist yet, Shortcuts sends you back to iGo (x-error) and iGo shows how to make it.
const backUrl = a => native ? `${APP_SCHEME}://open-setup/${encodeURIComponent(a.id)}` : `${location.origin}${location.pathname}#open-setup=${encodeURIComponent(a.id)}`;
const openUrlFor = a => (a.open_url && /^[a-z][a-z0-9+.-]*:/i.test(a.open_url) && !/^(javascript|data|vbscript):/i.test(a.open_url) ? a.open_url
  : `shortcuts://x-callback-url/run-shortcut?name=${encodeURIComponent(shortcutName(a))}&input=text&text=${encodeURIComponent(a.name)}&x-error=${encodeURIComponent(backUrl(a))}`);
// Only an app you confirmed ("I've made it") goes straight to Shortcuts; every other one shows the setup first.
const shortcutReady = a => !!(prefs.openReady || {})[a.id];
function markShortcutReady(a, v = true) { prefs.openReady = { ...(prefs.openReady || {}), [a.id]: v }; if (!v) delete prefs.openReady[a.id]; savePrefs(); }
// what gets copied: the Shortcut's exact name (paste it as the name), or a full prompt for Siri / ChatGPT
const shortcutPrompt = a => `Create a shortcut in the Shortcuts app named "${shortcutName(a)}" with exactly one action: Open App → ${a.name} (the copy named "${a.name}" on my home screen). Turn off "Show When Run".`;
// the small button under Open: copy "Open X" and jump to a new shortcut in Shortcuts
async function copyShortcutName(a) {
  const name = shortcutName(a);
  const ok = await copyText(name);
  notify(ok ? `Copied “${name}”. In Shortcuts: Add Action → Open App → ${a.name}, then rename → Paste` : 'Copy failed', { app: a.name, icon: iconSrc(a.icon), type: ok ? 'ok' : 'error' });
  if (ok && isIOS()) setTimeout(() => { location.href = 'shortcuts://create-shortcut'; }, 900);
}
const shortcutTools = a => !a.open_url && h('div', { class: 'open-tools' },
  h('button', { class: 'mini-btn green', onclick: e => { e.stopPropagation(); copyShortcutName(a); } }, `⧉ Copy “${shortcutName(a)}”`),
  h('button', { class: 'mini-btn', text: 'Set up…', onclick: e => { e.stopPropagation(); document.querySelectorAll('.ctx-layer').forEach(n => n.remove()); openAppGuide(a); } }));
function openApp(a) {
  if (!a.open_url && !shortcutReady(a)) { copyText(shortcutName(a)); openAppGuide(a, { copiedName: true }); return; }
  if (!isIOS() && !a.open_url) {
    alertBox({ title: 'Open App works on iPhone', message: `On your iPhone, Open runs the Shortcut “${shortcutName(a)}”, which opens ${a.name}. This browser isn't an iPhone, so there's nothing to open here.` });
    return;
  }
  location.href = openUrlFor(a);
}
function openAppGuide(a, { missing = false, copiedName = false } = {}) {
  const name = shortcutName(a);
  const step = (n, title, sub) => h('div', { class: 'row' }, h('div', { class: 'row-icon', style: 'background:var(--blue)', text: String(n) }),
    h('div', { class: 'grow' }, h('div', { class: 'title', text: title }), sub && h('div', { class: 'sub', text: sub })));
  const copied = h('div', { class: 'copied-note' + (copiedName ? ' show' : '') }, copiedName ? `✓ “${name}” is already copied` : '');
  const copyThen = async (text, what, go) => {
    await copyText(text);
    copied.textContent = `✓ Copied ${what}`;
    copied.classList.add('show');
    if (go) setTimeout(() => { location.href = 'shortcuts://create-shortcut'; }, 350);
  };
  const s = openSheet({
    title: 'Set up Open App', full: true,
    right: h('button', { class: 'link-btn', text: 'Close', onclick: () => s.close() }),
    body: h('div', {},
      h('div', { class: 'detail-head' }, h('img', { class: 'guide-icon', src: iconSrc(a.icon), alt: '' }), h('h2', { text: `Open ${a.name}` }),
        missing && h('div', { class: 'guide-missing', text: `Shortcuts couldn't find “${name}” yet. Make it once (about 20 seconds) and Open works from then on.` }),
        h('div', { class: 'sub', style: 'color:var(--label-2);font-size:14px;margin:4px 16px 0', text: 'Your copies share one game, so iOS can only tell them apart by their home-screen name. A tiny Shortcut per app does the opening.' })),
      h('div', { class: 'shortcut-name' }, h('span', { text: 'Shortcut name' }), h('b', { text: name })),
      h('button', { class: 'btn green', text: '⧉ Copy name & open Shortcuts', onclick: () => copyThen(name, `“${name}”: paste it as the shortcut's name`, true) }),
      copied,
      h('div', { class: 'group', style: 'margin-top:16px' },
        step(1, 'In Shortcuts, tap ＋ (new shortcut)', 'The button above copies the name and opens Shortcuts'),
        step(2, 'Add Action → search “Open App”', `Tap “App” and pick ${a.name} (the copy with that name on your home screen)`),
        step(3, 'Tap the name at the top → Rename → Paste', `It must read exactly “${name}”`),
        step(4, 'Tap Done, come back and tap Open', 'Shortcuts runs and the right copy opens')),
      h('div', { class: 'group', style: 'margin-top:12px' },
        h('div', { class: 'row tap', onclick: () => copyThen(shortcutPrompt(a), 'the full prompt (for Siri, ChatGPT or notes)', false) },
          h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '✦' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy full prompt' }), h('div', { class: 'sub', text: shortcutPrompt(a) })))),
      h('div', { class: 'group-foot', text: `Names follow the pattern in Settings → Open App (now “${prefs.openTemplate || 'Open {name}'}”). Settings → Open App can also copy every app's shortcut name at once.` }),
      h('button', { class: 'btn', style: 'margin-top:10px', text: `I've made it: open ${a.name}`, onclick: () => { markShortcutReady(a); s.close(); openApp(a); } })),
  });
}
// back from Shortcuts with "shortcut not found": show the setup with the name ready to copy
function checkOpenSetupHash() {
  const m = /#open-setup=([^&]+)/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  const a = appById(decodeURIComponent(m[1]));
  if (!a) return;
  markShortcutReady(a, false);
  openAppGuide(a, { missing: true });
}
window.addEventListener('hashchange', checkOpenSetupHash);

async function promptBox(title, message, { value = '', placeholder = '', ok = 'OK', max = 40 } = {}) {
  const input = h('input', { value, placeholder, maxlength: max, autocomplete: 'off', spellcheck: false });
  setTimeout(() => input.focus(), 60);
  // Enter = OK (the OK button is the last one in the box)
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.closest('.alert')?.querySelector('.a-btns button:last-child')?.click(); } });
  const v = await alertBox({ title, message, content: h('div', { class: 'field', style: 'margin-top:12px' }, input),
    buttons: [{ text: 'Cancel', value: false }, { text: ok, value: true, bold: true }] });
  return v ? input.value.trim() : null;
}
// apply the same change to several apps one by one (so one duplicate doesn't block the rest)
async function updateMany(ids, patchFor) {
  let ok = 0; const fails = [];
  for (const id of ids) {
    try { await S.be.updateApp(id, typeof patchFor === 'function' ? patchFor(appById(id)) : patchFor); ok++; }
    catch (e) { const n = appById(id)?.name || 'App'; fails.push(e.message.startsWith(n + ':') ? e.message : `${n}: ${e.message}`); }
  }
  await refresh();
  if (fails.length) alertBox({ title: `${fails.length} app${fails.length > 1 ? 's' : ''} not changed`, message: fails.slice(0, 4).join('\n') + (fails.length > 4 ? '\n…' : '') });
  return ok;
}
const fullBundle = a => a.bundle_prefix + a.bundle_suffix;
// Needs update = installed before the newest build was added on the install page
// (unless the companion recorded that the install already came from that build)
const isOutdated = a => !!(S.build && a.last_installed_at && new Date(a.last_installed_at) < new Date(S.build.uploaded_at)
  && !(a.installed_build_at && new Date(a.installed_build_at) >= new Date(S.build.uploaded_at)));
// ── MOD versions (the companion reads them off the install page) ──
const fmtDay = iso => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const curVersion = () => S.build?.version || null;
// the version an app is on: recorded at install, else worked out from which build was current when it was installed
function appVersion(a) {
  if (!a.last_installed_at) return null;
  if (a.installed_version) return a.installed_version;
  const t = new Date(a.last_installed_at);
  const b = S.builds.find(x => new Date(x.uploaded_at) <= t);
  return b?.version || null;
}
function appBuildAt(a) {
  if (a.installed_build_at) return a.installed_build_at;
  if (!a.last_installed_at) return null;
  const t = new Date(a.last_installed_at);
  return S.builds.find(x => new Date(x.uploaded_at) <= t)?.uploaded_at || null;
}
// Pull the link out of pasted text ("Play MONOPOLY GO! with me! Download it here: https://mply.io/Wv…" → the link)
function extractLinks(text) {
  const s = String(text || '');
  const trim = u => u.replace(/[)\].,;:!?'"»”’>]+$/u, '');
  const full = (s.match(/https?:\/\/[^\s<>"'`]+/gi) || []).map(trim);
  if (full.length) return [...new Set(full)];
  const bare = (s.match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"'`]*/gi) || []).map(trim);
  return [...new Set(bare)];
}
const cleanLink = v => { const l = extractLinks(v); return l.length ? l[0] : String(v || '').trim(); };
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
  // Browsers (especially on iPhone) can keep running an old cached copy after new files are uploaded:
  // look for a newer version now, every 10 minutes and whenever iGo comes back to the foreground.
  setTimeout(checkForUpdate, 3000);
  setInterval(checkForUpdate, 10 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
}

// ── Updates ─────────────────────────────────────────────────────
const APP_FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/igo.css',
  'js/app.js', 'js/backend.js', 'js/gen.js', 'js/ui.js', 'js/config.js', 'js/version.js', 'js/importer.js',
  'js/album.js', 'js/album-data.js', 'js/rewards.js', 'js/trading.js', 'js/branding.js', 'js/native.js'];
let updateOffered = '';
async function checkForUpdate() {
  try {
    const r = await fetch('js/version.js?t=' + Date.now(), { cache: 'no-store' });
    const m = r.ok && /IGO_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(await r.text());
    if (!m || m[1] === VERSION || m[1] === updateOffered) return;
    updateOffered = m[1];
    const go = await alertBox({
      title: 'Update available',
      message: `iGo ${m[1]} is ready (you're on ${VERSION}). Update now? Your apps are saved, nothing is lost.`,
      buttons: [{ text: 'Later', value: false }, { text: 'Update', value: true, bold: true }],
    });
    if (go) await applyUpdate();
  } catch { /* offline: try again later */ }
}
async function applyUpdate() {
  // re-download every file into the browser cache, then restart on the new copy
  await Promise.all(APP_FILES.map(f => fetch(f, { cache: 'reload' }).catch(() => {})));
  location.reload();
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
    h('div', { class: 'lock-brand' }, h('img', { src: brand.icon, 'data-brand': true, alt: '' }), 'iGo'), card);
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
  const saved = user.user_metadata?.igo_icon; // the icon chosen on any of your devices
  if (saved !== undefined && saved !== (prefs.appIcon || '')) { prefs.appIcon = validIcon(saved) ? saved : ''; savePrefs(); applyBrand(prefs.appIcon); }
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
  try { S.schemaOk = await S.be.schemaReady(); } catch { S.schemaOk = false; }
  await refresh();
  loadLinks();
  S.linkTimer = setInterval(loadLinks, 60e3);
}

function leaveHome() {
  S.user = null;
  S.unsub && S.unsub();
  clearInterval(S.linkTimer);
  document.querySelectorAll('.folder-layer,.ctx-layer').forEach(n => n.remove());
  S.apps = []; S.allApps = []; S.groups = []; S.profiles = []; S.jobs = []; S.knownApps = null; S.firstLoad = true; S.jobStatus.clear(); S.mode = 'normal'; S.selected.clear();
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
    const [apps, jobs, builds, groups, profiles] = await Promise.all([S.be.listApps(), S.be.listJobs(), S.be.listBuilds(),
      S.schemaOk ? S.be.listGroups().catch(() => S.groups) : Promise.resolve([]),
      S.schemaOk ? S.be.listProfiles().catch(() => S.profiles) : Promise.resolve([])]);
    S.allApps = apps; S.jobs = jobs; S.builds = builds || []; S.build = S.builds[0] || null; S.groups = groups || []; S.profiles = profiles || [];
    // sticker album, trades, free rewards: tables from schema 1.7 (an older database just has none yet)
    if (S.schemaOk) {
      const missing = e => { if (/album_counts|sticker_trades|profile_rewards|does not exist|schema cache/i.test(e.message || '')) S.playOk = false; return null; };
      const [albums, trades, rewards] = await Promise.all([S.be.listAlbums().catch(missing), S.be.listTrades().catch(missing), S.be.listRewards().catch(missing)]);
      if (albums && trades && rewards) S.playOk = true;
      S.albums = mergePending(albums || []); S.trades = trades || [];
      // the daily wheel is never more than a day away: a longer timer was misread (companion 1.7.0 took the season timer), so show it as ready
      S.rewards = (rewards || []).map(r => r.wheel_at && new Date(r.wheel_at) - Date.now() > 26 * 36e5 ? { ...r, wheel_at: null } : r);
    }
  } catch (e) {
    notify('Sync problem: ' + e.message, { type: 'error' });
    return;
  }
  if (S.space !== 'personal' && !S.groups.some(g => g.id === S.space)) { S.space = prefs.space = 'personal'; savePrefs(); }
  if (location.hash.includes('open-setup=')) setTimeout(checkOpenSetupHash, 0);
  S.apps = S.allApps.filter(a => inSpace(a));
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
  R.minis = h('div', { class: 'mini-row' });
  R.grid = h('div', { class: 'grid' });
  R.empty = h('div', { class: 'empty-home hidden' },
    h('img', { src: GIF, alt: '' }), h('div', { text: 'No apps yet.' }), h('div', { text: 'Tap Create in the dock to make your first one.' }));
  R.scroll = h('div', { class: 'home-scroll' }, R.widget, R.minis, R.grid, R.empty);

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
  R.dockProfiles = sys('sys-profiles', '👥', 'Profiles', openProfiles);
  R.dockSettings = sys('sys-settings', '⚙︎', 'Settings', openSettings);
  R.dock = h('div', { class: 'dock' }, R.dockCreate, R.dockQueue, R.dockUpdates, R.dockProfiles, R.dockSettings);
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
  setKids(R.left,
    S.be.demo && h('span', { class: 'demo-chip', title: 'Demo mode: apps are only saved in this browser', text: 'DEMO · not synced' }),
    S.groups.length > 0 && h('button', { class: 'space-pill', onclick: openSpaces, title: 'Switch between your apps and shared groups' },
      h('span', { text: curGroup() ? '👥' : '👤' }), h('b', { text: spaceLabel(S.space) }), h('span', { class: 'caret', text: '▾' })));
  R.left.className = 'home-left';
  renderWidget();
  // sticker album + free rewards widgets (only once you have game accounts, and the 1.7 tables exist)
  setKids(R.minis, S.schemaOk && S.playOk && S.profiles.length > 0 && [albumWidget(() => openAlbum()), rewardsWidget(() => openRewards())]);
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
    sub = `${curVersion() ? 'MOD ' + curVersion() : 'New build'} added ${relTime(S.build.uploaded_at)} · tap to update`;
  } else {
    w.classList.add('ok');
    kicker = 'All set';
    title = S.apps.length ? 'Everything is up to date' : 'Ready when you are';
    sub = S.build ? `${curVersion() ? 'MOD ' + curVersion() : 'Current build'} added ${relTime(S.build.uploaded_at)}` : 'Link the companion to track new builds';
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

// One app icon. inFolder: shown inside an open folder (always opens the app; no select/edit marks)
function appTile(a, { st = stats(), isNew = false, delay = null, inFolder = false, getCtx = null } = {}) {
  const mode = inFolder ? (getCtx && getCtx().editing() ? 'edit-folder' : 'normal') : S.mode;
  const j = S.jobByApp.get(a.id);
  const wrap = h('div', { class: 'icon-wrap' }, h('img', { class: 'icon', src: iconSrc(a.icon), alt: '', loading: 'lazy' }));
  if (j && j.status === 'queued') wrap.append(h('div', { class: 'ring queued' }));
  if (j && j.status === 'signing') wrap.append(ringSvg(st.cur && st.cur.id === j.id ? st.curFrac : 0.1));
  if (mode === 'normal') {
    if (j && j.status === 'failed') wrap.append(h('div', { class: 'badge', text: '!' }));
    else if (isOutdated(a) && !(j && ACTIVE.includes(j.status))) wrap.append(h('div', { class: 'badge upd', text: '↑' }));
    else if (j && j.status === 'signed' && j.finished_at && Date.now() - new Date(j.finished_at) < 30 * 60e3) wrap.append(h('div', { class: 'badge ok', text: '✓' }));
  }
  if (mode === 'edit') wrap.append(h('button', { class: 'minus', text: '−', onclick: e => { e.stopPropagation(); deleteApps([a.id]); } }));
  if (mode === 'select') wrap.append(h('div', { class: 'check' }));
  const nAcc = profilesOf(a.id).length;
  if (nAcc && mode !== 'select') wrap.append(h('div', { class: 'acct-dot', title: `${nAcc} saved account${nAcc > 1 ? 's' : ''}`, text: nAcc > 9 ? '9+' : String(nAcc) }));
  const el = h('div', {
    class: 'app' + (isNew ? ' pop' : '') + (mode === 'select' && S.selected.has(a.id) ? ' sel' : ''),
    'data-id': a.id, 'data-key': 'a:' + a.id,
    style: delay != null ? `animation-delay:${delay}ms` : null,
    onclick: () => {
      if (!clickOk()) return; // the tap that ended a hold or a drag
      if (mode === 'select') {
        if (S.selected.has(a.id)) S.selected.delete(a.id); else S.selected.add(a.id);
        el.classList.toggle('sel', S.selected.has(a.id));
        renderActionbar();
        return;
      }
      openDetail(a.id); // also in jiggle mode: tap an app to edit it
    },
  }, wrap, h('div', { class: 'label', text: a.name }), verTag(a, j));
  attachPress(el, { key: 'a:' + a.id, app: a }, getCtx || homeCtx);
  return el;
}
// under the name: the MOD version it's on, or an orange "Update" when a newer build was added
function verTag(a, j = S.jobByApp.get(a.id)) {
  if (j && ACTIVE.includes(j.status)) return null;
  if (isOutdated(a)) {
    const v = appVersion(a), nv = curVersion();
    return h('div', { class: 'ver upd', title: `Installed ${v || 'an older build'} · ${nv ? 'MOD ' + nv : 'a new build'} was added ${relTime(S.build.uploaded_at)}`, text: 'Update' });
  }
  const v = appVersion(a);
  return v ? h('div', { class: 'ver', title: `MOD ${v} · installed ${fmtDate(a.last_installed_at)}`, text: v }) : null;
}

// A folder on the home screen: mini icons, a badge for apps needing an update
function folderTile(name, { isNew = false, delay = null } = {}) {
  const apps = folderApps(name);
  const wrap = h('div', { class: 'icon-wrap' }, h('div', { class: 'folder-icon' }, apps.slice(0, 9).map(a => h('img', { src: iconSrc(a.icon), alt: '' }))));
  const busy = apps.some(a => ACTIVE.includes(S.jobByApp.get(a.id)?.status));
  const outd = apps.filter(a => isOutdated(a) && !ACTIVE.includes(S.jobByApp.get(a.id)?.status)).length;
  if (S.mode === 'normal') {
    if (busy) wrap.append(h('div', { class: 'badge ok', text: '⏳' }));
    else if (outd) wrap.append(h('div', { class: 'badge upd', text: String(outd) }));
  }
  if (S.mode === 'select') wrap.append(h('div', { class: 'check' }));
  const all = apps.length > 0 && apps.every(a => S.selected.has(a.id));
  const some = apps.some(a => S.selected.has(a.id));
  const el = h('div', {
    class: 'app folder' + (isNew ? ' pop' : '') + (S.mode === 'select' ? (all ? ' sel' : some ? ' part' : '') : ''),
    'data-key': 'f:' + name,
    style: delay != null ? `animation-delay:${delay}ms` : null,
    onclick: () => {
      if (!clickOk()) return;
      if (S.mode === 'select') { apps.forEach(a => (all ? S.selected.delete(a.id) : S.selected.add(a.id))); renderGrid(); renderActionbar(); return; }
      openFolder(name);
    },
  }, wrap, h('div', { class: 'label', text: name }));
  attachPress(el, { key: 'f:' + name, folder: name }, homeCtx);
  return el;
}

function renderGrid({ force = false } = {}) {
  if (!R.grid) return;
  if ((D.cur || D.settling) && !force) { D.dirty = true; return; } // don't redraw under a finger that's dragging
  const st = stats();
  const f = S.filter;
  const first = S.knownApps == null;
  if (first) S.knownApps = new Set();
  let i = 0;
  const seen = key => { const n = !S.knownApps.has(key); S.knownApps.add(key); return n; };
  const delay = isNew => (isNew && first ? Math.min(i++ * 30, 600) : null);
  let tiles;
  if (f) { // searching: every match, folders opened up
    tiles = S.apps.slice().sort(byOrder).filter(a => a.name.toLowerCase().includes(f) || fullBundle(a).toLowerCase().includes(f) || (a.folder || '').toLowerCase().includes(f)
      || profilesOf(a.id).some(p => (p.name || '').toLowerCase().includes(f) || (p.mgo_code || '').toLowerCase().includes(f)))
      .map(a => { const n = seen(a.id); return appTile(a, { st, isNew: n, delay: delay(n) }); });
  } else {
    tiles = homeItems().map(it => {
      const n = seen(it.app ? it.app.id : 'folder:' + it.name);
      return it.app ? appTile(it.app, { st, isNew: n, delay: delay(n) }) : folderTile(it.name, { isNew: n, delay: delay(n) });
    });
  }
  R.grid.replaceChildren(...tiles);
  R.empty.classList.toggle('hidden', S.apps.length > 0);
}

// ════════════════════════════════════════════════════════════════
//  Hold & drag (like the iPhone home screen)
//  · hold an icon → menu (accounts + quick actions); keep holding and move → jiggle mode + drag
//  · in jiggle mode: drag to reorder, drop an app on an app → new folder, on a folder → into it
//  · inside an open folder: drag to reorder, drag out of the folder → back on the home screen
// ════════════════════════════════════════════════════════════════
const D = { cur: null, hold: false, settling: false, dirty: false, noClickUntil: 0 };
const clickOk = () => Date.now() > D.noClickUntil;
// stop the page scrolling while a finger is holding / dragging an icon
document.addEventListener('touchmove', e => { if (D.cur || D.hold) e.preventDefault(); }, { passive: false });
const buzz = () => { if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(10); };

function homeCtx() {
  return {
    grid: R.grid, scroller: R.scroll, merge: true,
    canPress: () => S.mode !== 'select',
    canDrag: () => !S.filter,
    editing: () => S.mode === 'edit',
    enterEdit: () => { S.mode = 'edit'; R.home.classList.add('editing'); R.pill.textContent = 'Done'; R.pill.classList.add('on'); D.dirty = true; },
    onDrop: (st, mergeKey) => (mergeKey ? mergeOnto(st.item.app, mergeKey) : (st.moved || st.exited) ? reorderHome(st.item) : null),
  };
}

function attachPress(el, item, getCtx) {
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('pointerdown', e => {
    if ((e.button && e.button !== 0) || D.cur || e.target.closest('.minus')) return;
    const ctx = getCtx();
    if (!ctx.canPress()) return;
    const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
    const editing = ctx.editing();
    let fired = false, menu = null;
    if (editing) D.hold = true;
    let timer = editing ? null : setTimeout(() => {
      timer = null; fired = true; D.hold = true; buzz();
      menu = openContextMenu(el, item, ctx);
    }, 480);
    const move = ev => {
      if (ev.pointerId !== pid) return;
      const d = Math.hypot(ev.clientX - sx, ev.clientY - sy);
      if (timer && d > 8) { done(); return; } // a scroll, not a hold
      if ((editing && d > 6) || (fired && d > 14)) {
        if (!ctx.canDrag()) return;
        if (!S.schemaOk) { done(); if (menu) menu.close(true); needsSchema(); return; }
        done(true);
        if (menu) menu.close(true);
        if (!ctx.editing()) ctx.enterEdit();
        startDrag(el, ev, ctx, item);
      }
    };
    const up = ev => { if (ev.pointerId !== pid) return; if (fired) D.noClickUntil = Date.now() + 450; done(); };
    function done(keepHold) {
      clearTimeout(timer); timer = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!keepHold) D.hold = false;
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

function startDrag(el, ev, ctx, item) {
  const scr = $('.screen'), sr = scr.getBoundingClientRect(), k = sr.width / scr.offsetWidth || 1;
  const r = el.getBoundingClientRect();
  const ghost = el.cloneNode(true);
  ghost.classList.remove('sel', 'part', 'pop', 'ctx-src');
  ghost.classList.add('drag-ghost');
  ghost.removeAttribute('style');
  ghost.querySelectorAll('.minus,.badge,.check,.acct-dot').forEach(n => n.remove());
  ghost.style.width = r.width / k + 'px';
  scr.append(ghost);
  const st = { el, item, ctx, ghost, sr, k, ox: ev.clientX - r.left, oy: ev.clientY - r.top, x: ev.clientX, y: ev.clientY,
    pid: ev.pointerId, merge: null, mergeCand: null, mergeT: null, pending: null, pendT: null, moved: false, exited: false };
  D.cur = st; D.hold = true;
  el.classList.add('drag-src');
  placeGhost(st);
  window.addEventListener('pointermove', dragMove, { passive: false });
  window.addEventListener('pointerup', dragEnd);
  window.addEventListener('pointercancel', dragEnd);
  const scroll = () => {
    if (D.cur !== st) return;
    const sc = st.ctx.scroller;
    if (sc) {
      const b = sc.getBoundingClientRect();
      const v = st.y < b.top + 60 ? -8 : st.y > b.bottom - 90 ? 8 : 0;
      if (v) { sc.scrollTop += v; hitTest(st); }
    }
    st.raf = requestAnimationFrame(scroll);
  };
  st.raf = requestAnimationFrame(scroll);
}
const placeGhost = st => {
  st.ghost.style.left = (st.x - st.ox - st.sr.left) / st.k + 'px';
  st.ghost.style.top = (st.y - st.oy - st.sr.top) / st.k + 'px';
};
function dragMove(ev) {
  const st = D.cur;
  if (!st || ev.pointerId !== st.pid) return;
  ev.preventDefault();
  st.x = ev.clientX; st.y = ev.clientY;
  placeGhost(st);
  if (st.ctx.panel && st.ctx.onExit) {
    const p = st.ctx.panel.getBoundingClientRect();
    if (st.x < p.left - 6 || st.x > p.right + 6 || st.y < p.top - 6 || st.y > p.bottom + 6) { st.ctx.onExit(st); return; }
  }
  hitTest(st);
}
function clearMerge(st) {
  clearTimeout(st.mergeT); st.mergeT = null; st.mergeCand = null;
  if (st.merge) { st.merge.classList.remove('merge-target'); st.merge = null; st.ghost.classList.remove('merging'); }
}
function hitTest(st) {
  const { x, y } = st;
  const kids = [...st.ctx.grid.children].filter(t => t !== st.el && t.dataset.key);
  let target = null, zone = null;
  for (const t of kids) {
    const r = t.getBoundingClientRect();
    if (x < r.left - 3 || x > r.right + 3 || y < r.top - 10 || y > r.bottom + 10) continue;
    target = t;
    const w = t.querySelector('.icon-wrap').getBoundingClientRect(), m = w.width * 0.2;
    zone = st.ctx.merge && st.item.app && x > w.left + m && x < w.right - m && y > w.top + m && y < w.bottom - m ? 'merge'
      : x < r.left + r.width / 2 ? 'before' : 'after';
    break;
  }
  if (zone === 'merge') {
    if (st.mergeCand !== target) {
      clearMerge(st);
      st.mergeCand = target;
      st.mergeT = setTimeout(() => { st.merge = target; target.classList.add('merge-target'); st.ghost.classList.add('merging'); buzz(); }, 260);
    }
    clearTimeout(st.pendT); st.pending = null;
    return;
  }
  clearMerge(st);
  if (!target) { // below / after the last icon: move to the end
    const last = kids[kids.length - 1];
    if (!last) return;
    const r = last.getBoundingClientRect();
    if (y > r.bottom || (y > r.top && x > r.right)) queueMove(st, last, 'after');
    return;
  }
  queueMove(st, target, zone);
}
function queueMove(st, target, zone) {
  if (zone === 'before' ? target.previousElementSibling === st.el : target.nextElementSibling === st.el) { clearTimeout(st.pendT); st.pending = null; return; }
  const sig = target.dataset.key + zone;
  if (st.pending === sig) return;
  st.pending = sig;
  clearTimeout(st.pendT);
  st.pendT = setTimeout(() => { st.pending = null; if (D.cur === st && target.isConnected) flipMove(st, target, zone); }, 110);
}
// move the dragged icon's slot and slide the others into place
function flipMove(st, target, zone) {
  const grid = st.ctx.grid, kids = [...grid.children];
  const before = new Map(kids.map(c => [c, c.getBoundingClientRect()]));
  grid.insertBefore(st.el, zone === 'before' ? target : target.nextSibling);
  st.moved = true;
  for (const c of kids) {
    if (c === st.el) continue;
    const a = before.get(c), b = c.getBoundingClientRect();
    const dx = (a.left - b.left) / st.k, dy = (a.top - b.top) / st.k;
    if (dx || dy) c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}
function dragEnd(ev) {
  const st = D.cur;
  if (!st || (ev && ev.pointerId !== st.pid)) return;
  window.removeEventListener('pointermove', dragMove);
  window.removeEventListener('pointerup', dragEnd);
  window.removeEventListener('pointercancel', dragEnd);
  cancelAnimationFrame(st.raf); clearTimeout(st.pendT); clearTimeout(st.mergeT);
  D.cur = null; D.hold = false; D.settling = true; D.noClickUntil = Date.now() + 400;
  const merge = st.merge;
  if (merge) merge.classList.remove('merge-target');
  // fly the icon into its slot (or into the folder it was dropped on)
  const dest = (merge || st.el).querySelector('.icon-wrap').getBoundingClientRect();
  const gw = st.ghost.querySelector('.icon-wrap').getBoundingClientRect();
  const dx = (dest.left - gw.left) / st.k, dy = (dest.top - gw.top) / st.k;
  const anim = st.ghost.animate([{ transform: 'scale(1.12)' }, { transform: `translate(${dx}px,${dy}px) scale(${merge ? 0.4 : 1})`, opacity: merge ? 0 : 1 }],
    { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
  const finish = async () => {
    st.ghost.remove();
    st.el.classList.remove('drag-src');
    try { await st.ctx.onDrop(st, merge ? merge.dataset.key : null); }
    catch (e) { alertBox({ title: 'Could not save that change', message: e.message }); refresh(); }
    finally {
      D.settling = false;
      D.dirty = false;
      renderHome();
      S.live.forEach(f => f());
    }
  };
  anim.onfinish = finish;
}

// Save order / folder changes: show them at once, then write them to the database
async function saveChanges(changes) {
  if (!changes.length) return;
  for (const [id, patch] of changes) { const a = appById(id); if (a) Object.assign(a, patch); }
  S.apps = S.allApps.filter(a => inSpace(a));
  if (!D.settling) { renderHome(); S.live.forEach(f => f()); }
  for (let i = 0; i < changes.length; i += 8) {
    await Promise.all(changes.slice(i, i + 8).map(([id, patch]) => S.be.updateApp(id, patch)));
  }
}
// where the dragged item landed on the home screen → its new sort_order
async function reorderHome(item) {
  const keys = [...R.grid.children].map(c => c.dataset.key).filter(Boolean);
  const items = new Map(homeItems().map(it => [it.key, it]));
  const i = keys.indexOf(item.key);
  if (i < 0) return;
  const prev = i > 0 ? items.get(keys[i - 1])?.k : null, next = i < keys.length - 1 ? items.get(keys[i + 1])?.k : null;
  if (prev != null && next != null && !(next - prev > 1e-6)) return renumberHome(keys, item); // no room left between them
  const nk = prev == null && next == null ? 1 : prev == null ? next - 1 : next == null ? prev + 1 : (prev + next) / 2;
  const it = items.get(item.key);
  if (!it) return;
  await saveChanges(it.app ? [[it.app.id, { sort_order: nk, folder: null }]] : it.apps.map(a => [a.id, { sort_order: keyOf(a) + (nk - it.k) }]));
}
async function renumberHome(keys, item) {
  const items = new Map(homeItems().map(it => [it.key, it]));
  const changes = [];
  keys.forEach((key, j) => {
    const it = items.get(key), nk = (j + 1) * 1024;
    if (!it) return;
    if (it.app) changes.push([it.app.id, { sort_order: nk, ...(key === item.key ? { folder: null } : {}) }]);
    else it.apps.forEach((a, n) => changes.push([a.id, { sort_order: nk + n * 0.01 }]));
  });
  await saveChanges(changes);
}
// "MilanoA3" + "MilanoA7" → "MilanoA"; otherwise "Folder"
function suggestFolderName(a, b) {
  const x = a.replace(/[\s_-]*\d+$/, ''), y = b.replace(/[\s_-]*\d+$/, '');
  let n = 0;
  while (n < x.length && n < y.length && x[n].toLowerCase() === y[n].toLowerCase()) n++;
  const p = x.slice(0, n).replace(/[\s_-]+$/, '').slice(0, 26);
  return p.length >= 3 ? p : 'Folder';
}
function uniqueFolderName(n) {
  const taken = new Set(foldersOf(S.apps).map(f => f.toLowerCase()));
  if (!taken.has(n.toLowerCase())) return n;
  for (let i = 2; ; i++) { const c = `${n.slice(0, 26)} ${i}`; if (!taken.has(c.toLowerCase())) return c; }
}
// an app dropped on an app → new folder with both; on a folder → into it (at the end)
async function mergeOnto(app, targetKey) {
  if (!app) return;
  if (targetKey.startsWith('f:')) {
    const name = targetKey.slice(2);
    const max = Math.max(...folderApps(name).map(keyOf));
    await saveChanges([[app.id, { folder: name, sort_order: max + 1 }]]);
    notify(`Moved ${app.name} into ${name}`, { app: 'Folders', icon: iconSrc(app.icon) });
    return;
  }
  const other = appById(targetKey.slice(2));
  if (!other || other.id === app.id) return;
  const name = uniqueFolderName(suggestFolderName(other.name, app.name));
  await saveChanges([[other.id, { folder: name }], [app.id, { folder: name, sort_order: keyOf(other) + 1e-3 }]]);
  setTimeout(() => openFolder(name, { rename: true }), 60);
}

// ── Hold menu: the app's accounts + quick actions ──
function openContextMenu(el, item, ctx) {
  const scr = $('.screen'), sr = scr.getBoundingClientRect(), k = sr.width / scr.offsetWidth || 1;
  const srcWrap = el.querySelector('.icon-wrap');
  const wr = srcWrap.getBoundingClientRect();
  const layer = h('div', { class: 'ctx-layer' });
  const icon = srcWrap.cloneNode(true);
  icon.querySelectorAll('.minus,.check,.acct-dot').forEach(n => n.remove());
  icon.className = 'icon-wrap ctx-icon';
  icon.style.left = (wr.left - sr.left) / k + 'px';
  icon.style.top = (wr.top - sr.top) / k + 'px';
  let closed = false;
  const close = instant => {
    if (closed) return;
    closed = true;
    el.classList.remove('ctx-src');
    layer.classList.add('out');
    setTimeout(() => layer.remove(), instant ? 0 : 200);
  };
  const act = (label, sym, fn, cls = '') => h('button', { class: 'ctx-act ' + cls, onclick: () => { close(); fn(); } }, h('span', { text: label }), h('span', { class: 'sym', text: sym }));
  let body;
  if (item.app) {
    const a = item.app;
    const accts = profilesOf(a.id);
    const j = S.jobByApp.get(a.id);
    const busy = j && ACTIVE.includes(j.status);
    body = [
      h('div', { class: 'ctx-sec' },
        h('div', { class: 'ctx-title' }, h('b', { text: a.name }), h('span', { text: accts.length ? `${accts.length} account${accts.length > 1 ? 's' : ''}` : 'No accounts yet' })),
        a.last_installed_at && h('button', { class: 'ctx-open', onclick: () => { close(); openApp(a); } }, h('span', { text: '▶' }), ' Open App'),
        a.last_installed_at && shortcutTools(a),
        accts.slice(0, 4).map(p => h('div', { class: 'ctx-acct', onclick: () => { close(); openAccounts(a.id); } },
          avatarEl(p, 30),
          h('div', { class: 'grow' }, h('div', { class: 'an', text: p.name || 'Unnamed account' }), p.mgo_code && h('div', { class: 'ac mono', text: p.mgo_code })),
          p.mgo_code && h('button', { class: 'mini-btn', text: 'Copy', onclick: async e => { e.stopPropagation(); notify(await copyText(p.mgo_code) ? `Copied ${p.mgo_code}` : 'Copy failed', { app: p.name || a.name }); } }))),
        accts.length > 4 && h('button', { class: 'ctx-more', text: `See all ${accts.length} accounts`, onclick: () => { close(); openAccounts(a.id); } }),
        h('button', { class: 'ctx-add', onclick: () => { close(); openProfileEditor(a.id); } }, '＋ Add account')),
      h('div', { class: 'ctx-sec' },
        accts.length > 0 && act('Accounts', '👤', () => openAccounts(a.id)),
        act('Edit App', '✎', () => openDetail(a.id)),
        act('Change Icon', '🖼', () => openIconSheet(a.id)),
        !busy && act(isOutdated(a) ? 'Update' : a.last_installed_at ? 'Install Again' : 'Install', '⤓', () => enqueue([a.id])),
        act(a.folder ? 'Folder & Space…' : 'Move to Folder…', '📁', () => openMove([a.id]))),
      h('div', { class: 'ctx-sec' },
        !ctx.panel && act('Edit Home Screen', '▦', () => setMode('edit')),
        act('Delete App', '🗑', () => deleteApps([a.id]), 'red')),
    ];
  } else {
    const name = item.folder, apps = folderApps(name);
    const outd = apps.filter(isOutdated);
    body = [h('div', { class: 'ctx-sec' },
      h('div', { class: 'ctx-title' }, h('b', { text: name }), h('span', { text: `${apps.length} apps` })),
      act('Open', '▢', () => openFolder(name)),
      act('Rename', '✎', () => openFolder(name, { rename: true })),
      outd.length > 0 && act(`Update ${outd.length}`, '↑', () => enqueue(outd.map(x => x.id))),
      act(`Install all ${apps.length}`, '⤓', () => enqueue(apps.map(x => x.id))),
      act('Edit Home Screen', '▦', () => setMode('edit')),
      act('Remove Folder', '⊖', async () => {
        if (!await confirmBox(`Remove "${name}"?`, 'The apps move back onto the home screen. Nothing is deleted.', 'Remove')) return;
        await updateMany(apps.map(x => x.id), { folder: null });
      }, 'red'))];
  }
  const menu = h('div', { class: 'ctx-menu' }, body);
  layer.append(icon, menu);
  layer.addEventListener('click', e => { if (e.target === layer && clickOk()) close(); });
  scr.append(layer);
  el.classList.add('ctx-src');
  const W = scr.offsetWidth, H = scr.offsetHeight, mw = menu.offsetWidth, mh = menu.offsetHeight;
  const il = (wr.left - sr.left) / k, it = (wr.top - sr.top) / k, ib = (wr.bottom - sr.top) / k;
  let top = ib + 14, above = false;
  if (top + mh > H - 14) { top = it - mh - 14; above = true; }
  if (top < 14) { top = Math.max(14, H - mh - 14); }
  menu.style.left = Math.min(Math.max(12, il - 8), W - mw - 12) + 'px';
  menu.style.top = top + 'px';
  menu.style.transformOrigin = `${il - parseFloat(menu.style.left) + 30}px ${above ? '100%' : '0'}`;
  return { close };
}

// iOS-style open folder: big title (tap to rename), its apps, and one-tap install buttons
function openFolder(name, { rename = false } = {}) {
  document.querySelectorAll('.folder-layer').forEach(n => n.remove());
  let cur = name;
  let editing = S.mode === 'edit';
  const layer = h('div', { class: 'folder-layer' + (editing ? ' editing' : '') });
  const title = h('input', { class: 'folder-title', value: name, maxlength: 30, spellcheck: false, title: 'Tap to rename' });
  const grid = h('div', { class: 'grid folder-grid' });
  const actions = h('div', { class: 'folder-actions' });
  const panel = h('div', { class: 'folder-panel' });
  let closed = false;
  const close = instant => {
    if (closed) return;
    closed = true;
    S.live.delete(render);
    if (instant) { layer.remove(); return; }
    layer.classList.add('out'); setTimeout(() => layer.remove(), 260);
  };
  layer.addEventListener('click', e => { if (e.target === layer && clickOk()) close(); });
  title.addEventListener('keydown', e => { if (e.key === 'Enter') title.blur(); });
  // long folder names: shrink the text until the whole name fits
  const fitTitle = () => {
    let fs = 26;
    title.style.fontSize = fs + 'px';
    while (fs > 13 && title.scrollWidth > title.clientWidth + 1) { fs -= 1; title.style.fontSize = fs + 'px'; }
  };
  title.addEventListener('input', fitTitle);
  title.addEventListener('change', async () => {
    const v = title.value.trim();
    if (!validFolder(v) || v === cur) { title.value = cur; return; }
    if (foldersOf(S.apps).some(f => f.toLowerCase() === v.toLowerCase() && f !== cur)) { notify(`There's already a folder called ${v}`, { type: 'error' }); title.value = cur; return; }
    const ids = folderApps(cur).map(a => a.id);
    cur = v;
    await updateMany(ids, { folder: v });
  });
  const go = async list => { close(); await enqueue(list.map(a => a.id)); openQueue(); };
  // dragging inside the folder; dragging out of it puts the app back on the home screen
  const ctx = {
    grid, panel, scroller: panel, merge: false,
    canPress: () => true, canDrag: () => true,
    editing: () => editing,
    enterEdit: () => { editing = true; layer.classList.add('editing'); },
    onDrop: st => (st.moved ? reorderFolder(cur) : null),
    onExit: st => {
      const a = st.item.app;
      close(true);
      a.folder = null; // for now; saved when it's dropped
      a.sort_order = Math.max(...S.apps.map(keyOf)) + 1;
      if (S.mode !== 'edit') homeCtx().enterEdit();
      renderGrid({ force: true });
      const el = R.grid.querySelector(`[data-key="a:${a.id}"]`);
      if (!el) return;
      st.el = el; el.classList.add('drag-src');
      st.ctx = homeCtx(); st.item = { key: 'a:' + a.id, app: a }; st.moved = true; st.exited = true;
      hitTest(st);
    },
  };
  // keep the same sort numbers, hand them out in the new order (so the folder stays where it is on the home screen)
  async function reorderFolder(fname) {
    const ids = [...grid.children].map(c => c.dataset.key).filter(Boolean).map(k => k.slice(2));
    const vals = folderApps(fname).map(keyOf).sort((x, y) => x - y);
    for (let i = 1; i < vals.length; i++) if (vals[i] <= vals[i - 1]) vals[i] = vals[i - 1] + 1e-4;
    await saveChanges(ids.map((id, i) => [id, { sort_order: vals[i] }]).filter(([id, p]) => keyOf(appById(id)) !== p.sort_order));
  }
  function render() {
    if (D.cur || D.settling) return;
    const apps = folderApps(cur);
    if (!apps.length) { close(); return; }
    const st = stats();
    grid.replaceChildren(...apps.map(a => appTile(a, { st, inFolder: true, getCtx: () => ctx })));
    const outd = apps.filter(a => isOutdated(a) && !ACTIVE.includes(S.jobByApp.get(a.id)?.status));
    setKids(actions,
      h('div', { class: 'btn-row' },
        outd.length > 0 && h('button', { class: 'btn small', style: 'background:var(--orange);color:#241400', text: `Update ${outd.length}`, onclick: () => go(outd) }),
        h('button', { class: 'btn small', text: `Install all ${apps.length}`, onclick: () => go(apps) })),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small gray', text: 'Select…', onclick: () => { close(); setMode('select'); S.selected = new Set(apps.map(a => a.id)); renderHome(); } }),
        h('button', { class: 'btn small gray', text: 'Copy to…', onclick: () => openMove(apps.map(a => a.id), { copy: true }) }),
        h('button', { class: 'btn small gray', text: '＋ New', onclick: () => { close(); openCreate({ folder: cur }); } })),
      h('div', { class: 'folder-hint', text: editing ? 'Drag to rearrange · drag out of the folder to take an app out' : 'Hold an app for its accounts · hold and drag to rearrange' }),
      h('button', { class: 'link-btn', style: 'display:block;margin:8px auto 0;font-size:13px', text: 'Remove folder (keeps the apps)', onclick: async () => {
        if (!await confirmBox(`Remove "${cur}"?`, 'The apps move back onto the home screen. Nothing is deleted.', 'Remove')) return;
        await updateMany(apps.map(a => a.id), { folder: null });
      } }));
  }
  panel.append(title, grid, actions);
  layer.append(panel);
  $('.screen').append(layer);
  S.live.add(render);
  render();
  fitTitle();
  title.addEventListener('blur', () => setTimeout(fitTitle, 0));
  if (rename) setTimeout(() => { title.focus(); title.select(); }, 350);
}

// Pick which space the home screen shows
function openSpaces() {
  const row = (id, icon, label, sub) => h('div', { class: 'row tap', onclick: () => { s.close(); switchSpace(id); } },
    h('div', { class: 'row-icon', style: `background:${id === 'personal' ? 'var(--blue)' : 'var(--purple)'}`, text: icon }),
    h('div', { class: 'grow' }, h('div', { class: 'title', text: label }), h('div', { class: 'sub', text: sub })),
    S.space === id ? h('span', { style: 'color:var(--blue);font-weight:700', text: '✓' }) : null);
  const count = sp => S.allApps.filter(a => inSpace(a, sp)).length;
  const s = openSheet({
    title: 'Spaces', right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {},
      h('div', { class: 'group' },
        row('personal', '👤', 'Personal', `${count('personal')} apps · only you`),
        ...S.groups.map(g => row(g.id, '👥', g.name, `${count(g.id)} apps · ${g.members.length} ${g.members.length === 1 ? 'person' : 'people'}`))),
      h('button', { class: 'btn gray', text: 'Manage shared groups', onclick: () => { s.close(); openGroups(); } })),
  });
}
function switchSpace(id) {
  S.space = prefs.space = id; savePrefs();
  S.apps = S.allApps.filter(a => inSpace(a));
  S.knownApps = null; S.selected.clear(); S.mode = 'normal';
  renderHome();
  notify(`Showing ${spaceLabel(id)}`, { app: 'Spaces' });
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
      failedIds.length > 0 && h('button', { text: `Failed (${failedIds.length})`, onclick: () => pickSet(failedIds.map(a => a.id)) }),
      ...foldersOf(S.apps).map(f => { const ids = S.apps.filter(a => a.folder === f).map(a => a.id); return h('button', { text: `📁 ${f} (${ids.length})`, onclick: () => pickSet(ids) }); })),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn red', style: 'flex:0 0 76px', disabled: !n, text: 'Delete', onclick: () => deleteApps([...S.selected]) }),
      h('button', { class: 'btn gray', style: 'flex:0 0 84px', disabled: !n, text: 'Move…', title: 'Put in a folder, or move / copy to another space', onclick: () => openMove([...S.selected]) }),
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
//  Move / copy apps: folders and spaces
// ════════════════════════════════════════════════════════════════
// copy: make copies (same name + bundle ID) instead of moving. target: preselected space id.
function openMove(ids, { copy = false, target = null } = {}) {
  if (needsSchema()) return;
  const apps = ids.map(appById).filter(Boolean);
  if (!apps.length) return;
  const spaceOf = a => a.group_id || 'personal';
  const from = apps.every(a => spaceOf(a) === spaceOf(apps[0])) ? spaceOf(apps[0]) : S.space;
  const same = apps.every(a => (a.folder || null) === (apps[0].folder || null));
  const M = { copy, space: target || from, folder: undefined }; // folder: undefined = keep each app's folder, null = none, 'X' = folder X
  const body = h('div');
  const go = h('button', { class: 'btn' });
  const count = sp => S.allApps.filter(a => inSpace(a, sp)).length;
  const opt = (on, label, sub, onclick, icon, color) => h('div', { class: 'row tap', onclick },
    icon && h('div', { class: 'row-icon', style: `background:${color || 'var(--blue)'}`, text: icon }),
    h('div', { class: 'grow' }, h('div', { class: 'title', text: label }), sub && h('div', { class: 'sub', text: sub })),
    h('div', { class: 'check-circle' + (on ? ' on' : '') }));
  const modeSeg = seg([{ label: 'Move', value: false }, { label: 'Copy', value: true }], M.copy, v => { M.copy = v; render(); });

  function render() {
    const spaces = [{ id: 'personal', label: 'Personal', icon: '👤' }, ...S.groups.map(g => ({ id: g.id, label: g.name, icon: '👥' }))];
    const there = S.allApps.filter(a => inSpace(a, M.space));
    const folders = foldersOf(there);
    const shown = [...new Set([...folders, ...(typeof M.folder === 'string' ? [M.folder] : [])])].sort((a, b) => a.localeCompare(b));
    const keepLabel = M.copy ? 'Same folder as now' : 'Keep current folder';
    const keepSub = same ? (apps[0].folder ? '📁 ' + apps[0].folder : 'No folder') : 'Each app keeps its own';
    setKids(body,
      modeSeg,
      h('div', { class: 'group-foot', style: 'margin:8px 14px 16px', text: M.copy
        ? 'Copies get the same names, bundle IDs and saved accounts. Any already saved in that space are skipped. The originals stay where they are.'
        : 'Moving keeps each app\'s install history.' }),
      (spaces.length > 1 || M.copy) && h('div', { class: 'group-title', text: M.copy ? 'Copy into' : 'Space' }),
      (spaces.length > 1 || M.copy) && h('div', { class: 'group' }, spaces.map(sp => opt(M.space === sp.id, sp.label + (sp.id === from ? ' (where they are now)' : ''),
        `${count(sp.id)} apps`, () => { M.space = sp.id; render(); }, sp.icon, sp.id === 'personal' ? 'var(--blue)' : 'var(--purple)'))),
      h('div', { class: 'group-title', text: 'Folder' }),
      h('div', { class: 'group' },
        opt(M.folder === undefined, keepLabel, keepSub, () => { M.folder = undefined; render(); }),
        opt(M.folder === null, 'No folder', 'Loose on the home screen', () => { M.folder = null; render(); }),
        ...shown.map(f => opt(M.folder === f, '📁 ' + f, folders.includes(f) ? `${there.filter(a => a.folder === f).length} apps` : 'New folder', () => { M.folder = f; render(); })),
        h('div', { class: 'row tap', onclick: async () => {
          const v = await promptBox('New folder', 'Name the folder.', { placeholder: 'e.g. Main accounts', ok: 'Create', max: 30 });
          if (v == null) return;
          if (!validFolder(v)) { alertBox({ title: 'Folder name', message: '1–30 characters, without < > & " \'' }); return; }
          M.folder = v; render();
        } }, h('div', { class: 'row-icon', style: 'background:var(--green)', text: '＋' }), h('div', { class: 'grow title', text: 'New folder…' }))));
    const noop = !M.copy && M.space === from && (M.folder === undefined || (same && (apps[0].folder || null) === M.folder));
    go.disabled = noop;
    go.textContent = noop ? 'Choose a folder or space' : `${M.copy ? 'Copy' : 'Move'} ${apps.length} app${apps.length > 1 ? 's' : ''}`;
  }

  go.addEventListener('click', async () => {
    const gid = M.space === 'personal' ? null : M.space;
    const folderFor = a => (M.folder === undefined ? (a.folder || null) : M.folder);
    go.disabled = true;
    if (M.copy) {
      const taken = new Set(S.allApps.filter(a => inSpace(a, M.space)).map(a => fullBundle(a).toLowerCase()));
      const rows = []; let skipped = 0;
      for (const a of apps) {
        const k = fullBundle(a).toLowerCase();
        if (taken.has(k)) { skipped++; continue; }
        taken.add(k);
        rows.push({ name: a.name, bundle_prefix: a.bundle_prefix, bundle_suffix: a.bundle_suffix, icon: a.icon, group_id: gid, folder: folderFor(a) });
      }
      try {
        const made = [];
        for (let i = 0; i < rows.length; i += 100) made.push(...await S.be.createApps(rows.slice(i, i + 100)));
        await copyProfiles(apps, made);
        s.close();
        await refresh();
        notify(rows.length ? `Copied ${rows.length} into ${spaceLabel(M.space)}${skipped ? ` · ${skipped} already there` : ''}` : 'All of those are already saved there',
          { app: 'Copy', type: rows.length ? 'ok' : '' });
        if (S.mode === 'select') setMode('normal');
      } catch (e) { alertBox({ title: 'Copy failed', message: e.message }); go.disabled = false; }
    } else {
      s.close();
      const n = await updateMany(apps.map(a => a.id), a => {
        const p = { folder: folderFor(a) };
        if (spaceOf(a) !== M.space) { p.group_id = gid; if (!gid) p.user_id = S.user.id; }
        return p;
      });
      if (n) notify(`Moved ${n} app${n > 1 ? 's' : ''}${M.space !== S.space ? ' to ' + spaceLabel(M.space) : ''}`, { app: 'Move', type: 'ok' });
      if (S.mode === 'select') setMode('normal');
    }
  });

  const s = openSheet({
    title: apps.length === 1 ? apps[0].name : `${apps.length} apps`, full: true,
    left: h('button', { class: 'link-btn', text: 'Cancel', onclick: () => s.close() }),
    body: h('div', {}, body, h('div', { style: 'position:sticky;bottom:0;padding-top:8px;background:linear-gradient(transparent,var(--sheet) 30%)' }, go)),
    onClose: () => S.live.delete(render),
  });
  S.live.add(render);
  render();
}

// copies carry their saved accounts along (matched by bundle ID)
async function copyProfiles(fromApps, newApps) {
  if (!S.schemaOk || !newApps || !newApps.length) return;
  const byBundle = new Map(newApps.map(n => [fullBundle(n).toLowerCase(), n.id]));
  const rows = [];
  for (const a of fromApps) {
    const to = byBundle.get(fullBundle(a).toLowerCase());
    if (!to) continue;
    profilesOf(a.id).forEach(p => rows.push({ app_id: to, name: p.name || '', mgo_code: p.mgo_code || null, links: p.links || [], avatar: p.avatar || null, notes: p.notes || null, sort_order: p.sort_order }));
  }
  if (rows.length) await S.be.createProfiles(rows);
}

// ════════════════════════════════════════════════════════════════
//  Shared form pieces
// ════════════════════════════════════════════════════════════════
// Folder chooser used when creating / importing: No folder · existing folders · ＋ New
function folderChips(get, set) {
  const row = h('div', { class: 'chips' });
  const draw = () => {
    const list = [...new Set([...foldersOf(S.apps), ...(get() ? [get()] : [])])].sort((a, b) => a.localeCompare(b));
    row.replaceChildren(
      h('button', { type: 'button', class: 'chip' + (!get() ? ' on' : ''), text: 'No folder', onclick: () => { set(null); draw(); } }),
      ...list.map(f => h('button', { type: 'button', class: 'chip' + (get() === f ? ' on' : ''), text: '📁 ' + f, onclick: () => { set(f); draw(); } })),
      h('button', { type: 'button', class: 'chip add', text: '＋ New folder', onclick: async () => {
        if (needsSchema()) return;
        const v = await promptBox('New folder', 'Name the folder.', { placeholder: 'e.g. Main accounts', ok: 'Use', max: 30 });
        if (v == null) return;
        if (!validFolder(v)) { alertBox({ title: 'Folder name', message: '1–30 characters, without < > & " \'' }); return; }
        set(v); draw();
      } }));
  };
  draw();
  return row;
}

// "Continue a series" chips: MilanoB10 · milanoab10 …
function seriesChips(onPick) {
  const list = G.findSeries(S.apps).slice(0, 10);
  if (!list.length) return null;
  return h('div', {},
    h('div', { class: 'field-label', text: 'Continue a series' }),
    h('div', { class: 'chips' }, list.map(sr => h('button', { type: 'button', class: 'chip series', title: `${sr.count} saved, highest #${sr.max}`, onclick: () => onPick(sr) },
      h('b', { text: sr.nameBase ? sr.nameBase + sr.next : sr.bundleBase + sr.next }),
      h('span', { text: sr.nameBase ? ` · ${sr.bundleBase}${sr.next}` : ' · any names' })))));
}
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

  const orgSub = h('div', { class: 'sub' });
  const render = () => {
    const a = appById(id);
    if (!a) { s.close(); return; }
    orgSub.textContent = `${a.folder ? '📁 ' + a.folder : 'No folder'}${S.groups.length ? ' · ' + spaceLabel(a.group_id || 'personal') : ''}`;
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
        h('button', { class: 'icon-edit', title: 'Change icon', onclick: () => openIconSheet(id) },
          h('img', { src: iconSrc(a.icon), alt: '' }), h('span', { text: 'Edit' })),
        h('h2', { text: a.name }),
        h('div', { class: 'mono', text: fullBundle(a) }),
        h('div', { class: 'detail-stats' },
          h('div', {}, h('b', { text: a.last_installed_at ? relTime(a.last_installed_at) : 'Never' }), h('span', { text: 'Installed' })),
          h('div', {}, h('b', { text: appVersion(a) || '—' }), h('span', { text: 'Version' })),
          h('div', {}, h('b', { text: String(a.installs || 0) }), h('span', { text: 'Installs' })),
          h('div', {}, h('b', { text: status, style: status === 'Needs update' ? 'color:var(--orange)' : status === 'Up to date' ? 'color:var(--green)' : '' }), h('span', { text: 'Status' })))),
      a.last_installed_at && h('button', { class: 'btn open-app', onclick: () => openApp(a) }, h('span', { class: 'play', text: '▶' }), `Open ${a.name}`),
      a.last_installed_at && shortcutTools(a),
      action,
      (() => {
        const v = appVersion(a), bAt = appBuildAt(a), out = isOutdated(a);
        const line = (k, val, cls = '') => h('div', { class: 'kv' }, h('span', { text: k }), h('b', { class: cls, text: val }));
        return h('div', { class: 'group build-info' },
          line('Last installed', a.last_installed_at ? fmtDate(a.last_installed_at) : 'Never'),
          a.last_installed_at && line('Installed build', (v ? 'MOD ' + v : 'Unknown version') + (bAt ? ' · added ' + fmtDay(bAt) : '')),
          S.build && line(out ? 'New build' : 'Current build', (curVersion() ? 'MOD ' + curVersion() : 'Version not read yet') + ' · added ' + fmtDate(S.build.uploaded_at), out ? 'orange' : ''));
      })(),
      (() => {
        const accts = profilesOf(id);
        return h('div', { class: 'group', style: 'margin-top:14px' },
          h('div', { class: 'row tap', onclick: () => openAccounts(id) },
            h('div', { class: 'row-icon', style: 'background:var(--green)', text: '👤' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Accounts' }),
              h('div', { class: 'sub', text: accts.length ? accts.map(p => p.name || p.mgo_code || 'Unnamed').join(' · ') : 'Save the game accounts on this app' })),
            accts.length > 0 && h('div', { class: 'av-stack' }, accts.slice(0, 3).map(p => avatarEl(p, 26))),
            h('span', { class: 'chev', text: '›' })));
      })());
  };

  const s = openSheet({
    full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {}, dyn,
      h('div', { class: 'field-label', text: 'Name' }), name.el,
      h('div', { class: 'field-label', text: 'Bundle ID' }), bundle.el,
      saveBtn,
      h('div', { class: 'field-label', text: 'Icon · tap to change' }), picker,
      h('div', { class: 'field-label', text: 'Organize' }),
      h('div', { class: 'group' },
        h('div', { class: 'row tap', onclick: () => openMove([id]) },
          h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '📁' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: S.groups.length ? 'Folder & space' : 'Folder' }), orgSub),
          h('span', { class: 'chev', text: '›' })),
        h('div', { class: 'row tap', onclick: async () => {
          const a = appById(id);
          const v = await promptBox('Open App link', `Leave empty to use the Shortcut “${shortcutName(a)}”. Or paste a link that opens this copy (for example a custom URL scheme like mygame2://).`,
            { value: a.open_url || '', placeholder: 'Shortcut (default)', ok: 'Save', max: 500 });
          if (v == null) return;
          if (v && (!/^[a-z][a-z0-9+.-]*:/i.test(v) || /^(javascript|data|vbscript):/i.test(v))) return alertBox({ title: 'Not a link', message: 'Use something like mygame2:// or https://…' });
          try { await S.be.updateApp(id, { open_url: v || null }); await refresh(); } catch (e) { alertBox({ title: 'Could not save', message: /open_url/.test(e.message) ? 'Run the new supabase/schema.sql first.' : e.message }); }
        } },
          h('div', { class: 'row-icon', style: 'background:var(--green)', text: '▶' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Open App' }), h('div', { class: 'sub', text: appById(id)?.open_url ? appById(id).open_url : `Runs the Shortcut “${shortcutName(appById(id))}”` })),
          h('button', { class: 'mini-btn', text: 'How', onclick: e => { e.stopPropagation(); openAppGuide(appById(id)); } })),
        h('div', { class: 'row tap', onclick: () => openMove([id], { copy: true }) },
          h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '⧉' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy to…' }), h('div', { class: 'sub', text: 'Same name and bundle ID in another folder or space' })),
          h('span', { class: 'chev', text: '›' }))),
      h('div', { style: 'height:14px' }),
      h('button', { class: 'btn red', text: 'Delete App', onclick: async () => { s.close(); await deleteApps([id]); } })),
    onClose: () => S.live.delete(render),
  });
  S.live.add(render);
  render();
}

// ════════════════════════════════════════════════════════════════
//  App icon (quick change)
// ════════════════════════════════════════════════════════════════
function openIconSheet(id) {
  const a = appById(id);
  if (!a) return;
  const big = h('img', { class: 'icon-big', src: iconSrc(a.icon), alt: '' });
  const s = openSheet({
    title: 'App Icon',
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {},
      h('div', { class: 'icon-preview' }, big, h('div', { class: 'label', text: a.name })),
      h('div', { class: 'field-label', text: 'Pick one, or ＋ to upload your own' }),
      iconPicker(a.icon, async v => {
        big.src = iconSrc(v);
        try { await S.be.updateApp(id, { icon: v }); await refresh(); notify('Icon updated', { app: a.name, icon: iconSrc(v), type: 'ok' }); }
        catch (e) { alertBox({ title: 'Could not change the icon', message: e.message }); }
      })),
  });
}

// ════════════════════════════════════════════════════════════════
//  Accounts saved on an app (name, MGO code, game links, picture, notes)
// ════════════════════════════════════════════════════════════════
// album progress + rewards for one account (Profiles page / account cards)
function playChips(p) {
  if (!S.playOk) return null;
  const row = S.albums.find(x => x.profile_id === p.id && x.album_id === ALBUM.id);
  const st = row ? albumStats(row.counts) : null;
  return h('div', { class: 'play-chips' },
    h('button', { type: 'button', class: 'play-chip album', onclick: () => openAlbum({ profileId: p.id }) },
      h('img', { src: ALBUM.icon, alt: '' }), h('span', { text: st ? `${st.have}/${TOTAL}` : 'Album' })),
    st && st.dupes > 0 && h('button', { type: 'button', class: 'play-chip', onclick: () => openAlbum({ profileId: p.id, tab: 'trade' }) }, h('span', { text: `🔁 ${st.dupes} extras` })),
    (p.player_name || S.rewards.some(r => r.profile_id === p.id)) && h('button', { type: 'button', class: 'play-chip gift', onclick: () => openRewards() }, h('span', { text: '🎁 Rewards' })));
}

function profileCard(p, { app = null } = {}) {
  const links = (p.links || []).filter(Boolean);
  const copyBtn = (text, label) => h('button', { class: 'mini-btn', text: 'Copy', onclick: async e => {
    e.stopPropagation();
    notify(await copyText(text) ? `Copied ${label}` : 'Copy failed', { app: p.name || 'Account' });
  } });
  return h('div', { class: 'acct-card' },
    h('div', { class: 'acct-top' },
      avatarEl(p, 52),
      h('div', { class: 'grow' },
        h('div', { class: 'acct-name', text: p.name || 'Unnamed account' }),
        p.mgo_code ? h('div', { class: 'acct-code' }, h('span', { class: 'mono', text: p.mgo_code }), copyBtn(p.mgo_code, p.mgo_code)) : h('div', { class: 'sub', text: 'No MGO code' })),
      h('button', { class: 'mini-btn blue', text: 'Edit', onclick: () => openProfileEditor(p.app_id, p.id) })),
    links.length > 0 && h('div', { class: 'acct-links' }, links.map(u => {
      const href = safeHref(u);
      return h('div', { class: 'acct-link' },
        h('span', { class: 'lk', text: '🔗' }),
        href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', text: u }) : h('span', { class: 'grow', text: u }),
        copyBtn(u, 'link'));
    })),
    p.notes && h('div', { class: 'acct-notes', text: p.notes }),
    playChips(p),
    app && h('button', { class: 'prof-app', title: 'Open the app', onclick: () => openDetail(app.id) },
      h('img', { src: iconSrc(app.icon), alt: '' }), h('span', { class: 'pa-name', text: app.name }), h('span', { class: 'mono', text: fullBundle(app) })));
}

// ════════════════════════════════════════════════════════════════
//  Profiles: every saved game account across your apps, with filters
// ════════════════════════════════════════════════════════════════
function openProfiles() {
  if (needsSchema()) return;
  const F = Object.assign({ by: 'all', folders: [], apps: [], space: 'current', view: 'apps', q: '' }, prefs.profiles || {});
  const keep = () => { prefs.profiles = { by: F.by, folders: F.folders, apps: F.apps, space: F.space, view: F.view }; savePrefs(); };
  const search = h('input', { placeholder: 'Search names, MGO codes, apps', value: '', autocomplete: 'off', spellcheck: false,
    oninput: () => { F.q = search.value.trim().toLowerCase(); draw(); } });
  const bySeg = seg([{ label: 'All', value: 'all' }, { label: 'Folders', value: 'folder' }, { label: 'Apps', value: 'apps' }], F.by, v => { F.by = v; keep(); draw(); });
  const viewSeg = seg([{ label: 'By app', value: 'apps' }, { label: 'One list', value: 'list' }], F.view, v => { F.view = v; keep(); draw(); });
  const spaceBox = h('div');
  const pickBox = h('div');
  const listBox = h('div');
  const countEl = h('div', { class: 'prof-count' });

  const spaceApps = () => (F.space === 'all' ? S.allApps : F.space === 'current' ? S.apps : S.allApps.filter(a => inSpace(a, F.space)));
  const NOF = '\u0000none'; // "No folder" chip
  function shownApps() {
    let apps = spaceApps().slice().sort(byOrder);
    if (F.by === 'folder' && F.folders.length) apps = apps.filter(a => F.folders.includes(a.folder || NOF));
    if (F.by === 'apps' && F.apps.length) apps = apps.filter(a => F.apps.includes(a.id));
    return apps;
  }
  const matches = (p, a) => !F.q || [p.name, p.mgo_code, p.notes, a.name, fullBundle(a), a.folder, ...(p.links || [])].some(x => (x || '').toLowerCase().includes(F.q));

  function drawPickers() {
    setKids(spaceBox, S.groups.length > 0 && h('div', { class: 'chips', style: 'margin-bottom:8px' },
      [{ id: 'current', label: `This space (${spaceLabel(S.space)})` }, { id: 'all', label: 'Everywhere' }].map(o =>
        h('button', { type: 'button', class: 'chip' + (F.space === o.id ? ' on' : ''), text: o.label, onclick: () => { F.space = o.id; keep(); draw(); } }))));
    const apps = spaceApps();
    if (F.by === 'folder') {
      const fs = foldersOf(apps);
      const opts = [...fs.map(f => ({ v: f, label: '📁 ' + f })), ...(apps.some(a => !a.folder) ? [{ v: NOF, label: 'No folder' }] : [])];
      setKids(pickBox, opts.length
        ? h('div', { class: 'chips wrap' }, opts.map(o => h('button', { type: 'button', class: 'chip' + (F.folders.includes(o.v) ? ' on' : ''), text: o.label,
          onclick: () => { F.folders = F.folders.includes(o.v) ? F.folders.filter(x => x !== o.v) : [...F.folders, o.v]; keep(); draw(); } })))
        : h('div', { class: 'sub', text: 'No folders yet.' }));
    } else if (F.by === 'apps') {
      const withAcc = apps.slice().sort(byOrder).filter(a => profilesOf(a.id).length || F.apps.includes(a.id));
      setKids(pickBox, withAcc.length
        ? h('div', { class: 'chips wrap' }, withAcc.map(a => h('button', { type: 'button', class: 'chip app-chip' + (F.apps.includes(a.id) ? ' on' : ''),
          onclick: () => { F.apps = F.apps.includes(a.id) ? F.apps.filter(x => x !== a.id) : [...F.apps, a.id]; keep(); draw(); } },
          h('img', { src: iconSrc(a.icon), alt: '' }), h('span', { text: a.name }), h('b', { text: String(profilesOf(a.id).length) }))))
        : h('div', { class: 'sub', text: 'No apps with accounts yet.' }));
    } else setKids(pickBox);
    if ((F.by === 'folder' && F.folders.length) || (F.by === 'apps' && F.apps.length)) {
      pickBox.append(h('button', { type: 'button', class: 'link-btn', style: 'font-size:13px;margin:4px 2px 0', text: 'Clear filter', onclick: () => { F.folders = []; F.apps = []; keep(); draw(); } }));
    }
  }

  function draw() {
    drawPickers();
    const apps = shownApps();
    let total = 0, onApps = 0;
    const sections = [];
    const flat = [];
    for (const a of apps) {
      const ps = profilesOf(a.id).filter(p => matches(p, a));
      if (!ps.length) continue;
      total += ps.length; onApps++;
      sections.push(h('div', { class: 'prof-sec' },
        h('div', { class: 'prof-head' },
          h('img', { src: iconSrc(a.icon), alt: '', onclick: () => openDetail(a.id) }),
          h('div', { class: 'grow', onclick: () => openDetail(a.id) },
            h('div', { class: 'ph-name', text: a.name }),
            h('div', { class: 'mono sub', text: fullBundle(a) + (a.folder ? '  ·  📁 ' + a.folder : '') + (appVersion(a) ? '  ·  ' + appVersion(a) : '') })),
          h('button', { class: 'mini-btn blue', text: '＋ Add', title: 'Add an account to ' + a.name, onclick: () => openProfileEditor(a.id) })),
        ps.map(p => profileCard(p))));
      ps.forEach(p => flat.push(profileCard(p, { app: a })));
    }
    countEl.textContent = total ? `${total} account${total > 1 ? 's' : ''} on ${onApps} app${onApps > 1 ? 's' : ''}` : '';
    const empty = h('div', { class: 'acct-empty' }, h('div', { style: 'font-size:34px', text: '👥' }),
      h('div', { text: F.q ? 'No accounts match that search.' : S.profiles.length ? 'No accounts in this filter.' : 'No accounts saved yet.' }),
      h('div', { class: 'sub', text: 'Hold an app on the home screen → ＋ Add account, or open an app → Accounts.' }));
    setKids(listBox, total ? (F.view === 'list' ? flat : sections) : empty);
  }

  const s = openSheet({
    title: 'Profiles', full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {},
      h('div', { class: 'field' }, h('span', { text: '🔍' }), search),
      spaceBox,
      bySeg, h('div', { style: 'height:8px' }), pickBox,
      h('div', { class: 'prof-bar' }, countEl, viewSeg),
      listBox),
    onClose: () => S.live.delete(draw),
  });
  S.live.add(draw);
  draw();
}

function openAccounts(appId) {
  if (needsSchema()) return;
  const body = h('div');
  const render = () => {
    const a = appById(appId);
    if (!a) { s.close(); return; }
    const list = profilesOf(appId);
    setKids(body,
      h('div', { class: 'acct-head' },
        h('img', { src: iconSrc(a.icon), alt: '' }),
        h('div', { class: 'grow' }, h('h2', { text: a.name }), h('div', { class: 'mono sub', text: fullBundle(a) })),
        h('span', { class: 'acct-count', text: `${list.length} account${list.length === 1 ? '' : 's'}` })),
      list.length
        ? list.map(profileCard)
        : h('div', { class: 'acct-empty' }, h('div', { style: 'font-size:34px', text: '👤' }), h('div', { text: 'No accounts saved on this app yet.' }),
          h('div', { class: 'sub', text: 'Add each game account you use on it: name, MGO code, game links and a picture.' })),
      h('button', { class: 'btn', style: 'margin-top:12px', text: '＋ Add account', onclick: () => openProfileEditor(appId) }));
  };
  const s = openSheet({
    title: 'Accounts', full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body, onClose: () => S.live.delete(render),
  });
  S.live.add(render);
  render();
}

function openProfileEditor(appId, pid = null) {
  if (needsSchema()) return;
  const a = appById(appId);
  if (!a) return;
  const p0 = pid ? S.profiles.find(p => p.id === pid) : null;
  const P = { avatar: p0?.avatar || null, links: [...(p0?.links || [])] };
  if (!P.links.length) P.links.push('');
  const nameIn = h('input', { value: p0?.name || '', maxlength: 60, placeholder: 'e.g. Main account', autocomplete: 'off', oninput: () => { if (!P.avatar) drawAv(); } });
  const codeIn = h('input', { class: 'mono', value: p0?.mgo_code || '', maxlength: 60, placeholder: 'MGO code', autocomplete: 'off', spellcheck: false });
  const notesIn = h('textarea', { class: 'notes', maxlength: 1000, rows: 3, placeholder: 'Anything else to remember (optional)' });
  notesIn.value = p0?.notes || '';
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  const avBtn = h('button', { type: 'button', class: 'avatar-pick', onclick: () => file.click() });
  const drawAv = (busy = false) => avBtn.replaceChildren(avatarEl({ name: nameIn.value || '?', avatar: P.avatar }, 86),
    h('span', { class: 'av-edit', text: busy ? 'Uploading…' : P.avatar ? 'Change photo' : 'Add photo' }));
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    drawAv(true);
    try { P.avatar = await S.be.uploadIcon(f); } catch (e) { alertBox({ title: 'Upload failed', message: e.message }); }
    drawAv();
  });
  drawAv();
  const linksBox = h('div');
  const drawLinks = () => setKids(linksBox,
    P.links.map((u, i) => {
      const inp = h('input', { value: u, maxlength: 2000, placeholder: 'Game link (https://…) or paste the invite text', inputmode: 'url', autocomplete: 'off', spellcheck: false });
      // pasting "Play MONOPOLY GO! with me! … https://mply.io/…" keeps just the link (several links fill several boxes)
      inp.addEventListener('paste', e => {
        const text = e.clipboardData && e.clipboardData.getData('text');
        const found = extractLinks(text);
        if (!found.length) return;
        e.preventDefault();
        P.links[i] = found[0].slice(0, 500);
        let slot = i + 1;
        for (const extra of found.slice(1)) {
          if (P.links.some(x => cleanLink(x) === extra)) continue;
          while (slot < P.links.length && P.links[slot].trim()) slot++;
          if (slot >= 10) break;
          P.links[slot] = extra.slice(0, 500);
        }
        drawLinks();
        if (found.length > 1) notify(`Added ${found.length} links`, { app: 'Accounts' });
      });
      inp.addEventListener('input', () => {
        const v = inp.value;
        // typed/dropped text with words around a link → keep the link
        if (/\s/.test(v.trim()) && extractLinks(v).length) inp.value = cleanLink(v).slice(0, 500);
        P.links[i] = inp.value;
      });
      inp.addEventListener('blur', () => { if (inp.value.trim()) { inp.value = cleanLink(inp.value).slice(0, 500); P.links[i] = inp.value; } });
      return h('div', { class: 'field link-field' }, inp,
        h('button', { type: 'button', class: 'field-btn', text: '✕', title: 'Remove link', onclick: () => { P.links.splice(i, 1); if (!P.links.length) P.links.push(''); drawLinks(); } }));
    }),
    P.links.length < 10 && h('button', { type: 'button', class: 'link-btn add-link', text: '＋ Add another link', onclick: () => { P.links.push(''); drawLinks(); linksBox.querySelectorAll('input')[P.links.length - 1]?.focus(); } }));
  drawLinks();

  const save = async () => {
    const row = {
      name: nameIn.value.trim().slice(0, 60),
      mgo_code: codeIn.value.trim().slice(0, 60) || null,
      links: [...new Set(P.links.map(x => cleanLink(x).slice(0, 500)).filter(Boolean))].slice(0, 10),
      avatar: P.avatar,
      notes: notesIn.value.trim().slice(0, 1000) || null,
    };
    if (!row.name && !row.mgo_code && !row.links.length) return shakeField(nameIn);
    saveBtn.disabled = true;
    try {
      if (pid) await S.be.updateProfile(pid, row);
      else await S.be.createProfiles([{ app_id: appId, ...row }]);
      s.close();
      await refresh();
      notify(pid ? 'Account saved' : `Added ${row.name || 'account'} to ${a.name}`, { app: 'Accounts', icon: row.avatar || iconSrc(a.icon), type: 'ok' });
    } catch (e) { alertBox({ title: 'Could not save', message: e.message }); saveBtn.disabled = false; }
  };
  const saveBtn = h('button', { class: 'link-btn bold', text: pid ? 'Save' : 'Add', onclick: save });
  const s = openSheet({
    title: pid ? 'Edit Account' : 'New Account', full: true,
    left: h('button', { class: 'link-btn', text: 'Cancel', onclick: () => s.close() }),
    right: saveBtn,
    body: h('div', {},
      h('div', { class: 'acct-for' }, h('img', { src: iconSrc(a.icon), alt: '' }), h('span', { text: a.name })),
      h('div', { style: 'display:grid;place-items:center;margin:6px 0 4px' }, avBtn, file),
      h('div', { class: 'field-label', text: 'Account name' }), h('div', { class: 'field' }, nameIn),
      h('div', { class: 'field-label', text: 'MGO code' }), h('div', { class: 'field' }, codeIn),
      h('div', { class: 'field-label', text: 'Game links' }), linksBox,
      h('div', { class: 'field-label', text: 'Notes' }), h('div', { class: 'field' }, notesIn),
      h('button', { class: 'btn', style: 'margin-top:16px', text: pid ? 'Save Changes' : 'Add Account', onclick: save }),
      pid && h('button', { class: 'btn red', style: 'margin-top:10px', text: 'Delete Account', onclick: async () => {
        if (!await confirmBox(`Delete ${p0?.name || 'this account'}?`, `It is removed from ${a.name}. This can't be undone.`, 'Delete', true)) return;
        try { await S.be.deleteProfile(pid); s.close(); await refresh(); notify('Account deleted', { app: a.name }); }
        catch (e) { alertBox({ title: 'Could not delete', message: e.message }); }
      } })),
  });
  if (!pid) setTimeout(() => nameIn.focus(), 400);
}

// ════════════════════════════════════════════════════════════════
//  Create (single + bulk + import)
// ════════════════════════════════════════════════════════════════
// opts.folder: put new apps in this folder · opts.mode: 'single' | 'bulk' | 'import'
function openCreate({ folder: startFolder = null, mode: startMode = 'single' } = {}) {
  let folder = startFolder; // shared by all three tabs
  const getFolder = () => folder, setFolder = v => { folder = v; };
  const where = () => (curGroup() ? { group_id: curGroup() } : {});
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
    seriesChips(sr => {
      name.input.value = sr.nameBase ? sr.nameBase + sr.next : G.guestName();
      bundle.input.value = sr.bundleBase + sr.next;
      if (prefs.matchBundle && bundle.input.value.toLowerCase() !== G.bundleFromName(name.input.value)) setMatch(false);
      [name.el, bundle.el].forEach(el => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); });
    }),
    h('div', { class: 'field-label', text: 'Icon' }), iconPicker(icon, v => { icon = v; }),
    h('div', { class: 'field-label', text: 'Folder' }), folderChips(getFolder, setFolder),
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
      const rows = await S.be.createApps([{ name: n, bundle_prefix: prefs.bundlePrefix, bundle_suffix: b, icon, ...where(), ...(folder ? { folder } : {}) }]);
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
      const rows = await S.be.createApps(B.rows.map(r => ({ name: r.name, bundle_prefix: prefs.bundlePrefix, bundle_suffix: r.bundle_suffix, icon: r.icon, ...where(), ...(folder ? { folder } : {}) })));
      s.close();
      notify(`Created ${rows.length} apps`, { app: 'Bulk create', icon: GIF, type: 'ok' });
      if (install) { await enqueue(rows.map(r => r.id)); openQueue(); } else refresh();
    } catch (e) {
      alertBox({ title: 'Could not create', message: e.message });
      createN.disabled = createInstallN.disabled = false;
    }
  }

  const bundleBaseRow = h('div', { class: 'field' }, h('span', { class: 'prefix', text: prefs.bundlePrefix }), bundleBaseIn, h('span', { class: 'prefix', text: '+ …' }));
  const nameSeg = seg([{ label: 'Numbered', value: 'seq' }, { label: 'Guest names', value: 'guest' }], B.nameMode, v => { B.nameMode = v; replan(); });
  const bundleSeg = seg([{ label: 'Numbered', value: 'seq' }, { label: 'Match name', value: 'match' }, { label: 'Random', value: 'random' }], B.bundleMode, v => { B.bundleMode = v; replan(); });
  const bulk = h('div', { class: 'hidden' },
    seriesChips(sr => {
      B.nameMode = sr.nameBase ? 'seq' : 'guest';
      if (sr.nameBase) B.nameBase = nameBaseIn.value = sr.nameBase;
      B.bundleMode = 'seq';
      B.bundleBase = bundleBaseIn.value = sr.bundleBase;
      B.start = sr.next; startIn.value = sr.next;
      nameSeg.setValue(B.nameMode); bundleSeg.setValue('seq');
      replan();
      preview.classList.remove('flash'); void preview.offsetWidth; preview.classList.add('flash');
    }),
    h('div', { class: 'group' }, h('div', { class: 'row' }, h('div', { class: 'grow title', text: 'How many' }), stepper(B.count, 1, 50, v => { B.count = v; replan(); }))),
    h('div', { class: 'field-label', text: 'Names' }),
    nameSeg,
    nameBaseRow,
    h('div', { class: 'field-label', text: 'Bundle IDs' }),
    bundleSeg,
    bundleBaseRow,
    startRow,
    h('div', { class: 'field-label', text: 'Icon' }), iconPicker(B.icon, v => { B.icon = v; replan(); }, { allowMix: true }),
    h('div', { class: 'field-label', text: 'Folder' }), folderChips(getFolder, setFolder),
    h('div', { class: 'group-title', style: 'margin-top:14px' }, h('span', { text: 'Preview' }), h('button', { class: 'link-btn', text: '🔀 Shuffle', onclick: replan })),
    preview,
    h('div', { class: 'btn-row' }, createN, createInstallN));
  replan();

  // ── import (files) ──
  const imp = { rows: [], errors: [] };
  const impList = h('div');
  const impGo = h('button', { class: 'btn gray', onclick: () => importNow(false) });
  const impGoInstall = h('button', { class: 'btn', onclick: () => importNow(true) });
  const fileIn = h('input', { type: 'file', multiple: true, class: 'hidden',
    accept: '.json,.zip,.csv,.txt,.plist,application/json,application/zip,text/plain,text/csv',
    onchange: () => { const f = [...fileIn.files]; fileIn.value = ''; addFiles(f); } });
  const drop = h('div', { class: 'drop-zone', onclick: () => fileIn.click() },
    h('div', { class: 'dz-icon', text: '⬆' }),
    h('div', { class: 'dz-title', text: 'Choose files or drop them here' }),
    h('div', { class: 'dz-sub', text: '.json backups · .zip app backups (manifest.json) · .csv / .txt lists: Name, bundle ID · .plist' }));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });
  async function addFiles(files) {
    if (!files.length) return;
    drop.classList.add('busy');
    const { rows, errors } = await readImportFiles(files, { defaultPrefix: prefs.bundlePrefix, bundleFromName: G.bundleFromName });
    drop.classList.remove('busy');
    imp.errors.push(...errors);
    rows.forEach(r => imp.rows.push({ ...r, on: true }));
    renderImp();
  }
  const keyOf = r => (r.bundle_prefix + r.bundle_suffix).toLowerCase();
  const problem = (r, i) => {
    if (!G.validName(r.name)) return 'Name not valid';
    if (!G.validSuffix(r.bundle_suffix)) return 'Bundle ID not valid';
    if (S.apps.some(a => fullBundle(a).toLowerCase() === keyOf(r))) return 'Already saved';
    if (imp.rows.findIndex(o => keyOf(o) === keyOf(r)) !== i) return 'Listed twice';
    return '';
  };
  function renderImp() {
    const ok = imp.rows.filter((r, i) => !problem(r, i) && r.on).length;
    setKids(impList,
      imp.errors.length > 0 && h('div', { class: 'group', style: 'padding:10px 14px;color:var(--red);font-size:13px' }, imp.errors.map(e => h('div', { text: '⚠️ ' + e }))),
      imp.rows.length > 0 && h('div', { class: 'group-title' }, h('span', { text: `Found ${imp.rows.length}` }),
        h('button', { class: 'link-btn', style: 'font-size:13px', text: 'Clear', onclick: () => { imp.rows = []; imp.errors = []; renderImp(); } })),
      imp.rows.length > 0 && h('div', { class: 'group' }, imp.rows.map((r, i) => {
        const p = problem(r, i);
        return h('div', { class: 'row' + (p ? '' : ' tap'), onclick: () => { if (p) return; r.on = !r.on; renderImp(); } },
          h('div', { class: 'check-circle' + (!p && r.on ? ' on' : ''), style: p ? 'opacity:.3' : '' }),
          h('div', { class: 'grow' },
            h('div', { class: 'title', text: r.name || '(no name)' }),
            h('div', { class: 'sub mono', text: r.bundle_prefix + r.bundle_suffix }),
            h('div', { class: 'sub', style: p ? 'color:var(--orange)' : '', text: p || [r.folder && '📁 ' + r.folder, r.source].filter(Boolean).join(' · ') })));
      })));
    impGo.textContent = `Import ${ok}`;
    impGoInstall.textContent = `Import & Install ${ok}`;
    impGo.disabled = impGoInstall.disabled = !ok;
  }
  async function importNow(install) {
    const chosen = imp.rows.filter((r, i) => !problem(r, i) && r.on);
    const rows = chosen.map(r => ({
      name: r.name, bundle_prefix: r.bundle_prefix, bundle_suffix: r.bundle_suffix,
      icon: r.icon || 'preset:' + PRESETS[0].key, last_installed_at: r.last_installed_at || null, installs: r.installs || 0,
      ...(r.created_at ? { created_at: r.created_at } : {}), ...where(),
      ...((folder || r.folder) && S.schemaOk ? { folder: folder || r.folder } : {}),
    }));
    if (!rows.length) return;
    impGo.disabled = impGoInstall.disabled = true;
    try {
      const made = [];
      for (let i = 0; i < rows.length; i += 100) made.push(...await S.be.createApps(rows.slice(i, i + 100)));
      // accounts saved in the file go onto the new apps
      let nAcc = 0;
      if (S.schemaOk) {
        const byBundle = new Map(made.map(m => [fullBundle(m).toLowerCase(), m.id]));
        const prof = [];
        chosen.filter(r => r.profiles && r.profiles.length).forEach(r => {
          const to = byBundle.get((r.bundle_prefix + r.bundle_suffix).toLowerCase());
          if (to) r.profiles.forEach((p, j) => prof.push({ app_id: to, ...p, sort_order: j + 1 }));
        });
        if (prof.length) { await S.be.createProfiles(prof); nAcc = prof.length; }
      }
      s.close();
      notify(`Imported ${made.length} app${made.length > 1 ? 's' : ''}${nAcc ? ` and ${nAcc} account${nAcc > 1 ? 's' : ''}` : ''}`, { app: 'Import', type: 'ok' });
      if (install) { await enqueue(made.map(r => r.id)); openQueue(); } else refresh();
    } catch (e) { alertBox({ title: 'Import failed', message: e.message }); renderImp(); }
  }
  const importPane = h('div', { class: 'hidden' },
    drop, fileIn,
    h('div', { class: 'field-label', text: 'Put them in a folder' }), folderChips(getFolder, setFolder),
    h('div', { class: 'group-foot', style: 'margin:4px 4px 14px', text: 'Folders saved in a file are kept unless you pick one here.' }),
    impList,
    h('div', { class: 'btn-row' }, impGo, impGoInstall));
  renderImp();

  const titles = { single: 'New App', bulk: 'Bulk Create', import: 'Import Apps' };
  const showMode = v => {
    single.classList.toggle('hidden', v !== 'single');
    bulk.classList.toggle('hidden', v !== 'bulk');
    importPane.classList.toggle('hidden', v !== 'import');
    s.setTitle(titles[v]);
  };
  const modeSeg = seg([{ label: 'Single', value: 'single' }, { label: 'Bulk', value: 'bulk' }, { label: 'Import', value: 'import' }], startMode, showMode);

  const s = openSheet({
    title: titles[startMode], full: true,
    left: h('button', { class: 'link-btn', text: 'Cancel', onclick: () => s.close() }),
    body: h('div', {}, modeSeg,
      curGroup() && h('div', { class: 'where-chip' }, `👥 New apps go into the shared group "${spaceLabel(S.space)}"`),
      single, bulk, importPane),
  });
  showMode(startMode);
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
        h('div', { class: 'sub', text: busy ? (j.status === 'signing' ? 'Signing now…' : 'In the queue')
          : a.last_installed_at ? `${appVersion(a) ? appVersion(a) + (isOutdated(a) && curVersion() ? ' → ' + curVersion() : '') + ' · ' : ''}installed ${fmtDate(a.last_installed_at)}` : 'Never installed' })),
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
          h('div', { class: 'title', text: S.build ? (curVersion() ? `MOD ${curVersion()}` : (S.build.name || 'Current build')) : 'No build info yet' }),
          h('div', { class: 'sub', text: S.build ? `Added on ${fmtDate(S.build.uploaded_at)} (${relTime(S.build.uploaded_at)})` : 'The companion reports new builds when it runs on the install page.' })))),
      outdated.length ? null : h('div', { class: 'group-foot', style: 'margin:-8px 14px 18px', text: S.apps.length ? '🎉 Every installed app is on the current build.' : '' }),
      ...sec('Needs update', outdated, true),
      ...sec('Never installed', never, true),
      ...sec('Up to date', current, true),
      ...versionHistory());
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

// every build the companion has seen: MOD version + "Added on", and which of your apps are on it
function versionHistory() {
  if (!S.builds.length) return [];
  const onBuild = new Map();
  for (const a of S.apps) {
    if (!a.last_installed_at) continue;
    const at = appBuildAt(a), v = appVersion(a);
    const b = S.builds.find(x => (at && x.uploaded_at === at) || (v && x.version === v));
    if (b) onBuild.set(b.build_id, (onBuild.get(b.build_id) || 0) + 1);
  }
  return [
    h('div', { class: 'group-title' }, h('span', { text: 'Version history' })),
    h('div', { class: 'group' }, S.builds.map((b, i) => {
      const n = onBuild.get(b.build_id) || 0;
      return h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: `background:${i ? 'var(--cell-2)' : 'var(--green)'}`, text: i ? '🕘' : '★' }),
        h('div', { class: 'grow' },
          h('div', { class: 'title', text: b.version ? `MOD ${b.version}` : (b.name || 'Build') }),
          h('div', { class: 'sub', text: `Added on ${fmtDate(b.uploaded_at)}${i ? '' : ' · newest'}` })),
        h('span', { class: 'sub', style: 'white-space:nowrap', text: n ? `${n} app${n > 1 ? 's' : ''}` : '' }));
    })),
  ];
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

  const groupsBox = h('div');
  const renderGroups = () => setKids(groupsBox,
    h('div', { class: 'group-title', text: 'Shared groups' }),
    !S.schemaOk
      ? h('div', { class: 'group' }, h('div', { class: 'row tap', onclick: needsSchema },
        h('div', { class: 'row-icon', style: 'background:var(--orange)', text: '!' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Needs a database update' }), h('div', { class: 'sub', text: 'Re-run supabase/schema.sql to turn on groups and folders' })),
        h('span', { class: 'chev', text: '›' })))
      : h('div', { class: 'group' },
        ...S.groups.map(g => h('div', { class: 'row tap', onclick: () => openGroup(g.id) },
          h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '👥' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: g.name }),
            h('div', { class: 'sub', text: `${g.members.length} ${g.members.length === 1 ? 'person' : 'people'} · ${S.allApps.filter(a => a.group_id === g.id).length} apps${S.space === g.id ? ' · showing now' : ''}` })),
          h('span', { class: 'chev', text: '›' }))),
        h('div', { class: 'row tap', onclick: createGroupFlow },
          h('div', { class: 'row-icon', style: 'background:var(--green)', text: '＋' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Create a group' }), h('div', { class: 'sub', text: 'Share apps with your other accounts or other people' })),
          h('span', { class: 'chev', text: '›' })),
        h('div', { class: 'row tap', onclick: joinGroupFlow },
          h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '🔑' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Join with an invite code' }), h('div', { class: 'sub', text: 'Sign in with the other account and enter the code from the group' })),
          h('span', { class: 'chev', text: '›' }))));
  renderGroups();

  body.append(
    h('div', { class: 'big-title', text: 'Settings' }),
    h('div', { class: 'group' }, h('div', { class: 'row' },
      h('img', { src: brand.icon, 'data-brand': true, alt: '', style: 'width:54px;height:54px;border-radius:12px;object-fit:cover' }),
      h('div', { class: 'grow' }, h('div', { class: 'title', style: 'font-weight:600', text: S.user.email || 'Signed in' }),
        h('div', { class: 'sub', text: `${S.apps.length} apps · ${S.be.demo ? 'Demo mode: only saved in this browser' : 'Synced to your database'}` }),
        !S.be.demo && h('div', { class: 'sub', text: `Account ID ${accountCode(S.user.id)} · ${signInMethod(S.user)}` })))),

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
      h('div', { class: 'row tap', onclick: () => applyUpdate() },
        h('div', { class: 'row-icon', style: 'background:var(--gray, #8e8e93)', text: 'ℹ︎' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'iGo version' }), h('div', { class: 'sub', text: 'Tap to reload the newest copy. The companion shows whether it matches.' })),
        h('b', { text: VERSION, style: 'font-variant-numeric:tabular-nums' }))),
    linksBox,
    groupsBox,

    h('div', { class: 'group-title', text: 'iGo icon and iPhone app' }),
    h('div', { class: 'group' },
      h('div', { class: 'row tap', onclick: openAppIconSheet },
        h('img', { class: 'row-icon', src: brand.icon, 'data-brand': true, alt: '', style: 'object-fit:cover' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'iGo icon' }), h('div', { class: 'sub', text: 'Choose one or upload your own' })),
        h('span', { class: 'chev', text: '›' })),
      h('a', { class: 'row tap', href: 'install/', target: '_blank', rel: 'noopener' },
        h('div', { class: 'row-icon', style: 'background:var(--green)', text: '⬇' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: native ? 'Update the iPhone app' : 'Install iGo as an iPhone app' }),
          h('div', { class: 'sub', text: native ? `You have app version ${native.version}` : 'Opens the install page' })),
        h('span', { class: 'chev', text: '›' }))),

    h('div', { class: 'group-title', text: 'Defaults for new apps' }),
    h('div', { class: 'group' },
      prefField('Bundle prefix', 'bundlePrefix', true),
      prefField('Bundle base', 'bundleBase', true),
      prefField('Name base', 'nameBase', false)),
    h('div', { class: 'group-foot', text: `Numbered apps look like ${prefs.nameBase}5 / ${prefs.bundlePrefix}${prefs.bundleBase}5. Random bundle IDs look like ${prefs.bundleBase}k3x9. Keep the bundle base the lowercase of the name base so they match.` }),

    h('div', { class: 'group-title', text: 'Open App' }),
    h('div', { class: 'group' }, prefField('Shortcut name', 'openTemplate', false),
      h('div', { class: 'row tap', onclick: async () => {
        const names = S.apps.filter(a => !a.open_url).map(shortcutName);
        if (!names.length) { alertBox({ title: 'No apps yet', message: 'Add apps first.' }); return; }
        await copyText(names.join('\n'));
        notify(`Copied ${names.length} shortcut name${names.length > 1 ? 's' : ''}, one per line`, { type: 'ok' });
      } }, h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⧉' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy every shortcut name' }), h('div', { class: 'sub', text: 'One per line, to paste into Notes while you make them' }))),
      h('div', { class: 'row tap', onclick: () => { prefs.openReady = {}; delete prefs.openSetupSeen; savePrefs(); notify('Open App will show the setup again for each app', { type: 'ok' }); } },
        h('div', { class: 'row-icon', style: 'background:#8e8e93', text: '↺' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Show the setup again' }), h('div', { class: 'sub', text: 'Each app asks to make its shortcut the next time you tap Open' })))),
    h('div', { class: 'group-foot', text: '{name} becomes the app\'s name: “Open {name}” runs the Shortcut “Open MonopolyGo2” for MonopolyGo2. If a shortcut is missing, Shortcuts sends you back here with its name ready to copy.' }),

    h('div', { class: 'group-title', text: 'Game' }),
    h('div', { class: 'group' },
      h('div', { class: 'row tap', onclick: () => openAlbum() },
        h('div', { class: 'row-icon', style: 'background:#2c8a4b', text: '🃏' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Sticker Album' }), h('div', { class: 'sub', text: `${ALBUM.name}: sets, missing, extras and trades for every account` })),
        h('span', { class: 'chev', text: '›' })),
      h('div', { class: 'row tap', onclick: () => openRewards() },
        h('div', { class: 'row-icon', style: 'background:var(--orange)', text: '🎁' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Free Rewards' }), h('div', { class: 'sub', text: 'Free gift, free shop items and the daily wheel, with alarms' })),
        h('span', { class: 'chev', text: '›' }))),

    h('div', { class: 'group-title', text: 'Your data' }),
    h('div', { class: 'group' },
      h('div', { class: 'row tap', onclick: exportJson },
        h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⬇' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Export apps (JSON)' }), h('div', { class: 'sub', text: `The ${S.apps.length} apps in ${spaceLabel(S.space)}, with folders` })),
        h('span', { class: 'chev', text: '›' })),
      h('div', { class: 'row tap', onclick: () => { s.close(); openCreate({ mode: 'import' }); } },
        h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⬆' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Import apps' }), h('div', { class: 'sub', text: 'JSON backups, .zip app backups, CSV / TXT lists' })),
        h('span', { class: 'chev', text: '›' }))),

    h('button', { class: 'btn red', text: 'Sign Out', onclick: async () => { s.close(); await S.be.signOut(); } }),
    h('div', { class: 'group-foot', style: 'text-align:center;margin-top:14px', text: `iGo ${VERSION}` }));

  const s = openSheet({ full: true, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }), body, onClose: () => S.live.delete(renderGroups) });
  S.live.add(renderGroups);
  renderLinks();
}

// ════════════════════════════════════════════════════════════════
//  iGo's own icon
// ════════════════════════════════════════════════════════════════
// https://name.github.io/repo/ → that repository's build page (null on another address)
function buildPageUrl() {
  const m = /^([\w-]+)\.github\.io$/.exec(location.hostname);
  if (!m) return null;
  const repo = location.pathname.split('/').filter(Boolean)[0] || `${m[1]}.github.io`;
  return `https://github.com/${m[1]}/${encodeURIComponent(repo)}/actions/workflows/iphone-app.yml`;
}
function openAppIconSheet() {
  let busy = false;
  const big = h('img', { class: 'icon-big', src: brand.icon, 'data-brand': true, alt: 'Current iGo icon' });
  const row = h('div', { class: 'icon-pick' }), link = h('div');
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: () => { const f = fileInput.files[0]; fileInput.value = ''; if (f) pick(() => S.be.uploadAppIcon(f)); } });
  async function pick(getUrl) {
    if (busy) return;
    busy = true; draw();
    try {
      const url = await getUrl();
      await S.be.saveAppIcon(url);
      prefs.appIcon = url;
      if (url) prefs.appIcons = [url, ...(prefs.appIcons || []).filter(u => u !== url)].slice(0, 6);
      savePrefs();
      applyBrand(url);
      notify('iGo icon changed', { type: 'ok' });
    } catch (e) { alertBox({ title: 'Could not change the icon', message: e.message }); }
    busy = false; draw();
  }
  function draw() {
    const cur = prefs.appIcon || '';
    const opt = (src, on, label, onclick) => h('button', { type: 'button', class: on ? 'on' : '', title: label, 'aria-label': label, disabled: busy, onclick }, h('img', { src, alt: '' }));
    setKids(row,
      opt(DEFAULT_ICON, !cur, 'iGo default', () => pick(async () => '')),
      (prefs.appIcons || []).map(u => opt(u, u === cur, 'Uploaded icon', () => pick(async () => u))),
      h('button', { type: 'button', title: 'Upload your own', 'aria-label': 'Upload your own', disabled: busy, onclick: () => fileInput.click() }, h('div', { class: 'up' }, busy ? h('div', { class: 'spinner' }) : '＋')),
      fileInput);
    const build = buildPageUrl();
    setKids(link, /^https:/.test(cur) && [
      h('div', { class: 'group-title', text: 'Use it for everyone and the iPhone app' }),
      h('div', { class: 'group' },
        h('div', { class: 'row tap', onclick: async () => notify(await copyText(cur) ? 'Icon link copied' : 'Copy failed', { type: 'ok' }) },
          h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⧉' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy icon link' }), h('div', { class: 'sub', text: 'Paste it as “New icon” when you run the build' }))),
        build && h('a', { class: 'row tap', href: build, target: '_blank', rel: 'noopener' },
          h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '⚙︎' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Open the build page' }), h('div', { class: 'sub', text: 'Run workflow → New icon → Run workflow' })),
          h('span', { class: 'chev', text: '›' }))),
      h('div', { class: 'group-foot', text: 'An installed app’s icon is part of the app, so the iPhone app needs a new build and a reinstall to show it.' })]);
  }
  draw();
  const s = openSheet({ title: 'iGo icon', right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body: h('div', {}, h('div', { class: 'icon-preview' }, big), row,
      h('div', { class: 'group-foot', text: 'Changes the logo in iGo and the browser tab right away. An iGo icon already on your Home Screen keeps its old picture: remove it and use Share → Add to Home Screen again.' }), link) });
}

// ════════════════════════════════════════════════════════════════
//  Shared groups
// ════════════════════════════════════════════════════════════════
const fmtCode = c => (c && c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c || '');

function openGroups() {
  if (needsSchema()) return;
  openSettings();
}

async function createGroupFlow() {
  if (needsSchema()) return;
  const name = await promptBox('New shared group', 'Everyone who joins sees and edits the apps in it. Each person keeps their own install queue.', { placeholder: 'e.g. Family accounts', ok: 'Create' });
  if (name == null) return;
  if (!G.validName(name)) { alertBox({ title: 'Group name', message: '1–40 characters, without < > & " \'' }); return; }
  try {
    const g = await S.be.createGroup(name);
    await refresh();
    openGroup(g.id, { fresh: true });
  } catch (e) { alertBox({ title: 'Could not create the group', message: e.message }); }
}

async function joinGroupFlow() {
  if (needsSchema()) return;
  const code = await promptBox('Join a group', 'Enter the invite code shown in the group on the other account (Settings → Shared groups).', { placeholder: 'ABCD-EFGH', ok: 'Join', max: 12 });
  if (!code) return;
  try {
    const g = await S.be.joinGroup(code);
    await refresh();
    document.querySelectorAll('.sheet-layer > *').forEach(n => n.remove());
    switchSpace(g.id);
    confetti();
    notify(`You joined ${g.name}`, { app: 'Shared group', type: 'ok' });
  } catch (e) { alertBox({ title: 'Could not join', message: e.message }); }
}

function openGroup(gid, { fresh = false } = {}) {
  const body = h('div');
  const me = () => S.user.id;
  const render = () => {
    const g = S.groups.find(x => x.id === gid);
    if (!g) { s.close(); return; }
    const owner = g.members.some(m => m.user_id === me() && m.role === 'owner');
    const apps = S.allApps.filter(a => a.group_id === gid);
    const personal = S.allApps.filter(a => !a.group_id);
    setKids(body,
      h('div', { class: 'big-title', text: g.name }),
      h('div', { class: 'group-foot', style: 'margin:-6px 4px 16px', text: `${apps.length} shared apps · ${g.members.length} ${g.members.length === 1 ? 'person' : 'people'}` }),
      fresh && g.members.length === 1 && h('div', { class: 'group', style: 'padding:12px 14px;font-size:13.5px;line-height:1.45' },
        '🎉 Group created. Sign in to iGo with your other Google account, open Settings → Shared groups → Join with an invite code, and enter the code below.'),
      h('div', { class: 'group-title', text: 'Invite code' }),
      h('div', { class: 'group' }, h('div', { class: 'row' },
        h('div', { class: 'grow invite-code', text: fmtCode(g.invite_code) }),
        h('button', { class: 'btn small', text: 'Copy', onclick: async () => notify(await copyText(fmtCode(g.invite_code)) ? 'Invite code copied' : 'Copy failed', { app: g.name }) }),
        owner && h('button', { class: 'btn small gray', style: 'margin-left:6px', text: 'Reset', title: 'Make a new code (the old one stops working)', onclick: async () => {
          if (!await confirmBox('Reset the invite code?', 'The old code stops working. People already in the group stay in.', 'Reset')) return;
          try { await S.be.resetInvite(gid); await refresh(); } catch (e) { alertBox({ title: 'Could not reset', message: e.message }); }
        } }))),
      h('div', { class: 'group-title', text: 'People' }),
      h('div', { class: 'group' }, g.members.map(m => h('div', { class: 'row' },
        h('div', { class: 'row-icon', style: `background:${m.role === 'owner' ? 'var(--orange)' : 'var(--cell-2)'}`, text: m.role === 'owner' ? '★' : '👤' }),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: (m.email || 'Member') + (m.user_id === me() ? ' (you)' : '') }),
          h('div', { class: 'sub', text: `${m.role === 'owner' ? 'Owner' : 'Member'} · joined ${relTime(m.joined_at)}` })),
        owner && m.user_id !== me() && h('button', { class: 'btn small red', text: 'Remove', onclick: async () => {
          if (!await confirmBox(`Remove ${m.email || 'this person'}?`, 'They stop seeing the shared apps. Apps stay in the group.', 'Remove', true)) return;
          try { await S.be.removeMember(gid, m.user_id); await refresh(); } catch (e) { alertBox({ title: 'Could not remove', message: e.message }); }
        } })))),
      h('div', { class: 'group' },
        h('div', { class: 'row tap', onclick: () => { s.close(); document.querySelectorAll('.sheet-layer > *').forEach(n => n.remove()); switchSpace(gid); } },
          h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '👥' }),
          h('div', { class: 'grow title', text: S.space === gid ? 'Showing this group on the home screen' : 'Show this group on the home screen' }),
          h('span', { class: 'chev', text: '›' })),
        personal.length > 0 && h('div', { class: 'row tap', onclick: () => openMove(personal.map(a => a.id), { copy: true, target: gid }) },
          h('div', { class: 'row-icon', style: 'background:var(--green)', text: '⧉' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy my personal apps in…' }), h('div', { class: 'sub', text: `Share any of your ${personal.length} personal apps; your own copies stay` })),
          h('span', { class: 'chev', text: '›' })),
        apps.length > 0 && h('div', { class: 'row tap', onclick: () => openMove(apps.map(a => a.id), { copy: true, target: 'personal' }) },
          h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⧉' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy group apps to Personal…' }), h('div', { class: 'sub', text: 'Keep your own copies in your own folders' })),
          h('span', { class: 'chev', text: '›' })),
        owner && h('div', { class: 'row tap', onclick: async () => {
          const v = await promptBox('Rename group', '', { value: g.name, ok: 'Save' });
          if (!v || v === g.name) return;
          if (!G.validName(v)) { alertBox({ title: 'Group name', message: '1–40 characters, without < > & " \'' }); return; }
          try { await S.be.renameGroup(gid, v); await refresh(); } catch (e) { alertBox({ title: 'Could not rename', message: e.message }); }
        } }, h('div', { class: 'row-icon', style: 'background:var(--cell-2)', text: '✎' }), h('div', { class: 'grow title', text: 'Rename group' }), h('span', { class: 'chev', text: '›' }))),
      h('button', { class: 'btn red', style: 'margin-top:4px', text: 'Leave group', onclick: async () => {
        const last = g.members.length === 1;
        if (!await confirmBox(`Leave ${g.name}?`, last
          ? 'You are the last person in it, so the group is removed and its apps move back to whoever created them (as personal apps).'
          : 'You stop seeing its apps. Copy any you want to keep to Personal first.', 'Leave', true)) return;
        try { await S.be.leaveGroup(gid); s.close(); await refresh(); notify(`Left ${g.name}`, { app: 'Shared group' }); }
        catch (e) { alertBox({ title: 'Could not leave', message: e.message }); }
      } }),
      owner && g.members.length > 1 && h('button', { class: 'link-btn', style: 'display:block;margin:12px auto;color:var(--red)', text: 'Delete group for everyone', onclick: async () => {
        if (!await confirmBox(`Delete ${g.name} for everyone?`, 'Its apps go back to whoever created them, as personal apps. Others lose access.', 'Delete', true)) return;
        try { await S.be.deleteGroup(gid); s.close(); await refresh(); notify(`Deleted ${g.name}`, { app: 'Shared group' }); }
        catch (e) { alertBox({ title: 'Could not delete', message: e.message }); }
      } }));
  };
  const s = openSheet({ full: true, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }), body, onClose: () => S.live.delete(render) });
  S.live.add(render);
  render();
}

async function makeLink() {
  try {
    const code = await S.be.createLink('Companion ' + new Date().toLocaleDateString());
    const box = h('div', { class: 'code-box', style: 'margin-top:12px;text-align:left', text: code });
    const v = await alertBox({
      title: 'Link code',
      message: `In iGo Companion open Settings → Link account and paste this code. It links to Account ID ${accountCode(S.user.id)}: the companion will show the same ID. Anyone with it can read and change your apps, so keep it private.`,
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
    space: spaceLabel(S.space),
    apps: S.apps.slice().sort(byOrder).map(a => ({ name: a.name, bundle_prefix: a.bundle_prefix, bundle_suffix: a.bundle_suffix, icon: a.icon, folder: a.folder || null, last_installed_at: a.last_installed_at, installs: a.installs, created_at: a.created_at,
      profiles: profilesOf(a.id).map(p => ({ name: p.name, mgo_code: p.mgo_code, links: p.links || [], avatar: p.avatar, notes: p.notes })) })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = h('a', { href: url, download: `igo-apps-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  notify(`Exported ${S.apps.length} apps`, { app: 'Export', type: 'ok' });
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
const playCtx = { S, prefs, savePrefs, appById, avatarEl, needsSchema, refresh: () => refresh(), iconSrc, playReady, promptBox };
initAlbum(playCtx);
initRewards(playCtx);
boot();
