// iGo · Sticker Album: the Doomsday Go! album for every saved game account, laid out like the game
// (round set badges → a set page of 9 cards), plus Missing / Extras lists and a trade planner between accounts.
import { h, setKids, openSheet, alertBox, confirmBox, notify, confetti, seg, toggle, relTime, copyText, stepper } from './ui.js';
import { ALBUM, SETS, STICKERS, TOTAL, emptyCounts, fixCounts, albumStats, setHave } from './album-data.js';
import {
  initTrading, today, dayLabel, nextReset, resetText, resetLabel, overLimitDays, reflow, usage, sendLimit, RECEIVE_CAP, openTrades, tradeDay, isOverdue,
  blitzes, saveBlitzes, blitzNow, blitzNext, blitzLabel, tradeableEver, sendableOn, scheduleRows, smartPlan, STRATEGIES, FOCUS, SPANS,
} from './trading.js';

let X = null; // { S, prefs, savePrefs, appById, avatarEl, needsSchema, openProfileEditor, iconSrc, playReady }
export function initAlbum(ctx) { X = ctx; initTrading(ctx); }

// ── accounts & counts ──────────────────────────────────────────
const appOf = p => X.appById(p.app_id);
export const acctName = p => (p && (p.name || p.player_name || p.mgo_code)) || 'Account';
const byApp = (a, b) => {
  const A = appOf(a), B = appOf(b);
  return (A?.name || '').localeCompare(B?.name || '', undefined, { numeric: true }) || (a.sort_order || 0) - (b.sort_order || 0);
};
export const accounts = () => X.S.profiles.filter(p => appOf(p)).sort(byApp);
const albumRow = pid => X.S.albums.find(a => a.profile_id === pid && a.album_id === ALBUM.id) || null;
export const countsOf = pid => { const r = albumRow(pid); return r ? fixCounts(r.counts) : null; };
const withAlbum = () => accounts().filter(p => albumRow(p.id));
const acct = pid => X.S.profiles.find(p => p.id === pid) || null;
// gold stickers trade only in a Golden Blitz (now or scheduled) that features them
const tradeable = s => tradeableEver(s);
const editing = () => !!X.prefs.albumEdit;
const schemaHint = e => /plan_date|sent_at|schema cache|column/i.test(e.message || '') ? 'Your iGo database needs the 1.8 update: run the new supabase/schema.sql in Supabase, then try again.' : e.message;
// new trades get plan days that keep every account within its daily limits
async function planTrades(rows, { quiet = false } = {}) {
  const { rows: placed, skipped } = scheduleRows(rows);
  if (!placed.length) {
    alertBox({ title: 'No room to plan this', message: `Every day in the next 2 months is full for these accounts (${sendLimit()} sends and ${RECEIVE_CAP} receives a day), or a gold sticker has no Golden Blitz scheduled for it.` });
    return 0;
  }
  try { await X.S.be.createTrades(placed); await X.refresh(); }
  catch (e) { alertBox({ title: 'Could not plan trades', message: schemaHint(e) }); return 0; }
  if (!quiet) {
    const days = [...new Set(placed.map(r => r.plan_date))];
    notify(`Planned ${placed.length} trade${placed.length > 1 ? 's' : ''} for ${days.map(d => dayLabel(d)).slice(0, 3).join(', ')}${days.length > 3 ? '…' : ''}${skipped.length ? ` · ${skipped.length} didn't fit` : ''}`,
      { app: ALBUM.name, icon: ALBUM.icon, type: 'ok', ms: 4500 });
  }
  return placed.length;
}

// the account the album shows (remembered), else the first one with an album
function curPid() {
  const ids = withAlbum().map(p => p.id);
  if (X.prefs.albumProfile && acct(X.prefs.albumProfile)) return X.prefs.albumProfile;
  return ids[0] || accounts()[0]?.id || null;
}
function setCur(pid) { X.prefs.albumProfile = pid; X.savePrefs(); }

// edits wait a moment before saving (so tapping + quickly is one write); refresh() keeps them until they're saved
const pending = new Map(); // pid → counts
const saveT = new Map();
export function mergePending(rows) {
  for (const [pid, counts] of pending) {
    const r = rows.find(a => a.profile_id === pid && a.album_id === ALBUM.id);
    if (r) r.counts = counts; else rows.push({ profile_id: pid, album_id: ALBUM.id, counts, source: 'manual' });
  }
  return rows;
}
function setCount(pid, i, v, { quiet = false } = {}) {
  let row = albumRow(pid);
  if (!row) { row = { profile_id: pid, album_id: ALBUM.id, counts: emptyCounts(), source: 'manual' }; X.S.albums.push(row); }
  const c = fixCounts(row.counts);
  const set = SETS[Math.floor(i / 9)];
  const wasDone = setHave(c, set) === 9, hadAll = albumStats(c).have === TOTAL;
  c[i] = Math.max(0, Math.min(9999, v));
  row.counts = c;
  pending.set(pid, c);
  if (!quiet && !wasDone && setHave(c, set) === 9) celebrateSet(set, acct(pid));
  if (!quiet && !hadAll && albumStats(c).have === TOTAL) { confetti(160); notify(`${acctName(acct(pid))} finished the whole album! 🏆`, { app: ALBUM.name, icon: ALBUM.icon, type: 'ok', ms: 6000 }); }
  clearTimeout(saveT.get(pid));
  saveT.set(pid, setTimeout(async () => {
    try { await X.S.be.saveAlbum(pid, ALBUM.id, c, { source: 'manual' }); pending.delete(pid); }
    catch (e) { notify('Could not save the album: ' + e.message, { type: 'error' }); }
  }, 450));
  redrawAll();
}
const live = new Set();
const redrawAll = () => live.forEach(f => f());

function celebrateSet(set, p) {
  confetti(90);
  notify(`${acctName(p)} completed ${set.name}!`, { app: ALBUM.name, icon: set.badge, type: 'ok', ms: 4500 });
}

// who else (your other accounts) has extras of / is missing sticker i
const donors = (i, pid) => withAlbum().filter(p => p.id !== pid && (countsOf(p.id)[i] || 0) > 1);
const needers = (i, pid) => withAlbum().filter(p => p.id !== pid && !(countsOf(p.id)[i] > 0));

function timeLeft() {
  const ms = new Date(ALBUM.ends) - Date.now();
  if (ms <= 0) return 'Ended';
  const d = Math.floor(ms / 864e5), hr = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  return d ? `${d}d ${hr}h` : `${hr}h ${m}m`;
}

// ── sticker card (owned = the real card art; missing = blank card with the name, like the game) ──
export function stickerCard(s, count, { onclick, delay = null, mini = false, badge = null } = {}) {
  const own = count > 0;
  return h('button', {
    type: 'button',
    class: 'stk' + (own ? ' own' : ' miss') + (s.gold ? ' gold' : '') + (s.super ? ' super' : '') + (mini ? ' mini' : ''),
    style: delay != null ? `animation-delay:${delay}ms` : null, onclick, title: s.name,
  },
  own ? h('img', { src: s.art, alt: s.name, loading: 'lazy', draggable: false })
    : [h('div', { class: 'stk-stars' }, Array.from({ length: s.stars }, () => h('i'))), h('div', { class: 'stk-blank' }, h('span', { text: s.name }))],
  own && count > 1 && h('div', { class: 'stk-plus', text: '+' + (count - 1) }),
  s.gold && own && h('div', { class: 'stk-shine' }),
  badge);
}

