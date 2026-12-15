// iGo · Free Rewards: the MONOPOLY GO! web shop's free gift + free items and the Tycoon Club daily wheel,
// per game account. iGo Companion (on monopolygo.com) collects them and reports when each is ready again;
// iGo counts down, rings an alarm when one is ready and can put reminders in your calendar.
import { h, setKids, openSheet, alertBox, notify, toggle, relTime, fmtDate } from './ui.js';
import { tradeAlarms, tradeIcsEvents } from './trading.js';

let X = null; // { S, prefs, savePrefs, appById, avatarEl, needsSchema, refresh, promptBox, playReady }
export function initRewards(ctx) { X = ctx; startTicker(); }

const SITE = 'https://www.monopolygo.com';
export const KINDS = [
  { k: 'gift', col: 'gift_at', label: 'Free Gift', short: 'Gift', icon: '🎁', where: 'Shop', path: '/shop' },
  { k: 'free', col: 'free_at', label: 'Free Shop Items', short: 'Shop', icon: '🛍️', where: 'Shop', path: '/shop' },
  { k: 'wheel', col: 'wheel_at', label: 'Daily Wheel', short: 'Wheel', icon: '🎡', where: 'Tycoon Club', path: '/benefits' },
];
const acctName = p => (p && (p.name || p.player_name || p.mgo_code)) || 'Account';
const appOf = p => X.appById(p.app_id);
const rowOf = pid => X.S.rewards.find(r => r.profile_id === pid) || null;
const alarms = () => Object.assign({ gift: true, free: true, wheel: true, sound: true, sendReset: true, trades: true, blitz: true }, X.prefs.alarms || {});
const TRADE_ALARMS = [
  { k: 'sendReset', icon: '🔄', label: 'Sticker sends reset', sub: 'Every day at 3:00 AM Eastern' },
  { k: 'trades', icon: '📮', label: 'Trades planned for today', sub: 'When the day has planned sticker trades' },
  { k: 'blitz', icon: '★', label: 'Golden Blitz starts', sub: 'For each blitz you scheduled' },
];
const ready = (r, kind) => !!r && (!r[kind.col] || new Date(r[kind.col]) <= Date.now());
// accounts that iGo Companion has seen on monopolygo.com (or that you linked by hand)
const tracked = () => X.S.profiles.filter(p => appOf(p) && (p.player_name || rowOf(p.id)))
  .sort((a, b) => (appOf(a)?.name || '').localeCompare(appOf(b)?.name || '', undefined, { numeric: true }));
export const runUrl = (pid, path = '/shop') => `${SITE}${path}#igo-run=${pid}`;
export const switchUrl = pid => `${SITE}/shop#igo-switch=${pid}`;

