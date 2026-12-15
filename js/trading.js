// iGo · trading rules for the sticker album: the trading day (resets 3:00 AM Eastern), daily limits
// (sends per account, 50 received per account), Golden Blitz windows with their 2 featured gold stickers,
// the Smart Planner (multi-day plan) and the trade reminders.
import { ALBUM, SETS, STICKERS, TOTAL, fixCounts } from './album-data.js';

let X = null; // shared play context from app.js
export function initTrading(ctx) { X = ctx; }

// ── the trading day: 3:00 AM Eastern (America/New_York, so daylight saving is handled) ──
const TZ = 'America/New_York';
const RESET_HOUR = 3;
export const RECEIVE_CAP = 50; // MONOPOLY GO!: at most 50 stickers received per day (trades + gifts)
export const sendLimit = () => Math.max(1, Math.min(99, +(X?.prefs.tradeLimits?.send) || 5));

const fmtKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtParts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function etOffset(t) {
  const p = Object.fromEntries(fmtParts.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
// "2026-12-14" = the trading day that runs 3:00 AM ET Dec 14 → 3:00 AM ET Dec 15
export const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const starts = new Map();
export function dayStart(key) { // the instant the trading day begins (3:00 AM ET)
  if (starts.has(key)) return starts.get(key);
  const [y, m, d] = key.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, RESET_HOUR);
  const t = guess - etOffset(guess);
  const v = t - (etOffset(t) - etOffset(guess)); // second pass for a DST change between the guesses
  starts.set(key, v);
  return v;
}
// the Eastern calendar date, minus one if it's before that date's 3:00 AM reset (exact on DST days too)
export function dayKey(t = Date.now()) {
  const ms = +new Date(t), k = fmtKey.format(new Date(ms));
  return ms < dayStart(k) ? addDays(k, -1) : k;
}
export const today = () => dayKey();
export const nextReset = () => dayStart(addDays(today(), 1));
export function dayLabel(key, { long = false } = {}) {
  const t = today();
  if (key === t) return 'Today';
  if (key === addDays(t, 1)) return 'Tomorrow';
  const [y, m, d] = key.split('-').map(Number);
  const s = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString([], { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: 'short', day: 'numeric' });
  return key < t ? 'Overdue · ' + s : s;
}
export const resetText = () => new Date(nextReset()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const albumEndKey = () => dayKey(new Date(ALBUM.ends).getTime() - 1);

// ── trades & which day they count on ──
export const openTrades = () => (X.S.trades || []).filter(t => t.album_id === ALBUM.id && (t.status === 'planned' || t.status === 'sent'));
// planned → its plan day (never earlier than today), sent / done → the day it was sent
export function tradeDay(t) {
  if (t.status === 'planned') { const k = t.plan_date || today(); return k < today() ? today() : k; }
  return dayKey(t.sent_at || t.updated_at || t.created_at || Date.now());
}
export const isOverdue = t => t.status === 'planned' && t.plan_date && t.plan_date < today();
// how many sends / receives an account has on a trading day (done + sent + still planned for that day)
export function usage(key, extra = []) {
  const u = new Map();
  const get = pid => { if (!u.has(pid)) u.set(pid, { sent: 0, planned: 0, got: 0, incoming: 0 }); return u.get(pid); };
  for (const t of [...(X.S.trades || []), ...extra]) {
    if (t.album_id !== ALBUM.id || t.status === 'canceled' || tradeDay(t) !== key) continue;
    const planned = t.status === 'planned';
    get(t.from_profile)[planned ? 'planned' : 'sent']++;
    get(t.to_profile)[planned ? 'incoming' : 'got']++;
  }
  return { of: pid => get(pid), sends: pid => get(pid).sent + get(pid).planned, receives: pid => get(pid).got + get(pid).incoming };
}

// ── Golden Blitz: windows when the featured gold stickers (2, or any gold if none picked) can be traded ──
export const blitzes = () => (X?.prefs.blitzes || []).filter(b => b && b.start && b.end).sort((a, b) => new Date(a.start) - new Date(b.start));
export function saveBlitzes(list) { X.prefs.blitzes = list.filter(b => new Date(b.end) > Date.now() - 7 * 864e5); X.savePrefs(); }
export const blitzNow = () => blitzes().find(b => new Date(b.start) <= Date.now() && new Date(b.end) > Date.now()) || null;
export const blitzNext = () => blitzes().find(b => new Date(b.end) > Date.now()) || null;
const features = (b, s) => !b.stickers || !b.stickers.length || b.stickers.includes(s.i);
// blitzes that touch a trading day
export const blitzesOn = key => { const a = dayStart(key), z = dayStart(addDays(key, 1)); return blitzes().filter(b => new Date(b.start) < z && new Date(b.end) > a); };
// can sticker s be sent on trading day `key` (optionally only during one chosen blitz)?
export function sendableOn(s, key, onlyBlitz = null) {
  if (!s.gold) return true;
  return blitzesOn(key).some(b => (!onlyBlitz || b.id === onlyBlitz) && features(b, s) && new Date(b.end) > Date.now());
}
// can it be traded at all, now or in a scheduled blitz?
export const tradeableEver = s => !s.gold || blitzes().some(b => new Date(b.end) > Date.now() && features(b, s));
export const blitzLabel = b => {
  const st = (b.stickers || []).map(i => STICKERS[i]?.name).filter(Boolean);
  const when = new Date(b.start).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `${when} · ${st.length ? st.join(' & ') : 'any gold sticker'}`;
};

// ── scheduling one trade: the first day both accounts still have room (and gold is allowed) ──
export function firstFreeDay(from, to, sticker, { extra = [], horizon = 60, onlyBlitz = null } = {}) {
  const s = STICKERS[sticker];
  let key = today();
  for (let d = 0; d < horizon; d++, key = addDays(key, 1)) {
    if (!sendableOn(s, key, onlyBlitz)) continue;
    const u = usage(key, extra);
    if (u.sends(from) < sendLimit() && u.receives(to) < RECEIVE_CAP) return key;
  }
  return null;
}
// give a batch of new trades plan days that respect the limits; returns { rows, skipped }
export function scheduleRows(rows) {
  const placed = [], skipped = [];
  for (const r of rows) {
    const key = r.plan_date && checkDay(r, r.plan_date, placed) ? r.plan_date : firstFreeDay(r.from_profile, r.to_profile, r.sticker, { extra: placed });
    if (!key) { skipped.push(r); continue; }
    placed.push({ ...r, album_id: ALBUM.id, status: 'planned', plan_date: key });
  }
  return { rows: placed, skipped };
}
// planned trades that break the limits (too many on a day, missed days, no day yet) → new days that fit.
// Returns [{ id, plan_date }] for the trades that move.
export function overLimitDays() {
  const days = new Set(openTrades().filter(t => t.status === 'planned').map(tradeDay));
  const over = [];
  for (const k of days) {
    const u = usage(k), ids = new Set(openTrades().flatMap(t => [t.from_profile, t.to_profile]));
    for (const id of ids) if (u.sends(id) > sendLimit() || u.receives(id) > RECEIVE_CAP) { over.push(k); break; }
  }
  return over.sort();
}
export function reflow() {
  const planned = openTrades().filter(t => t.status === 'planned')
    .sort((a, b) => tradeDay(a).localeCompare(tradeDay(b)) || String(a.created_at).localeCompare(String(b.created_at)));
  const plannedIds = new Set(planned.map(t => t.id));
  // count only what's already sent/done, then place every planned trade again in order
  const keepTrades = X.S.trades;
  X.S.trades = keepTrades.filter(t => !plannedIds.has(t.id));
  const placed = [], moves = [];
  try {
    for (const t of planned) {
      const key = firstFreeDay(t.from_profile, t.to_profile, t.sticker, { extra: placed, horizon: 120 }) || tradeDay(t);
      placed.push({ ...t, plan_date: key });
      if (key !== t.plan_date) moves.push({ id: t.id, plan_date: key });
    }
  } finally { X.S.trades = keepTrades; }
  return moves;
}
export const resetLabel = () => { const local = resetText(); return /^3:00\s?AM$/i.test(local) ? '3:00 AM ET' : `${local} (3:00 AM ET)`; };

function checkDay(r, key, extra) {
  const u = usage(key, extra);
  return sendableOn(STICKERS[r.sticker], key) && u.sends(r.from_profile) < sendLimit() && u.receives(r.to_profile) < RECEIVE_CAP;
}

// ════════════════════════════════════════════════════════════════
//  Smart Planner: simulate the albums day by day and fill the needs within the limits
// ════════════════════════════════════════════════════════════════
export const STRATEGIES = [
  { v: 'global', label: 'Everyone helps everyone', sub: 'Balanced: every account gets closer to done' },
  { v: 'focus', label: 'Rally around one', sub: 'All spares go to one account first' },
  { v: 'closers', label: 'Close sets fast', sub: 'Only sends that finish or nearly finish a set (7+/9)' },
];
export const FOCUS = [
  { v: 'all', label: 'All stickers' },
  { v: 'big', label: '4–5★' },
  { v: 'small', label: '1–3★' },
  { v: 'gold', label: '★ Gold (Blitz)' },
];
export const SPANS = [
  { v: 1, label: 'Today' }, { v: 3, label: '3 days' }, { v: 7, label: '1 week' }, { v: 14, label: '2 weeks' }, { v: 'end', label: 'Until the album ends' },
];
const focusOk = (s, f) => f === 'big' ? s.stars >= 4 : f === 'small' ? s.stars <= 3 : f === 'gold' ? s.gold : true;

/**
 * @param {object} o  { accounts: [{id,name}], counts: pid → counts, strategy, focusPid, focus, span, blitz }
 * @returns {{ days: [{ key, trades: [{from,to,sticker}], closes: [string], existing: number }], total, closes, held }}
 */
export function smartPlan(o) {
  const ids = o.accounts.map(a => a.id);
  const sim = {};
  for (const id of ids) sim[id] = fixCounts(o.counts(id));
  // open trades already move stickers: apply them first so nothing is planned twice
  const open = openTrades().filter(t => sim[t.from_profile] && sim[t.to_profile]);
  for (const t of open) {
    if (sim[t.from_profile][t.sticker] >= 2) sim[t.from_profile][t.sticker]--;
    sim[t.to_profile][t.sticker] = Math.max(1, sim[t.to_profile][t.sticker]);
  }
  const last = albumEndKey();
  let n = o.span === 'end' ? 120 : Math.max(1, +o.span || 7);
  const days = [], added = [];
  let key = today();
  for (let d = 0; d < n && key <= last; d++, key = addDays(key, 1)) {
    const base = usage(key, added);
    const addS = {}, addR = {}; // what this day's new trades add (the snapshot above doesn't change as we add)
    const u = { sends: id => base.sends(id) + (addS[id] || 0), receives: id => base.receives(id) + (addR[id] || 0) };
    const existing = open.filter(t => tradeDay(t) === key).length;
    const receivers = o.strategy === 'focus' ? ids.filter(id => id === o.focusPid) : ids;
    const cands = [];
    for (const R of receivers) {
      if (u.receives(R) >= RECEIVE_CAP) continue;
      for (const s of STICKERS) {
        if (sim[R][s.i] > 0 || !focusOk(s, o.focus) || !sendableOn(s, key, o.focus === 'gold' ? o.blitz || null : null)) continue;
        const have = setCount(sim[R], s.set);
        if (o.strategy === 'closers' && have < 7) continue;
        cands.push({ R, s, pr: have * 10 + s.stars + (have === 8 ? 50 : 0) + (s.gold ? 30 : 0) });
      }
    }
    cands.sort((a, b) => b.pr - a.pr);
    const trades = [], closes = [];
    for (const { R, s } of cands) {
      if (sim[R][s.i] > 0 || u.receives(R) >= RECEIVE_CAP) continue;
      const G = ids.filter(g => g !== R && sim[g][s.i] >= 2 && u.sends(g) < sendLimit())
        .sort((a, b) => sim[b][s.i] - sim[a][s.i] || ids.indexOf(a) - ids.indexOf(b))[0];
      if (!G) continue;
      sim[G][s.i]--; sim[R][s.i] = 1;
      addS[G] = (addS[G] || 0) + 1; addR[R] = (addR[R] || 0) + 1;
      const row = { album_id: ALBUM.id, sticker: s.i, from_profile: G, to_profile: R, status: 'planned', plan_date: key };
      added.push(row); trades.push(row);
      if (setCount(sim[R], s.set) === 9) closes.push({ pid: R, set: SETS[s.set - 1] });
    }
    // send-order: one account's sends together (like sending them in the game)
    trades.sort((a, b) => ids.indexOf(a.from_profile) - ids.indexOf(b.from_profile));
    if (trades.length) days.push({ key, trades, closes, existing });
  }
  return { days, total: added.length, closes: days.reduce((m, d) => m + d.closes.length, 0), held: open.length, rows: added };
}
const setCount = (c, setId) => { let n = 0; for (let k = (setId - 1) * 9; k < setId * 9; k++) if (c[k] > 0) n++; return n; };

// ════════════════════════════════════════════════════════════════
//  Reminders (checked by the Free Rewards ticker every 10 s)
// ════════════════════════════════════════════════════════════════
// returns the messages that are due now; `seen` remembers what already fired
export function tradeAlarms(seen, al) {
  if (!X || !X.S.trades || !X.S.user) return [];
  const out = [];
  const k = today();
  const todayStart = dayStart(k);
  const planned = openTrades().filter(t => t.status === 'planned' && tradeDay(t) === k);
  const planKey = 'plan|' + k + '|' + planned.length;
  // the daily reset (or the first time iGo is open that trading day)
  if (al.sendReset !== false && Date.now() - todayStart < 20 * 36e5 && !seen.has('reset|' + k)) {
    seen.add('reset|' + k); seen.add(planKey);
    out.push({ icon: '🔄', text: `Sticker sends reset · ${sendLimit()} sends and ${RECEIVE_CAP} receives per account${planned.length ? ` · ${planned.length} trade${planned.length > 1 ? 's' : ''} planned today` : ''}` });
  } else if (al.trades !== false && planned.length && !seen.has(planKey)) {
    // trades planned for today (once per day, and again if more get planned for today)
    seen.add(planKey);
    out.push({ icon: '📮', text: `${planned.length} sticker trade${planned.length > 1 ? 's' : ''} planned for today` });
  }
  // Golden Blitz starting
  if (al.blitz !== false) for (const b of blitzes()) {
    const st = new Date(b.start).getTime();
    if (st <= Date.now() && new Date(b.end) > Date.now() && !seen.has('blitz|' + b.id)) {
      seen.add('blitz|' + b.id);
      out.push({ icon: '★', text: `Golden Blitz is on: ${(b.stickers || []).map(i => STICKERS[i]?.name).filter(Boolean).join(' & ') || 'gold stickers'} can be traded until ${new Date(b.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` });
    }
  }
  return out;
}

// calendar events: the daily 3:00 AM ET reset, days with planned trades, Golden Blitz starts
export function tradeIcsEvents(stamp, esc) {
  const ev = [];
  const k = today();
  const first = addDays(k, 1).replace(/-/g, '');
  const until = albumEndKey().replace(/-/g, '');
  ev.push(['BEGIN:VEVENT', `UID:igo-sticker-reset-${first}@igo`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART;TZID=${TZ}:${first}T030000`, `DTEND;TZID=${TZ}:${first}T031000`, `RRULE:FREQ=DAILY;UNTIL=${until}T080000Z`,
    `SUMMARY:🔄 Sticker sends reset (${sendLimit()} sends · ${RECEIVE_CAP} receives)`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Sticker sends reset', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  const byDay = new Map();
  for (const t of openTrades().filter(t => t.status === 'planned')) { const d = tradeDay(t); byDay.set(d, (byDay.get(d) || 0) + 1); }
  for (const [d, n] of byDay) {
    const at = Math.max(dayStart(d) + 10 * 60e3, Date.now() + 60e3);
    ev.push(['BEGIN:VEVENT', `UID:igo-trades-${d}@igo`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 15 * 60e3)}`,
      `SUMMARY:📮 ${n} sticker trade${n > 1 ? 's' : ''} planned`, `DESCRIPTION:${esc('Open iGo → Sticker Album → Trade to see who sends what.')}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Sticker trades planned', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  }
  for (const b of blitzes().filter(b => new Date(b.start) > Date.now())) {
    ev.push(['BEGIN:VEVENT', `UID:igo-blitz-${b.id}@igo`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(b.start)}`, `DTEND:${stamp(b.end)}`,
      `SUMMARY:${esc('★ Golden Blitz · ' + ((b.stickers || []).map(i => STICKERS[i]?.name).filter(Boolean).join(' & ') || 'gold stickers'))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Golden Blitz starts', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  }
  return ev;
}
export { TOTAL };