// edit mode: tap the card = +1, with a − n + bar under it (0 = missing, 1 = have, 2+ = extras)
function editCard(s, n, pid, { mini = false } = {}) {
  return h('div', { class: 'stk-ed' + (mini ? ' mini' : '') },
    stickerCard(s, n, { mini, onclick: () => setCount(pid, s.i, n + 1), badge: !n ? planMark(s.i, pid, 'in') : n > 1 ? planMark(s.i, pid, 'out') : null }),
    h('div', { class: 'ed-bar' + (n ? ' have' : '') + (n > 1 ? ' extra' : '') },
      h('button', { type: 'button', text: '−', 'aria-label': 'One less', disabled: !n, onclick: () => setCount(pid, s.i, n - 1) }),
      h('b', { text: n ? (n > 1 ? `+${n - 1}` : '✓') : '0' }),
      h('button', { type: 'button', text: '+', 'aria-label': 'One more', onclick: () => setCount(pid, s.i, n + 1) })));
}

// small round faces of the accounts that can give / need a sticker
// open trades (planned or sent) of sticker i coming in to / going out from this account
const tradesFor = (i, pid, dir) => openTrades().filter(t => t.sticker === i && (dir === 'in' ? t.to_profile === pid : t.from_profile === pid));
const shortDay = t => {
  if (t.status === 'sent') return 'sent';
  const k = tradeDay(t), d = dayLabel(k);
  return d === 'Today' || d === 'Tomorrow' ? d : new Date(k + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' });
};
// "📥 [avatar] Today" on a missing card (a trade will bring it), "📤 [avatar] Tue" on an extra (you'll send one)
function planMark(i, pid, dir) {
  const list = tradesFor(i, pid, dir);
  if (!list.length) return null;
  const t = list.slice().sort((a, b) => tradeDay(a).localeCompare(tradeDay(b)))[0];
  const other = acct(dir === 'in' ? t.from_profile : t.to_profile);
  return h('div', { class: 'stk-plan ' + dir, title: `${dir === 'in' ? 'Coming from' : 'Going to'} ${acctName(other)} · ${t.status === 'sent' ? 'sent' : dayLabel(tradeDay(t))}` },
    h('span', { class: 'ar', text: dir === 'in' ? '📥' : '📤' }), other && X.avatarEl(other, 14),
    h('span', { text: shortDay(t) }), list.length > 1 && h('b', { text: '×' + list.length }));
}
function faces(list, cls) {
  if (!list.length) return null;
  return h('div', { class: 'faces ' + cls }, list.slice(0, 3).map(p => X.avatarEl(p, 18)), list.length > 3 && h('b', { text: '+' + (list.length - 3) }));
}

// ════════════════════════════════════════════════════════════════
//  Album page
// ════════════════════════════════════════════════════════════════
export function openAlbum({ profileId = null, tab = null } = {}) {
  if (X.needsSchema() || !X.playReady()) return;
  if (profileId) setCur(profileId);
  if (tab) { X.prefs.albumTab = tab; X.savePrefs(); }
  const layer = h('div', { class: 'album-layer' });
  const scroll = h('div', { class: 'alb-scroll' });
  const top = h('div', { class: 'alb-top' });
  const close = () => { layer.classList.add('out'); live.delete(draw); X.S.live.delete(draw); setTimeout(() => layer.remove(), 300); };
  let quietNext = false; // card flip-in plays when a page opens, not on every count change

  function draw() {
    const pid = curPid();
    const p = acct(pid);
    const counts = (pid && countsOf(pid)) || null;
    setKids(top,
      h('button', { class: 'alb-done', text: 'Done', onclick: close }),
      h('button', { class: 'alb-who', onclick: pickAccount },
        p ? X.avatarEl(p, 26) : h('span', { text: '👤' }),
        h('b', { text: p ? acctName(p) : 'Pick an account' }), h('span', { class: 'caret', text: '▾' })),
      counts && h('button', { class: 'alb-more alb-edit' + (editing() ? ' on' : ''), text: editing() ? 'Done' : '✎', title: editing() ? 'Stop editing' : 'Edit counts by hand',
        onclick: () => { X.prefs.albumEdit = !editing(); X.savePrefs(); redrawAll(); } }),
      h('button', { class: 'alb-more', text: '⋯', title: 'More', onclick: () => moreMenu(pid) }));
    if (!p) {
      setKids(scroll, hero(null), h('div', { class: 'alb-empty' },
        h('div', { class: 'big', text: '🃏' }), h('b', { text: 'No game accounts yet' }),
        h('p', { text: 'Add a game account to one of your apps first (Profiles in the dock, or hold an app → Add account). Then its album lives here.' })));
      return;
    }
    if (!counts) {
      setKids(scroll, hero(null), h('div', { class: 'alb-empty' },
        h('img', { src: ALBUM.icon, alt: '', class: 'float' }), h('b', { text: `No album for ${acctName(p)} yet` }),
        h('p', { text: 'Pull it from the official MONOPOLY GO! site with iGo Companion, or fill it in by hand: start empty and tap what you have, or start full and take away what you are missing.' }),
        h('a', { class: 'btn green', href: 'https://www.monopolygo.com/sticker-album', target: '_blank', rel: 'noopener', text: 'Pull from monopolygo.com' }),
        h('button', { class: 'btn gray', text: '✎ Start empty (all missing)', onclick: () => startManual(pid, emptyCounts()) }),
        h('button', { class: 'btn gray', style: 'margin-top:8px', text: '✎ Start full (all collected)', onclick: () => startManual(pid, emptyCounts().map(() => 1)) })));
      return;
    }
    const tabNow = X.prefs.albumTab || 'sets';
    const body = tabNow === 'missing' ? missingTab(pid, counts) : tabNow === 'extras' ? extrasTab(pid, counts) : tabNow === 'trade' ? tradeTab(pid, counts) : setsTab(pid, counts);
    const keep = scroll.scrollTop;
    scroll.classList.toggle('quiet', quietNext); quietNext = true;
    setKids(scroll, hero(counts, albumRow(pid)),
      editing() && h('div', { class: 'edit-banner' },
        h('b', { text: '✎ Editing ' + acctName(p) }),
        h('span', { text: tabNow === 'missing' ? 'Tap a sticker you got to mark it collected.' : 'Tap a card for +1 · − takes one away · 0 = missing, ✓ = have, +N = extras. Saves by itself.' })),
      h('div', { class: 'alb-tabs' }, seg([{ label: 'Sets', value: 'sets' }, { label: 'Missing', value: 'missing' }, { label: 'Extras', value: 'extras' }, { label: 'Trade', value: 'trade' }],
        tabNow, v => { X.prefs.albumTab = v; X.savePrefs(); quietNext = false; draw(); scroll.scrollTop = 0; })),
      body);
    scroll.scrollTop = keep;
  }

  async function startManual(pid, counts) {
    try { await X.S.be.saveAlbum(pid, ALBUM.id, counts, { source: 'manual' }); X.prefs.albumEdit = true; X.prefs.albumTab = 'sets'; X.savePrefs(); quietNext = false; await X.refresh(); }
    catch (e) { alertBox({ title: 'Could not start the album', message: e.message }); }
  }

  function hero(counts, row) {
    const st = counts ? albumStats(counts) : null;
    return h('div', { class: 'alb-hero' },
      h('img', { class: 'alb-logo', src: ALBUM.logo, alt: ALBUM.name }),
      h('div', { class: 'alb-prize' },
        h('div', { class: 'win', text: st && st.have === TOTAL ? 'Album complete! 🏆' : 'Complete album to win' }),
        h('div', { class: 'loot' },
          h('div', { class: 'loot-i' }, h('span', { class: 'ic', text: '🎲' }), h('b', { text: ALBUM.prize.dice })),
          h('div', { class: 'loot-i' }, h('img', { src: ALBUM.icon, alt: '' })),
          h('div', { class: 'loot-i' }, h('span', { class: 'ic', text: '💵' }), h('b', { text: ALBUM.prize.cash })))),
      h('div', { class: 'alb-meta' },
        h('span', { class: 'left', text: 'Time left: ' + timeLeft() }),
        h('div', { class: 'alb-bar' }, h('i', { style: `width:${st ? st.have / TOTAL * 100 : 0}%` }), h('span', { text: st ? `${st.have}/${TOTAL}` : `0/${TOTAL}` }))),
      st && h('div', { class: 'alb-chips' },
        h('span', { text: `✅ ${st.sets}/22 sets` }), h('span', { text: `⭐ ${st.stars} stars` }), h('span', { text: `🔁 ${st.dupes} extras · ${st.dupeStars}★` }),
        row && row.captured_at && h('span', { class: 'src', text: (row.source === 'companion' ? '⤓ pulled ' : '✎ edited ') + relTime(row.updated_at || row.captured_at) })));
  }

  function pickAccount() {
    const all = accounts();
    const list = h('div', { class: 'group' }, all.map(p => {
      const c = countsOf(p.id), a = appOf(p);
      return h('div', { class: 'row tap' + (p.id === curPid() ? ' on' : ''), onclick: () => { setCur(p.id); s.close(); quietNext = false; draw(); } },
        X.avatarEl(p, 38),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: acctName(p) }),
          h('div', { class: 'sub', text: `${a?.name || ''}${p.player_name ? ' · ' + p.player_name : ''}${c ? ` · ${albumStats(c).have}/${TOTAL}` : ' · no album yet'}` })),
        p.id === curPid() && h('span', { class: 'chev', style: 'color:var(--green)', text: '✓' }));
    }));
    const s = openSheet({ title: 'Whose album?', body: h('div', {}, list, h('div', { class: 'group-foot', text: 'Every game account you saved on your apps has its own album. Accounts in shared groups show up too.' })) });
  }

  function moreMenu(pid) {
    const p = acct(pid);
    const s = openSheet({
      title: 'Album', body: h('div', {},
        h('div', { class: 'group' },
          h('a', { class: 'row tap', href: 'https://www.monopolygo.com/sticker-album', target: '_blank', rel: 'noopener' },
            h('div', { class: 'row-icon', style: 'background:var(--green)', text: '⤓' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Pull from monopolygo.com' }),
              h('div', { class: 'sub', text: 'Open your official sticker album with iGo Companion installed: it reads all 198 stickers and saves them here.' }))),
          h('div', { class: 'row tap', onclick: async () => { s.close(); await copyText(tradePost(pid)); notify('Trade list copied', { app: ALBUM.name, icon: ALBUM.icon, type: 'ok' }); } },
            h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '⧉' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Copy my trade post' }), h('div', { class: 'sub', text: 'Needs and extras as text, ready for a trading group' }))),
          h('div', { class: 'row tap', onclick: () => { s.close(); openPlanner(pid); } },
            h('div', { class: 'row-icon', style: 'background:var(--purple)', text: '✨' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Smart planner' }), h('div', { class: 'sub', text: 'Plan trades between your accounts for the next days, within the daily limits' }))),
          h('div', { class: 'row tap', onclick: () => { s.close(); openBlitz(); } },
            h('div', { class: 'row-icon', style: 'background:#c8a03c', text: '★' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Golden Blitz' }),
              h('div', { class: 'sub', text: blitzNow() ? 'On now · ' + blitzLabel(blitzNow()) : blitzNext() ? 'Next: ' + blitzLabel(blitzNext()) : 'Schedule a blitz and its 2 gold stickers' })))),
        p && h('div', { class: 'group', style: 'margin-top:14px' },
          h('div', { class: 'row tap', onclick: async () => {
            if (!await confirmBox('Clear this album?', `Every sticker count for ${acctName(p)} is set back to 0. Pull it again from monopolygo.com any time.`, 'Clear', true)) return;
            s.close(); pending.delete(pid); await X.S.be.deleteAlbum(pid, ALBUM.id); await X.refresh();
          } }, h('div', { class: 'row-icon', style: 'background:var(--red)', text: '⌫' }), h('div', { class: 'grow title', style: 'color:var(--red)', text: 'Clear this album' })))),
    });
  }

  // ── Sets: the round badges, 3 across, like the game ──
  function setsTab(pid, counts) {
    return h('div', { class: 'set-grid' }, SETS.map((set, k) => {
      const n = setHave(counts, set), done = n === 9;
      const can = !done && set.stickers.some(s => !(counts[s.i] > 0) && donors(s.i, pid).length);
      const ins = set.stickers.filter(s => !(counts[s.i] > 0) && tradesFor(s.i, pid, 'in').length).length;
      const outs = set.stickers.reduce((n, s) => n + tradesFor(s.i, pid, 'out').length, 0);
      return h('button', { type: 'button', class: 'set-tile' + (done ? ' done' : ''), style: `--c:${set.color};animation-delay:${Math.min(k * 28, 500)}ms`, onclick: () => openSet(set.id) },
        h('div', { class: 'set-badge' }, h('img', { src: set.badge, alt: '', loading: 'lazy', draggable: false }), can && !ins && h('div', { class: 'set-gift', title: 'Your other accounts have extras for this set', text: '🎁' }),
          ins + outs > 0 && h('div', { class: 'set-plans' },
            ins > 0 && h('span', { class: 'in', title: `${ins} missing sticker${ins > 1 ? 's' : ''} planned to come in`, text: `📥${ins}` }),
            outs > 0 && h('span', { class: 'out', title: `${outs} extra${outs > 1 ? 's' : ''} planned to send`, text: `📤${outs}` }))),
        h('div', { class: 'set-name', text: set.name }),
        done ? h('div', { class: 'set-check' }, h('span', { text: '✓' }))
          : h('div', { class: 'set-bar' }, h('i', { style: `width:${n / 9 * 100}%` }), h('span', { text: `${n}/9` })));
    }));
  }

  // ── Missing: what this account still needs, and who of yours can give it ──
  function missingTab(pid, counts) {
    const miss = STICKERS.filter(s => !(counts[s.i] > 0));
    if (!miss.length) return h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '🏆' }), h('b', { text: 'Nothing missing!' }), h('p', { text: 'Every sticker is in this album.' }));
    const fromMine = miss.filter(s => tradeable(s) && donors(s.i, pid).length).length;
    const coming = miss.filter(s => tradesFor(s.i, pid, 'in').length).length;
    return [
      h('div', { class: 'alb-note' }, h('b', { text: `${miss.length} missing` }), coming ? ` · 📥 ${coming} planned to come in` : '', fromMine ? ` · ${fromMine} can come from your other accounts 🎁` : ''),
      ...SETS.map(set => {
        const list = set.stickers.filter(s => !(counts[s.i] > 0));
        if (!list.length) return null;
        return h('div', { class: 'alb-sec', style: `--c:${set.color}` },
          h('div', { class: 'alb-sec-h' }, h('img', { src: set.badge, alt: '' }), h('b', { text: set.name }), h('span', { text: `${9 - list.length}/9` })),
          h('div', { class: 'mini-grid' }, list.map(s => stickerCard(s, 0, { mini: true, onclick: () => editing() ? setCount(pid, s.i, 1) : openSticker(s.i, pid),
            badge: planMark(s.i, pid, 'in') || (tradeable(s) ? faces(donors(s.i, pid), 'give') : null) }))));
      }),
    ];
  }

  // ── Extras: duplicates, with who of yours still needs them ──
  function extrasTab(pid, counts) {
    const ext = STICKERS.filter(s => counts[s.i] > 1);
    if (!ext.length) return h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '📭' }), h('b', { text: 'No extras yet' }), h('p', { text: 'Duplicates show up here with how many spare copies you have.' }));
    const st = albumStats(counts);
    const help = ext.filter(s => tradeable(s) && needers(s.i, pid).length).length;
    return [
      h('div', { class: 'alb-note' }, h('b', { text: `${st.dupes} spare copies · ${st.dupeStars}★` }), help ? ` · ${help} help your other accounts` : ''),
      h('div', { class: 'mini-grid' }, ext.sort((a, b) => b.stars - a.stars || a.i - b.i).map(s => editing() ? editCard(s, counts[s.i], pid, { mini: true })
        : stickerCard(s, counts[s.i], { mini: true, onclick: () => openSticker(s.i, pid),
          badge: [planMark(s.i, pid, 'out'), tradeable(s) ? faces(needers(s.i, pid).filter(p => !tradesFor(s.i, pid, 'out').some(t => t.to_profile === p.id)), 'need') : null] }))),
    ];
  }

  // ── Trade: match this account with another one ──
  function tradeTab(pid, counts) {
    const others = withAlbum().filter(p => p.id !== pid);
    const tradesHere = X.S.trades.filter(t => t.album_id === ALBUM.id && (t.from_profile === pid || t.to_profile === pid));
    const allOpen = openTrades();
    const scopeAll = X.prefs.tradeScope === 'all';
    const open = scopeAll ? allOpen : tradesHere.filter(t => t.status === 'planned' || t.status === 'sent');
    const done = tradesHere.filter(t => t.status === 'done');
    const out = [];
    // today: the daily limits per account and when they reset
    const k = today(), u = usage(k);
    const mine = withAlbum();
    out.push(h('div', { class: 'td-card' },
      h('div', { class: 'td-head' },
        h('div', { class: 'grow' }, h('div', { class: 'td-kick', text: 'Today’s trading' }),
          h('div', { class: 'td-reset' }, 'Resets in ', h('b', { 'data-due': String(nextReset()) }, h('span', { class: 'v' })), ` · ${resetLabel()}`)),
        h('button', { class: 'mini-btn', text: `${sendLimit()} sends/day`, title: 'Daily sends per account', onclick: setLimit })),
      h('div', { class: 'td-accts' }, mine.map(q => {
        const s = u.sends(q.id), r = u.receives(q.id);
        return h('div', { class: 'td-acct' + (q.id === pid ? ' me' : '') }, X.avatarEl(q, 26),
          h('div', { class: 'grow' }, h('div', { class: 'td-name', text: acctName(q) }),
            h('div', { class: 'td-meters' },
              meter('📤', s, sendLimit(), `${u.of(q.id).sent} sent, ${u.of(q.id).planned} planned of ${sendLimit()} sends today`),
              meter('📥', r, RECEIVE_CAP, `${u.of(q.id).got} received, ${u.of(q.id).incoming} planned of ${RECEIVE_CAP} receives today`))));
      })),
      (() => {
        const over = overLimitDays(), missed = allOpen.filter(isOverdue).length;
        if (!over.length && !missed) return null;
        return h('div', { class: 'td-warn' },
          h('span', { text: over.length ? `⚠ Too many trades planned for ${over.map(d => dayLabel(d)).join(', ')}: more than ${sendLimit()} sends or ${RECEIVE_CAP} receives for an account.` : `⚠ ${missed} planned trade${missed > 1 ? 's were' : ' was'} not sent on ${missed > 1 ? 'their' : 'its'} day.` }),
          h('button', { class: 'mini-btn', text: 'Spread over days', onclick: async e => {
            e.target.disabled = true;
            const moves = reflow();
            try { for (const m of moves) await X.S.be.updateTrade(m.id, { plan_date: m.plan_date }); await X.refresh(); }
            catch (err) { alertBox({ title: 'Could not move the trades', message: schemaHint(err) }); return; }
            const days = new Set(moves.map(m => m.plan_date));
            notify(moves.length ? `Moved ${moves.length} trade${moves.length > 1 ? 's' : ''} across ${days.size} day${days.size > 1 ? 's' : ''}` : 'Every planned trade already fits', { app: ALBUM.name, icon: ALBUM.icon, type: 'ok' });
          } }));
      })()));
    // Smart planner + Golden Blitz
    const bz = blitzNow() || blitzNext();
    out.push(h('div', { class: 'td-tools' },
      h('button', { class: 'td-tool plan', onclick: () => openPlanner(pid) }, h('span', { class: 'ic', text: '✨' }), h('b', { text: 'Smart planner' }), h('small', { text: 'Plan days ahead' })),
      h('button', { class: 'td-tool blitz' + (blitzNow() ? ' live' : ''), onclick: () => openBlitz() }, h('span', { class: 'ic', text: '★' }),
        h('b', { text: blitzNow() ? 'Golden Blitz ON' : 'Golden Blitz' }),
        h('small', { text: bz ? (blitzNow() ? 'until ' + new Date(bz.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : blitzLabel(bz)) : 'Schedule one' }))));
    // open trades, by trading day
    if (allOpen.length) {
      out.push(h('div', { class: 'group-title' }, h('span', { text: `Open trades (${open.length})` }),
        h('button', { class: 'link-btn', style: 'font-size:13px', text: scopeAll ? 'Only this account' : 'All accounts', onclick: () => { X.prefs.tradeScope = scopeAll ? 'mine' : 'all'; X.savePrefs(); draw(); } })));
      const byDay = new Map();
      for (const t of open.slice().sort((a, b) => tradeDay(a).localeCompare(tradeDay(b)) || (a.status === 'sent') - (b.status === 'sent') || acctOrder(a.from_profile) - acctOrder(b.from_profile))) {
        const d = t.status === 'sent' ? 'sent' : isOverdue(t) ? 'overdue' : tradeDay(t);
        if (!byDay.has(d)) byDay.set(d, []);
        byDay.get(d).push(t);
      }
      const order = [...byDay.keys()].sort((a, b) => (a === 'overdue' ? -2 : a === 'sent' ? -1 : 0) - (b === 'overdue' ? -2 : b === 'sent' ? -1 : 0) || a.localeCompare(b));
      for (const d of order) {
        const list = byDay.get(d);
        out.push(h('div', { class: 'day-h' + (d === k ? ' today' : '') },
          h('b', { text: d === 'sent' ? 'Sent · waiting to arrive' : d === 'overdue' ? 'Missed: still to send' : dayLabel(d, { long: true }) }),
          h('span', { text: `${list.length} trade${list.length > 1 ? 's' : ''}` })),
        h('div', { class: 'group trade-list' }, list.map(t => tradeRow(t, scopeAll ? null : pid))));
      }
      if (!open.length) out.push(h('div', { class: 'alb-note', text: `No open trades for ${acctName(acct(pid))}. ${allOpen.length} for your other accounts.` }));
    }
    if (!others.length) {
      out.push(h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '🤝' }), h('b', { text: 'Add another account to trade' }),
        h('p', { text: 'Trades are planned between your saved game accounts (and accounts in your shared groups). Pull a second account\'s album and matches show up here.' }),
        h('button', { class: 'btn', text: 'Copy my trade post', onclick: async () => { await copyText(tradePost(pid)); notify('Trade list copied', { app: ALBUM.name, icon: ALBUM.icon, type: 'ok' }); } })));
      return out;
    }
    // best partners first
    const score = q => { const c = countsOf(q.id); let give = 0, get = 0; for (const s of STICKERS) { if (!tradeable(s)) continue; if (counts[s.i] > 1 && !(c[s.i] > 0)) give++; if (c[s.i] > 1 && !(counts[s.i] > 0)) get++; } return { give, get }; };
    const ranked = others.map(q => ({ q, ...score(q) })).sort((a, b) => (b.give + b.get) - (a.give + a.get));
    let partner = ranked.find(r => r.q.id === X.prefs.tradePartner) || ranked[0];
    out.push(h('div', { class: 'group-title' }, h('span', { text: 'Trade with' })),
      h('div', { class: 'chips wrap' }, ranked.map(r => h('button', { type: 'button', class: 'chip acct-chip' + (r.q.id === partner.q.id ? ' on' : ''), onclick: () => { X.prefs.tradePartner = r.q.id; X.savePrefs(); draw(); } },
        X.avatarEl(r.q, 22), h('span', { text: acctName(r.q) }), h('b', { text: `${r.get}↓ ${r.give}↑` })))));
    const pc = countsOf(partner.q.id);
    const busy = new Set(open.map(t => t.sticker + '|' + t.from_profile));
    const give = STICKERS.filter(s => tradeable(s) && counts[s.i] > 1 && !(pc[s.i] > 0));
    const get = STICKERS.filter(s => tradeable(s) && pc[s.i] > 1 && !(counts[s.i] > 0));
    const pick = new Set();
    const planBtn = h('button', { class: 'btn', disabled: true });
    const sync = () => { planBtn.disabled = !pick.size; planBtn.textContent = pick.size ? `Plan ${pick.size} trade${pick.size > 1 ? 's' : ''}` : 'Tap stickers to plan trades'; };
    const lane = (title, list, from, to, cnts) => [
      h('div', { class: 'group-title' }, h('span', { text: `${title} (${list.length})` }),
        list.length > 0 && h('button', { class: 'link-btn', style: 'font-size:13px', text: 'Select all', onclick: e => { list.forEach(s => { if (!busy.has(s.i + '|' + from)) pick.add(s.i + '|' + from + '|' + to); }); e.target.closest('.lane-wrap').querySelectorAll('.stk:not(.dim)').forEach(b => b.classList.add('picked')); sync(); } })),
      list.length ? h('div', { class: 'mini-grid lane' }, list.map(s => {
        const key = s.i + '|' + from + '|' + to;
        const planned = busy.has(s.i + '|' + from);
        const el = stickerCard(s, cnts[s.i], { mini: true, badge: planned ? h('div', { class: 'stk-tag', text: 'planned' }) : null, onclick: () => {
          if (planned) return;
          if (pick.has(key)) pick.delete(key); else pick.add(key);
          el.classList.toggle('picked', pick.has(key)); sync();
        } });
        if (planned) el.classList.add('dim');
        return el;
      })) : h('div', { class: 'alb-note', text: 'Nothing to swap this way.' }),
    ];
    planBtn.addEventListener('click', async () => {
      const rows = [...pick].map(k => { const [i, from, to] = k.split('|'); return { album_id: ALBUM.id, sticker: +i, from_profile: from, to_profile: to }; });
      planBtn.disabled = true;
      if (!await planTrades(rows)) planBtn.disabled = false;
    });
    sync();
    out.push(
      h('div', { class: 'group-title' }, h('span', { text: 'Pick trades yourself' })),
      h('div', { class: 'alb-note', text: `Picked trades go on the first day with room: ${sendLimit()} sends per account and ${RECEIVE_CAP} received per account each day.` }),
      h('div', { class: 'lane-wrap' }, lane(`${acctName(partner.q)} can give you`, get, partner.q.id, pid, pc)),
      h('div', { class: 'lane-wrap' }, lane(`You can give ${acctName(partner.q)}`, give, pid, partner.q.id, counts)),
      !blitzes().some(b => new Date(b.end) > Date.now()) && h('div', { class: 'alb-note', text: '★ Gold stickers are left out until you schedule a Golden Blitz (★ above) with the gold stickers it features.' }),
      h('div', { class: 'sticky-go' }, planBtn));
    if (done.length) out.push(h('div', { class: 'group-title' }, h('span', { text: `Finished (${done.length})` }),
      h('button', { class: 'link-btn', style: 'font-size:13px', text: 'Clear', onclick: async () => { await X.S.be.deleteTrades(done.map(t => t.id)); X.refresh(); } })),
    h('div', { class: 'group trade-list' }, done.slice(-12).reverse().map(t => tradeRow(t, pid))));
    return out;
  }

  // ── Set page: cream album page with the set header, 3×3 cards, Set n/22, ‹ ✕ › ──
  function openSet(id) {
    let cur = id;
    const sl = h('div', { class: 'set-layer' });
    const page = h('div', { class: 'set-page' });
    const draw2 = (dir = 0) => {
      const pid = curPid();
      const set = SETS[cur - 1];
      const counts = countsOf(pid) || emptyCounts();
      const n = setHave(counts, set), done = n === 9;
      page.style.setProperty('--c', set.color);
      setKids(page,
        h('div', { class: 'sp-head' + (done ? ' done' : '') },
          h('div', { class: 'sp-badge' }, h('img', { src: set.badge, alt: '' }), h('div', { class: 'sp-name', text: set.name })),
          done ? h('div', { class: 'sp-seal' }, h('div', { class: 'seal' }, h('span', { text: '✓' })), h('div', { class: 'sp-big', text: 'Set Completed!' }))
            : h('div', { class: 'sp-prize' }, h('div', { class: 'sp-win', text: 'Complete set to win' }),
              h('div', { class: 'sp-box' }, h('div', { class: 'loot-i' }, h('span', { class: 'ic', text: '🎲' }), h('b', { text: String(set.dice) })),
                h('div', { class: 'loot-i' }, h('span', { class: 'ic', text: '💵' }), h('b', { text: set.cash || '+ cash' }))))),
        h('div', { class: 'sp-grid' + (editing() ? ' editing' : '') }, set.stickers.map((s, k) => editing() ? editCard(s, counts[s.i] || 0, pid)
          : stickerCard(s, counts[s.i], { delay: 60 + k * 45, onclick: () => openSticker(s.i, pid),
            badge: !(counts[s.i] > 0) ? planMark(s.i, pid, 'in') || (tradeable(s) ? faces(donors(s.i, pid), 'give') : null)
              : counts[s.i] > 1 ? planMark(s.i, pid, 'out') : null }))),
        editing() && h('div', { class: 'sp-edit' },
          h('button', { type: 'button', text: '✓ All collected', onclick: () => set.stickers.forEach(s => { if (!(counts[s.i] > 0)) setCount(pid, s.i, 1, { quiet: s !== set.stickers.at(-1) }); }) }),
          h('button', { type: 'button', text: '0 All missing', onclick: async () => { if (await confirmBox('Mark the whole set missing?', `All 9 ${set.name} stickers (and their extras) go back to 0 for ${acctName(acct(pid))}.`, 'Set to 0', true)) set.stickers.forEach(s => setCount(pid, s.i, 0, { quiet: true })); } }),
          h('button', { type: 'button', class: 'done', text: 'Done editing', onclick: () => { X.prefs.albumEdit = false; X.savePrefs(); redrawAll(); } })),
        h('div', { class: 'sp-foot', text: `Set ${set.id}/${SETS.length}` }));
      page.classList.toggle('quiet', dir === null);
      if (dir === null) return; // a count changed: no page animation
      page.classList.remove('in', 'in-l', 'in-r');
      void page.offsetWidth;
      page.classList.add(dir < 0 ? 'in-l' : dir > 0 ? 'in-r' : 'in');
    };
    const go = d => { const nx = cur + d; if (nx < 1 || nx > SETS.length) return; cur = nx; draw2(d); };
    const redraw2 = () => draw2(null);
    const shut = () => { sl.classList.add('out'); live.delete(redraw2); setTimeout(() => sl.remove(), 260); };
    let sx = null;
    page.addEventListener('pointerdown', e => { sx = e.clientX; });
    page.addEventListener('pointerup', e => { if (sx == null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1); });
    sl.append(h('div', { class: 'set-wrap' }, page),
      h('div', { class: 'set-nav' },
        h('button', { class: 'nav-arrow', text: '‹', onclick: () => go(-1) }),
        h('button', { class: 'nav-x', text: '✕', onclick: shut }),
        h('button', { class: 'nav-arrow', text: '›', onclick: () => go(1) })));
    sl.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); if (e.key === 'Escape') shut(); });
    layer.append(sl);
    sl.tabIndex = -1; sl.focus();
    live.add(redraw2);
    draw2(0);
  }

  layer.append(top, scroll);
  document.querySelector('.screen').append(layer);
  live.add(draw);
  X.S.live.add(draw);
  draw();
}