function left(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d) return `${d}d ${hr}h`;
  if (hr) return `${hr}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}
// a live countdown chip (updated every second by the ticker)
function timerChip(r, kind) {
  const due = r && r[kind.col] ? new Date(r[kind.col]).getTime() : 0;
  const el = h('div', { class: 'rw-chip', 'data-due': String(due), title: due ? `${kind.label}: ${fmtDate(r[kind.col])}` : kind.label },
    h('span', { class: 'ic', text: kind.icon }),
    h('div', {}, h('div', { class: 'k', text: kind.short }), h('b', { class: 'v' })));
  paint(el);
  return el;
}
function paint(el) {
  const due = +el.dataset.due;
  const v = el.querySelector('.v');
  const isReady = !due || due <= Date.now();
  el.classList.toggle('ready', isReady);
  if (v) v.textContent = isReady ? 'Ready!' : left(due - Date.now());
}

// ── alarms: banner + chime + vibration (+ a system notification when iGo is in the background) ──
let audio = null;
function chime() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    [[784, 0], [988, 0.16], [1319, 0.32]].forEach(([f, d]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5);
      o.connect(g).connect(audio.destination); o.start(t + d); o.stop(t + d + 0.55);
    });
  } catch { /* no audio */ }
}
document.addEventListener('pointerdown', () => { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* */ } }, { once: true });

const FIRED_KEY = 'igo_alarm_fired_v1';
const fired = new Set((() => { try { return JSON.parse(localStorage.getItem(FIRED_KEY)) || []; } catch { return []; } })());
function ring(msg, title, tag) {
  notify(msg, { app: title, icon: 'assets/icons/tycoon-cheer.webp', type: 'ok', ms: 8000 });
  if (alarms().sound) chime();
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate([120, 80, 120]);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification('iGo · ' + title, { body: msg, icon: 'assets/icons/tycoon-cheer.webp', tag }); } catch { /* */ }
  }
}
function checkAlarms() {
  if (!X || !X.S.user) return;
  const al = alarms();
  // sticker trading: daily reset at 3:00 AM ET, trades planned today, Golden Blitz starting
  const before = fired.size;
  const msgs = tradeAlarms(fired, al);
  if (fired.size !== before) localStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-200)));
  if (msgs.length) ring(msgs.map(m => `${m.icon} ${m.text}`).join(' · '), 'Sticker Trades', 'igo-trades');
  if (!X.S.rewards) return;
  const due = [];
  for (const p of tracked()) {
    const r = rowOf(p.id);
    if (!r) continue;
    for (const kind of KINDS) {
      if (!al[kind.k] || !r[kind.col]) continue;
      const t = new Date(r[kind.col]).getTime();
      const key = `${p.id}|${kind.k}|${t}`;
      if (t <= Date.now() && Date.now() - t < 6 * 3600e3 && !fired.has(key)) { fired.add(key); due.push({ p, kind, r }); }
    }
  }
  if (!due.length) return;
  localStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-200)));
  const msg = due.length === 1 ? `${due[0].kind.icon} ${due[0].kind.label} is ready for ${acctName(due[0].p)}` : `${due.length} free rewards are ready: ${[...new Set(due.map(d => acctName(d.p)))].join(', ')}`;
  ring(msg, 'Free Rewards', 'igo-rewards');
  X.S.live.forEach(f => f());
}
let ticking = false;
function startTicker() {
  if (ticking) return;
  ticking = true;
  setInterval(() => document.querySelectorAll('[data-due]').forEach(paint), 1000);
  setInterval(checkAlarms, 10000);
  setTimeout(checkAlarms, 3000);
}

// reminders as a calendar file (real alarms on the phone even when iGo is closed)
function icsFile() {
  const stamp = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ev = [];
  for (const p of tracked()) {
    const r = rowOf(p.id);
    if (!r) continue;
    for (const kind of KINDS) {
      if (!r[kind.col] || new Date(r[kind.col]) <= Date.now()) continue;
      const t = r[kind.col];
      ev.push(['BEGIN:VEVENT', `UID:igo-${p.id}-${kind.k}-${stamp(t)}@igo`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(t)}`, `DTEND:${stamp(new Date(t).getTime() + 10 * 60e3)}`,
        `SUMMARY:${kind.icon} ${kind.label} ready · ${acctName(p).replace(/[,;\\]/g, ' ')}`, `URL:${runUrl(p.id, kind.path)}`, `DESCRIPTION:Open ${SITE}${kind.path} to collect`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Free reward ready', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
    }
  }
  // sticker trading: the daily 3:00 AM ET reset, days with planned trades, Golden Blitz starts
  if (X.S.albums && X.S.albums.length) ev.push(...tradeIcsEvents(stamp, t => String(t).replace(/[,;\\]/g, ' ').replace(/[\r\n]+/g, ' ')));
  return ev.length ? ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iGo//Reminders//EN', ...ev, 'END:VCALENDAR'].join('\r\n') : null;
}