// ── one sticker: big card, your count, your other accounts, plan a trade ──
function openSticker(i, pid) {
  const s = STICKERS[i];
  const set = SETS[s.set - 1];
  const body = h('div');
  const draw = () => {
    const counts = countsOf(pid) || emptyCounts();
    const n = counts[i] || 0;
    const others = withAlbum().filter(p => p.id !== pid);
    const open = X.S.trades.filter(t => t.sticker === i && (t.status === 'planned' || t.status === 'sent') && (t.from_profile === pid || t.to_profile === pid));
    setKids(body,
      h('div', { class: 'stk-hero', style: `--c:${set.color}` }, stickerCard(s, Math.max(1, n), {}),
        h('div', { class: 'stk-info' },
          h('div', { class: 'stk-set' }, h('img', { src: set.badge, alt: '' }), h('span', { text: `${set.name} · #${s.pos}` })),
          h('h2', { text: s.name }),
          h('div', { class: 'stk-tags' }, h('span', { class: 'tag', text: '★'.repeat(s.stars) }), s.gold && h('span', { class: 'tag gold', text: 'GOLD' }), s.super && h('span', { class: 'tag super', text: 'SUPER' }),
            h('span', { class: 'tag ' + (n ? 'have' : 'need'), text: n ? (n > 1 ? `Have +${n - 1}` : 'Have') : 'Missing' })))),
      h('div', { class: 'group' }, h('div', { class: 'row' },
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'In this album' }), h('div', { class: 'sub', text: n ? `${n} cop${n > 1 ? 'ies' : 'y'}${n > 1 ? ` · ${n - 1} spare` : ''}` : 'Not collected yet' })),
        h('div', { class: 'stepper' },
          h('button', { type: 'button', text: '−', onclick: () => setCount(pid, i, n - 1) }), h('b', { text: n }),
          h('button', { type: 'button', text: '+', onclick: () => setCount(pid, i, n + 1) })))),
      s.gold && h('div', { class: 'group-foot', text: tradeable(s) ? '★ Gold sticker: a trade is planned on a Golden Blitz day that features it.' : '★ Gold sticker: it can only be traded during a Golden Blitz that features it. Schedule one in Trade → Golden Blitz.' }),
      others.length > 0 && h('div', { class: 'group-title' }, h('span', { text: 'Your other accounts' })),
      others.length > 0 && h('div', { class: 'group' }, others.map(q => {
        const qn = countsOf(q.id)[i] || 0;
        const canGet = !n && qn > 1 && tradeable(s), canGive = n > 1 && !qn && tradeable(s);
        const planned = open.some(t => t.from_profile === q.id || t.to_profile === q.id);
        return h('div', { class: 'row' }, X.avatarEl(q, 34),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: acctName(q) }),
            h('div', { class: 'sub', text: qn ? (qn > 1 ? `Has it · +${qn - 1} spare` : 'Has it (no spare)') : 'Missing it' })),
          planned ? h('span', { class: 'sub', text: 'Trade planned' })
            : canGet ? h('button', { class: 'mini-btn green', text: 'Ask for it', onclick: () => plan(q.id, pid) })
              : canGive ? h('button', { class: 'mini-btn blue', text: 'Send it', onclick: () => plan(pid, q.id) }) : null);
      })));
  };
  const plan = (from, to) => planTrades([{ album_id: ALBUM.id, sticker: i, from_profile: from, to_profile: to }]);
  const sh = openSheet({ title: 'Sticker', body, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => sh.close() }), onClose: () => { live.delete(draw); X.S.live.delete(draw); } });
  live.add(draw); X.S.live.add(draw);
  draw();
}

// "Set 5 · Wheels & Wings · #3": where a sticker lives in the album
const setLabel = s => `Set ${s.set} · ${SETS[s.set - 1].name} · #${s.pos}`;
// ── a planned / sent / finished trade ──
function tradeRow(t, pid) {
  const s = STICKERS[t.sticker];
  if (!s) return null;
  const from = acct(t.from_profile), to = acct(t.to_profile);
  const incoming = pid ? t.to_profile === pid : false;
  const status = t.status === 'done' ? 'Finished ' + relTime(t.updated_at) : t.status === 'sent' ? 'Sent ' + relTime(t.sent_at || t.updated_at) : isOverdue(t) ? 'Missed ' + dayLabel(t.plan_date).replace(/^Overdue · /, '') : 'Planned';
  return h('div', { class: 'row trade ' + t.status + (isOverdue(t) ? ' overdue' : '') },
    h('img', { class: 'tr-art', src: s.art, alt: '' }),
    h('div', { class: 'grow' },
      h('div', { class: 'title', text: s.name + (s.gold ? ' ★' : '') }),
      h('div', { class: 'tr-set', style: `--c:${SETS[s.set - 1].color}`, text: setLabel(s) }),
      h('div', { class: 'sub' }, h('b', { text: acctName(from) }), ' → ', h('b', { text: acctName(to) }), ` · ${status}`)),
    t.status === 'planned' && h('button', { class: 'mini-btn blue', text: incoming ? 'Got it' : 'Sent', title: incoming ? 'Mark received' : 'Mark sent', onclick: () => incoming ? finishTrade(t) : markSent(t) }),
    t.status === 'sent' && h('button', { class: 'mini-btn green', text: 'Received', onclick: () => finishTrade(t) }),
    t.status !== 'done' && h('button', { class: 'mini-btn', text: '✕', title: 'Cancel this trade', onclick: async () => { await X.S.be.deleteTrades([t.id]); X.refresh(); } }));
}
// the game's daily limits, checked when you send for real (planned trades already count)
async function limitsOk(t) {
  const k = today(), u = usage(k);
  const sends = u.of(t.from_profile).sent + 1, gets = u.of(t.to_profile).got + 1;
  const s = STICKERS[t.sticker];
  const msgs = [];
  if (sends > sendLimit()) msgs.push(`${acctName(acct(t.from_profile))} already sent ${sends - 1} sticker${sends - 1 === 1 ? '' : 's'} today (limit ${sendLimit()}).`);
  if (gets > RECEIVE_CAP) msgs.push(`${acctName(acct(t.to_profile))} already received ${gets - 1} today (limit ${RECEIVE_CAP}): MONOPOLY GO! won't deliver more until ${resetText()}.`);
  if (s.gold && !sendableOn(s, k)) msgs.push(`${s.name} is a gold sticker and no Golden Blitz featuring it is on today.`);
  if (!msgs.length) return true;
  return confirmBox('Over the daily limit?', msgs.join(' ') + ' Mark it anyway?', 'Mark anyway', true);
}
async function markSent(t) {
  if (!await limitsOk(t)) return;
  try { await X.S.be.updateTrade(t.id, { status: 'sent', sent_at: new Date().toISOString() }); await X.refresh(); }
  catch (e) { alertBox({ title: 'Could not update the trade', message: schemaHint(e) }); }
}
// finished: one copy moves from the giver's album to the receiver's
async function finishTrade(t) {
  if (t.status === 'planned' && !await limitsOk(t)) return;
  const fc = countsOf(t.from_profile), tc = countsOf(t.to_profile);
  try {
    if (fc) setCount(t.from_profile, t.sticker, Math.max(0, (fc[t.sticker] || 0) - 1), { quiet: true });
    setCount(t.to_profile, t.sticker, ((tc && tc[t.sticker]) || 0) + 1);
    await X.S.be.updateTrade(t.id, t.sent_at ? { status: 'done' } : { status: 'done', sent_at: new Date().toISOString() });
    await X.refresh();
    notify(`${STICKERS[t.sticker].name} moved to ${acctName(acct(t.to_profile))}`, { app: ALBUM.name, icon: STICKERS[t.sticker].art, type: 'ok' });
  } catch (e) { alertBox({ title: 'Could not finish the trade', message: e.message }); }
}