// ════════════════════════════════════════════════════════════════
//  Rewards page
// ════════════════════════════════════════════════════════════════
export function openRewards() {
  if (X.needsSchema() || !X.playReady()) return;
  const body = h('div');
  const draw = () => {
    const list = tracked();
    const others = X.S.profiles.filter(p => appOf(p) && !list.includes(p));
    const readyCount = list.reduce((n, p) => n + KINDS.filter(k => ready(rowOf(p.id), k) && rowOf(p.id)).length, 0);
    const al = alarms();
    setKids(body,
      h('div', { class: 'rw-hero' },
        h('div', { class: 'rw-burst' }, h('span', { text: '🎁' })),
        h('div', { class: 'grow' },
          h('div', { class: 'rw-kicker', text: 'MONOPOLY GO! web shop · Tycoon Club' }),
          h('div', { class: 'rw-title', text: readyCount ? `${readyCount} free reward${readyCount > 1 ? 's' : ''} ready` : list.length ? 'All collected ✓' : 'Free rewards' }),
          h('div', { class: 'rw-sub', text: 'With iGo Companion, an open monopolygo.com tab collects the free gift and free shop items and spins the daily wheel when each timer runs out.' })),
        h('a', { class: 'btn green rw-go', href: `${SITE}/shop`, target: '_blank', rel: 'noopener', text: 'Open Shop' })),
      list.length
        ? list.map(p => card(p))
        : h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '🛍️' }), h('b', { text: 'No accounts seen on monopolygo.com yet' }),
          h('p', { text: 'Install iGo Companion (1.7), open monopolygo.com and sign in. The companion asks which of your iGo accounts it is, then keeps the timers here.' })),
      others.length > 0 && h('div', { class: 'group-title' }, h('span', { text: 'Other accounts' })),
      others.length > 0 && h('div', { class: 'group' }, others.map(p => h('div', { class: 'row' }, X.avatarEl(p, 32),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: acctName(p) }), h('div', { class: 'sub', text: `${appOf(p)?.name || ''} · not linked to monopolygo.com` })),
        h('button', { class: 'mini-btn blue', text: 'Link', onclick: () => linkName(p) })))),
      h('div', { class: 'group-title' }, h('span', { text: 'Alarms' })),
      h('div', { class: 'group' },
        KINDS.map(kind => h('div', { class: 'row' }, h('div', { class: 'row-icon', style: 'background:var(--cell-2)', text: kind.icon }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: `${kind.label} reset` }), h('div', { class: 'sub', text: 'When it is ready to collect again' })),
          toggle(al[kind.k], v => { X.prefs.alarms = { ...alarms(), [kind.k]: v }; X.savePrefs(); }))),
        TRADE_ALARMS.map(t => h('div', { class: 'row' }, h('div', { class: 'row-icon', style: 'background:var(--cell-2)', text: t.icon }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: t.label }), h('div', { class: 'sub', text: t.sub })),
          toggle(al[t.k], v => { X.prefs.alarms = { ...alarms(), [t.k]: v }; X.savePrefs(); }))),
        h('div', { class: 'row' }, h('div', { class: 'row-icon', style: 'background:var(--orange)', text: '🔔' }),
          h('div', { class: 'grow title', text: 'Play a sound' }), toggle(al.sound, v => { X.prefs.alarms = { ...alarms(), sound: v }; X.savePrefs(); if (v) chime(); })),
        'Notification' in window && Notification.permission !== 'granted' && h('div', { class: 'row tap', onclick: async () => { try { await Notification.requestPermission(); } catch { /* */ } draw(); } },
          h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '📣' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Allow notifications' }), h('div', { class: 'sub', text: Notification.permission === 'denied' ? 'Blocked in your browser settings' : 'So alarms reach you when iGo is in the background' }))),
        h('div', { class: 'row tap', onclick: addToCalendar },
          h('div', { class: 'row-icon', style: 'background:var(--red)', text: '📅' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Add reminders to Calendar' }), h('div', { class: 'sub', text: 'Reward timers, the daily 3:00 AM ET sticker reset, planned trade days and Golden Blitzes as calendar alarms, even with iGo closed' })))),
      h('div', { class: 'group-foot', text: 'Only free things are ever pressed: the FREE GIFT button, items marked FREE and the SPIN! button. Paid offers and Loyalty Point purchases are never touched.' }));
  };

  function card(p) {
    const r = rowOf(p.id);
    const app = appOf(p);
    const nReady = r ? KINDS.filter(k => ready(r, k)).length : 0;
    return h('div', { class: 'rw-card' + (nReady ? ' hot' : '') },
      h('div', { class: 'rw-head' },
        X.avatarEl(p, 44),
        h('div', { class: 'grow' },
          h('div', { class: 'rw-name', text: acctName(p) }),
          h('div', { class: 'rw-meta', text: [p.player_name ? `“${p.player_name}” on monopolygo.com` : null, app?.name].filter(Boolean).join(' · ') })),
        r && r.loyalty_points != null && h('div', { class: 'rw-lp', title: 'Loyalty Points' }, h('span', { text: '💎' }), h('b', { text: Number(r.loyalty_points).toLocaleString() }))),
      r ? h('div', { class: 'rw-timers' }, KINDS.map(k => timerChip(r, k)))
        : h('div', { class: 'rw-note', text: 'Not checked yet: open monopolygo.com signed in as this account.' }),
      r && r.last_result && h('div', { class: 'rw-note' }, h('b', { text: relTime(r.last_run_at) + ': ' }), r.last_result),
      h('div', { class: 'rw-actions' },
        h('a', { class: 'mini-btn green', href: runUrl(p.id), target: '_blank', rel: 'noopener', text: nReady ? `Collect ${nReady} now` : 'Open & check' }),
        h('a', { class: 'mini-btn blue', href: switchUrl(p.id), target: '_blank', rel: 'noopener', text: 'Switch to this account' }),
        h('label', { class: 'rw-auto' }, h('span', { text: 'Auto' }), toggle(r ? r.auto_collect !== false : true, async v => {
          try { await X.S.be.saveRewards(p.id, { auto_collect: v, player_name: p.player_name || null }); X.refresh(); } catch (e) { alertBox({ title: 'Could not save', message: e.message }); }
        }))));
  }

  async function linkName(p) {
    const v = await X.promptBox('Name on monopolygo.com', `The player name shown when ${acctName(p)} is signed in on monopolygo.com. iGo Companion also asks for this the first time it sees a new name.`,
      { value: p.player_name || p.name || '', placeholder: 'e.g. Milano', ok: 'Link', max: 60 });
    if (v == null) return;
    try { await X.S.be.updateProfile(p.id, { player_name: v || null }); await X.refresh(); } catch (e) { alertBox({ title: 'Could not link', message: e.message }); }
  }

  function addToCalendar() {
    const ics = icsFile();
    if (!ics) { alertBox({ title: 'Nothing to remind you of', message: 'Every free reward is ready right now, no timers are known yet, and no account has a sticker album.' }); return; }
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = h('a', { href: url, download: 'igo-reminders.ics' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const s = openSheet({
    title: 'Free Rewards', full: true,
    right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }),
    body, onClose: () => X.S.live.delete(draw),
  });
  X.S.live.add(draw);
  draw();
}

// ── home-screen widget: how many are ready, or the next countdown ──
export function rewardsWidget(onOpen) {
  const list = X.S.rewards ? tracked() : [];
  let readyN = 0, next = null;
  for (const p of list) {
    const r = rowOf(p.id);
    if (!r) continue;
    for (const k of KINDS) {
      if (ready(r, k)) readyN++;
      else { const t = new Date(r[k.col]).getTime(); if (!next || t < next.t) next = { t, p, k }; }
    }
  }
  const sub = !list.length ? 'Gift · shop · daily wheel' : readyN ? 'Tap to collect' : next ? `${next.k.icon} ${acctName(next.p)}` : '';
  return h('button', { class: 'mini-widget rewards-w' + (readyN ? ' hot' : ''), onclick: onOpen },
    h('div', { class: 'rw-burst sm' }, h('span', { text: readyN ? '🎁' : '⏳' })),
    h('div', { class: 'mw-main' },
      h('div', { class: 'mw-kicker', text: 'Free Rewards' }),
      readyN ? h('div', { class: 'mw-title', text: `${readyN} ready` })
        : next ? h('div', { class: 'mw-title', 'data-due': String(next.t) }, h('b', { class: 'v' })) : h('div', { class: 'mw-title', text: 'Set up' }),
      h('div', { class: 'mw-sub', text: sub })));
}