// ── small helpers for the Trade tab ──
const acctOrder = pid => { const i = withAlbum().findIndex(p => p.id === pid); return i < 0 ? 999 : i; };
const meter = (icon, n, max, title) => h('span', { class: 'meter' + (n >= max ? ' full' : n ? ' some' : ''), title, style: `--p:${Math.min(1, n / max)}` },
  h('span', { text: icon }), h('b', { text: `${n}/${max}` }));
async function setLimit() {
  const v = await X.promptBox('Sends per day', `How many stickers each account can send in one trading day (it resets at 3:00 AM Eastern). Receiving is always capped at ${RECEIVE_CAP} a day.`,
    { value: String(sendLimit()), placeholder: '5', ok: 'Save', max: 2 });
  if (v == null) return;
  const n = parseInt(v, 10);
  if (!(n >= 1 && n <= 99)) { alertBox({ title: 'Pick 1–99', message: 'Sends per day must be a number from 1 to 99.' }); return; }
  X.prefs.tradeLimits = { ...(X.prefs.tradeLimits || {}), send: n }; X.savePrefs(); redrawAll();
}
const chipRow = (items, cur, onPick) => h('div', { class: 'chips wrap pl-chips' }, items.map(it => h('button', { type: 'button', class: 'chip' + (String(it.v) === String(cur) ? ' on' : ''), disabled: !!it.disabled, onclick: () => onPick(it.v) },
  it.avatar || null, h('span', { text: it.label }))));

// ════════════════════════════════════════════════════════════════
//  Smart planner: a day-by-day plan for all your accounts
// ════════════════════════════════════════════════════════════════
export function openPlanner(pid, preset = {}) {
  const o = Object.assign({ strategy: 'global', focus: 'all', span: 7, focusPid: pid, blitz: '' }, X.prefs.planner || {}, preset);
  if (!acct(o.focusPid) || !countsOf(o.focusPid)) o.focusPid = pid;
  const body = h('div');
  let result = null;
  const save = () => { X.prefs.planner = { strategy: o.strategy, focus: o.focus, span: o.span, focusPid: o.focusPid, blitz: o.blitz }; X.savePrefs(); };
  const pick = (key, v) => { o[key] = v; result = null; save(); draw(); };
  const draw = () => {
    const accts = withAlbum();
    const upcoming = blitzes().filter(b => new Date(b.end) > Date.now());
    if (o.blitz && !upcoming.some(b => b.id === o.blitz)) o.blitz = '';
    setKids(body,
      h('div', { class: 'pl-hero' }, h('div', { class: 'pl-ic', text: '✨' }),
        h('div', { class: 'grow' }, h('b', { text: 'Smart planner' }),
          h('p', { text: `Plays your albums forward day by day (days reset 3:00 AM ET) and fills needs from spares: at most ${sendLimit()} sends and ${RECEIVE_CAP} receives per account a day. Trades you already planned count first; gold only on Golden Blitz days.` }))),
      accts.length < 2 ? h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '🤝' }), h('b', { text: 'Needs 2 accounts with albums' }), h('p', { text: 'Pull or fill in a second account\'s album, then plan trades between them.' })) : [
        h('div', { class: 'group-title' }, h('span', { text: 'Strategy' })),
        h('div', { class: 'pl-strats' }, STRATEGIES.map(st => h('button', { type: 'button', class: 'pl-strat' + (o.strategy === st.v ? ' on' : ''), onclick: () => pick('strategy', st.v) },
          h('b', { text: st.label }), h('small', { text: st.sub })))),
        o.strategy === 'focus' && [h('div', { class: 'group-title' }, h('span', { text: 'Rally around' })),
          chipRow(accts.map(p => ({ v: p.id, label: acctName(p), avatar: X.avatarEl(p, 20) })), o.focusPid, v => pick('focusPid', v))],
        h('div', { class: 'group-title' }, h('span', { text: 'Sticker focus' })),
        chipRow(FOCUS, o.focus, v => pick('focus', v)),
        o.focus === 'gold' && (upcoming.length
          ? [h('div', { class: 'group-title' }, h('span', { text: 'Which Golden Blitz' })),
            chipRow([{ v: '', label: 'Every scheduled blitz' }, ...upcoming.map(b => ({ v: b.id, label: blitzLabel(b) }))], o.blitz, v => pick('blitz', v))]
          : h('div', { class: 'alb-note pl-warn' }, 'No Golden Blitz scheduled: gold stickers can only be planned on a blitz day. ',
            h('button', { class: 'link-btn', text: 'Schedule one', onclick: () => openBlitz() }))),
        h('div', { class: 'group-title' }, h('span', { text: 'Plan ahead' })),
        chipRow(SPANS, o.span, v => pick('span', v)),
        h('div', { class: 'group' }, h('div', { class: 'row' }, h('div', { class: 'row-icon', style: 'background:var(--blue)', text: '📤' }),
          h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Sends per account a day' }), h('div', { class: 'sub', text: `Receives: ${RECEIVE_CAP} a day (fixed)` })),
          stepper(sendLimit(), 1, 99, v => { X.prefs.tradeLimits = { ...(X.prefs.tradeLimits || {}), send: v }; X.savePrefs(); result = null; }))),
        h('button', { class: 'btn pl-go', text: result ? '↻ Plan again' : '✨ Make a plan', onclick: () => {
          result = smartPlan({ accounts: accts, counts: id => countsOf(id), strategy: o.strategy, focusPid: o.focusPid, focus: o.focus, span: o.span, blitz: o.blitz });
          draw();
          body.querySelector('.pl-result')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } }),
        result && h('div', { class: 'pl-result' }, preview(result))]);
  };
  function preview(r) {
    if (!r.total) return h('div', { class: 'alb-empty' }, h('div', { class: 'big', text: '🤷' }), h('b', { text: 'No new trades found' }),
      h('p', { text: `${r.held ? `${r.held} open trade${r.held > 1 ? 's' : ''} already count. ` : ''}No spare can fill a need within the daily limits in this window. Try another strategy, focus or a longer span.` }));
    return [
      h('div', { class: 'pl-sum' }, h('b', { text: `${r.total} trade${r.total > 1 ? 's' : ''} over ${r.days.length} day${r.days.length > 1 ? 's' : ''}` }),
        r.closes ? h('span', { text: ` · completes ${r.closes} set${r.closes > 1 ? 's' : ''} 🏁` }) : null),
      h('button', { class: 'btn green', text: `Add all ${r.total} to my plan`, onclick: async e => {
        e.target.disabled = true;
        const n = await planTrades(r.rows.map(x => ({ ...x })));
        if (n) { result = null; s.close(); X.prefs.albumTab = 'trade'; X.savePrefs(); redrawAll(); } else e.target.disabled = false;
      } }),
      ...r.days.map(d => {
        const senders = [];
        for (const t of d.trades) { let g = senders.find(x => x.from === t.from_profile); if (!g) senders.push(g = { from: t.from_profile, list: [] }); g.list.push(t); }
        return h('div', { class: 'pl-day' },
          h('div', { class: 'day-h' + (d.key === today() ? ' today' : '') }, h('b', { text: dayLabel(d.key, { long: true }) }),
            h('span', { text: `${d.trades.length} new${d.existing ? ` · ${d.existing} already planned` : ''}` })),
          d.closes.length > 0 && h('div', { class: 'pl-closes', text: '🏁 ' + d.closes.map(c => `${acctName(acct(c.pid))}: ${c.set.name}`).join(' · ') }),
          senders.map(g => h('div', { class: 'pl-sender' },
            h('div', { class: 'pl-sender-h' }, X.avatarEl(acct(g.from), 22), h('b', { text: acctName(acct(g.from)) }), h('span', { text: `sends ${g.list.length}` })),
            h('div', { class: 'pl-thumbs' }, g.list.map(t => h('div', { class: 'pl-th' + (STICKERS[t.sticker].gold ? ' gold' : '') },
              h('img', { src: STICKERS[t.sticker].art, alt: STICKERS[t.sticker].name, title: `${STICKERS[t.sticker].name} · ${setLabel(STICKERS[t.sticker])}` }),
              h('small', { class: 'pl-set', style: `--c:${SETS[STICKERS[t.sticker].set - 1].color}`, text: `Set ${STICKERS[t.sticker].set} · ${SETS[STICKERS[t.sticker].set - 1].name}` }),
              h('small', { text: '→ ' + acctName(acct(t.to_profile)) })))))));
      }),
    ];
  }
  const s = openSheet({ title: 'Smart planner', full: true, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }), body,
    onClose: () => X.S.live.delete(draw) });
  X.S.live.add(draw);
  draw();
}

// ════════════════════════════════════════════════════════════════
//  Golden Blitz: schedule each blitz with the 2 gold stickers it features
// ════════════════════════════════════════════════════════════════
export function openBlitz() {
  const golds = STICKERS.filter(s => s.gold);
  const body = h('div');
  const nextHour = () => { const d = new Date(Date.now() + 36e5); d.setMinutes(0, 0, 0); return d; };
  const local = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const form = { start: local(nextHour()), hours: 2, stickers: [] };
  const draw = () => {
    const list = blitzes().filter(b => new Date(b.end) > Date.now() - 864e5);
    const startIn = h('input', { type: 'datetime-local', value: form.start, onchange: e => { form.start = e.target.value; } });
    setKids(body,
      h('div', { class: 'pl-hero gold' }, h('div', { class: 'pl-ic', text: '★' }),
        h('div', { class: 'grow' }, h('b', { text: 'Golden Blitz' }),
          h('p', { text: 'For a short time, gold stickers can be sent. Add each blitz with when it runs and the 2 gold stickers it features: iGo plans those gold trades on that day only, and reminds you when it starts.' }))),
      list.length > 0 && h('div', { class: 'group-title' }, h('span', { text: 'Scheduled' })),
      list.length > 0 && h('div', { class: 'group' }, list.map(b => {
        const on = new Date(b.start) <= Date.now() && new Date(b.end) > Date.now(), over = new Date(b.end) <= Date.now();
        return h('div', { class: 'row bz-row' + (on ? ' on' : '') + (over ? ' over' : '') },
          h('div', { class: 'bz-thumbs' }, (b.stickers || []).length ? b.stickers.map(i => h('img', { src: STICKERS[i].art, alt: '' })) : h('span', { class: 'bz-any', text: '★' })),
          h('div', { class: 'grow' },
            h('div', { class: 'title', text: (on ? '● On now · ' : over ? 'Ended · ' : '') + ((b.stickers || []).map(i => STICKERS[i]?.name).join(' & ') || 'Any gold sticker') }),
            h('div', { class: 'sub', text: `${new Date(b.start).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} → ${new Date(b.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` })),
          !over && h('button', { class: 'mini-btn green', text: 'Plan', title: 'Plan gold trades for this blitz', onclick: () => { s.close(); openPlanner(curPid(), { focus: 'gold', blitz: b.id }); } }),
          h('button', { class: 'mini-btn', text: '✕', title: 'Remove', onclick: () => { saveBlitzes(blitzes().filter(x => x.id !== b.id)); draw(); redrawAll(); } }));
      })),
      h('div', { class: 'group-title' }, h('span', { text: 'Add a Golden Blitz' })),
      h('div', { class: 'group' },
        h('div', { class: 'row' }, h('div', { class: 'grow title', text: 'Starts' }), startIn),
        h('div', { class: 'row' }, h('div', { class: 'grow title', text: 'Lasts' }),
          h('div', { class: 'chips' }, [1, 2, 4, 8, 24].map(n => h('button', { type: 'button', class: 'chip' + (form.hours === n ? ' on' : ''), text: n + 'h', onclick: () => { form.hours = n; draw(); } }))))),
      h('div', { class: 'group-title' }, h('span', { text: `Featured gold stickers (${form.stickers.length}/2)` }),
        form.stickers.length > 0 && h('button', { class: 'link-btn', style: 'font-size:13px', text: 'Clear', onclick: () => { form.stickers = []; draw(); } })),
      h('div', { class: 'mini-grid bz-pick' }, golds.map(g => {
        const on = form.stickers.includes(g.i);
        const spare = withAlbum().filter(p => (countsOf(p.id)[g.i] || 0) > 1).length, need = withAlbum().filter(p => !(countsOf(p.id)[g.i] > 0)).length;
        const el = stickerCard(g, 1, { mini: true, badge: h('div', { class: 'stk-tag', text: `${spare}🔁 ${need}❔` }), onclick: () => {
          if (on) form.stickers = form.stickers.filter(i => i !== g.i);
          else if (form.stickers.length < 2) form.stickers = [...form.stickers, g.i];
          else form.stickers = [form.stickers[1], g.i];
          draw();
        } });
        if (on) el.classList.add('picked');
        return el;
      })),
      h('div', { class: 'alb-note', text: '🔁 = your accounts with a spare · ❔ = your accounts missing it. Pick none to allow every gold sticker.' }),
      h('button', { class: 'btn', text: 'Add this Golden Blitz', onclick: () => {
        const st = new Date(form.start);
        if (isNaN(st)) { alertBox({ title: 'When does it start?', message: 'Pick the start date and time.' }); return; }
        const b = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), start: st.toISOString(), end: new Date(st.getTime() + form.hours * 36e5).toISOString(), stickers: form.stickers.slice(0, 2) };
        saveBlitzes([...blitzes(), b]);
        form.stickers = [];
        notify('Golden Blitz scheduled: ' + blitzLabel(b), { app: ALBUM.name, icon: ALBUM.icon, type: 'ok', ms: 4500 });
        draw(); redrawAll();
      } }));
  };
  const s = openSheet({ title: 'Golden Blitz', full: true, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => s.close() }), body });
  draw();
}

// needs + extras as text for trading groups
function tradePost(pid) {
  const c = countsOf(pid) || emptyCounts();
  const p = acct(pid);
  const line = list => SETS.map(set => { const xs = list.filter(s => s.set === set.id); return xs.length ? `S${set.id} ${set.name}: ${xs.map(s => s.name + (s.gold ? ' (gold)' : '')).join(', ')}` : null; }).filter(Boolean).join('\n');
  const need = STICKERS.filter(s => !(c[s.i] > 0));
  const extra = STICKERS.filter(s => c[s.i] > 1);
  return [`${ALBUM.name} · ${acctName(p)}${p && p.player_name ? ` (${p.player_name})` : ''} · ${albumStats(c).have}/${TOTAL}`,
    p && p.links && p.links[0] ? `Add me: ${p.links[0]}` : null, '',
    `NEED (${need.length})`, line(need) || '—', '',
    `HAVE EXTRAS (${extra.length})`, line(extra.map(s => s)) || '—'].filter(x => x != null).join('\n');
}

// ── home-screen widget: progress of the account the album shows ──
export function albumWidget(onOpen) {
  const pid = curPid();
  const p = acct(pid);
  const c = pid && countsOf(pid);
  const st = c ? albumStats(c) : null;
  const pct = st ? st.have / TOTAL : 0;
  const R = 26, L = 2 * Math.PI * R;
  const ring = h('div', { class: 'aw-ring' });
  ring.innerHTML = `<svg viewBox="0 0 64 64"><circle class="t" cx="32" cy="32" r="${R}"/><circle class="b" cx="32" cy="32" r="${R}" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - pct)}"/></svg>`;
  ring.append(h('img', { src: ALBUM.icon, alt: '' }));
  return h('button', { class: 'mini-widget album-w', onclick: onOpen },
    ring,
    h('div', { class: 'mw-main' },
      h('div', { class: 'mw-kicker', text: 'Sticker Album' }),
      h('div', { class: 'mw-title', text: st ? `${st.have}/${TOTAL}` : 'Doomsday Go!' }),
      h('div', { class: 'mw-sub', text: st ? `${acctName(p)} · ${st.sets}/22 sets` : 'Tap to set up' })));
}
