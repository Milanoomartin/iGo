// iGo · Sticker Album: the Doomsday Go! album for every saved game account, laid out like the game
// (round set badges → a set page of 9 cards), plus Missing / Extras lists and a trade planner between accounts.
import { h, setKids, openSheet, alertBox, confirmBox, notify, confetti, seg, toggle, relTime, copyText } from './ui.js';
import { ALBUM, SETS, STICKERS, TOTAL, emptyCounts, fixCounts, albumStats, setHave } from './album-data.js';

let X = null; // { S, prefs, savePrefs, appById, avatarEl, needsSchema, openProfileEditor, iconSrc, playReady }
export function initAlbum(ctx) { X = ctx; }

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
const goldOk = () => !!X.prefs.goldBlitz;
const tradeable = s => !s.gold || goldOk();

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

// small round faces of the accounts that can give / need a sticker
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

  function draw() {
    const pid = curPid();
    const p = acct(pid);
    const counts = (pid && countsOf(pid)) || null;
    setKids(top,
      h('button', { class: 'alb-done', text: 'Done', onclick: close }),
      h('button', { class: 'alb-who', onclick: pickAccount },
        p ? X.avatarEl(p, 26) : h('span', { text: '👤' }),
        h('b', { text: p ? acctName(p) : 'Pick an account' }), h('span', { class: 'caret', text: '▾' })),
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
        h('p', { text: 'Pull it from the official MONOPOLY GO! site with iGo Companion, or start an empty one and tap stickers to fill it in.' }),
        h('a', { class: 'btn green', href: 'https://www.monopolygo.com/sticker-album', target: '_blank', rel: 'noopener', text: 'Pull from monopolygo.com' }),
        h('button', { class: 'btn gray', text: 'Start an empty album', onclick: () => X.S.be.saveAlbum(pid, ALBUM.id, emptyCounts(), { source: 'manual' }).then(() => X.refresh()) })));
      return;
    }
    const tabNow = X.prefs.albumTab || 'sets';
    const body = tabNow === 'missing' ? missingTab(pid, counts) : tabNow === 'extras' ? extrasTab(pid, counts) : tabNow === 'trade' ? tradeTab(pid, counts) : setsTab(pid, counts);
    const keep = scroll.scrollTop;
    setKids(scroll, hero(counts, albumRow(pid)),
      h('div', { class: 'alb-tabs' }, seg([{ label: 'Sets', value: 'sets' }, { label: 'Missing', value: 'missing' }, { label: 'Extras', value: 'extras' }, { label: 'Trade', value: 'trade' }],
        tabNow, v => { X.prefs.albumTab = v; X.savePrefs(); draw(); scroll.scrollTop = 0; })),
      body);
    scroll.scrollTop = keep;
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
      return h('div', { class: 'row tap' + (p.id === curPid() ? ' on' : ''), onclick: () => { setCur(p.id); s.close(); draw(); } },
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
          h('div', { class: 'row' },
            h('div', { class: 'row-icon', style: 'background:#c8a03c', text: '★' }),
            h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Golden Blitz' }), h('div', { class: 'sub', text: 'Gold stickers can only be traded during a Golden Blitz event' })),
            toggle(goldOk(), v => { X.prefs.goldBlitz = v; X.savePrefs(); draw(); }))),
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
      return h('button', { type: 'button', class: 'set-tile' + (done ? ' done' : ''), style: `--c:${set.color};animation-delay:${Math.min(k * 28, 500)}ms`, onclick: () => openSet(set.id) },
        h('div', { class: 'set-badge' }, h('img', { src: set.badge, alt: '', loading: 'lazy', draggable: false }), can && h('div', { class: 'set-gift', title: 'Your other accounts have extras for this set', text: '🎁' })),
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
    return [
      h('div', { class: 'alb-note' }, h('b', { text: `${miss.length} missing` }), fromMine ? ` · ${fromMine} can come from your other accounts 🎁` : ''),
      ...SETS.map(set => {
        const list = set.stickers.filter(s => !(counts[s.i] > 0));
        if (!list.length) return null;
        return h('div', { class: 'alb-sec', style: `--c:${set.color}` },
          h('div', { class: 'alb-sec-h' }, h('img', { src: set.badge, alt: '' }), h('b', { text: set.name }), h('span', { text: `${9 - list.length}/9` })),
          h('div', { class: 'mini-grid' }, list.map(s => stickerCard(s, 0, { mini: true, onclick: () => openSticker(s.i, pid), badge: tradeable(s) ? faces(donors(s.i, pid), 'give') : null }))));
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
      h('div', { class: 'mini-grid' }, ext.sort((a, b) => b.stars - a.stars || counts[b.i] - counts[a.i]).map(s =>
        stickerCard(s, counts[s.i], { mini: true, onclick: () => openSticker(s.i, pid), badge: tradeable(s) ? faces(needers(s.i, pid), 'need') : null }))),
    ];
  }

  // ── Trade: match this account with another one ──
  function tradeTab(pid, counts) {
    const others = withAlbum().filter(p => p.id !== pid);
    const tradesHere = X.S.trades.filter(t => t.album_id === ALBUM.id && (t.from_profile === pid || t.to_profile === pid));
    const open = tradesHere.filter(t => t.status === 'planned' || t.status === 'sent');
    const done = tradesHere.filter(t => t.status === 'done');
    const out = [];
    if (open.length) out.push(h('div', { class: 'group-title' }, h('span', { text: `Open trades (${open.length})` })), h('div', { class: 'group trade-list' }, open.map(t => tradeRow(t, pid))));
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
      try { await X.S.be.createTrades(rows); await X.refresh(); notify(`Planned ${rows.length} trade${rows.length > 1 ? 's' : ''}`, { app: ALBUM.name, icon: ALBUM.icon, type: 'ok' }); }
      catch (e) { alertBox({ title: 'Could not plan trades', message: e.message }); planBtn.disabled = false; }
    });
    sync();
    out.push(
      h('div', { class: 'lane-wrap' }, lane(`${acctName(partner.q)} can give you`, get, partner.q.id, pid, pc)),
      h('div', { class: 'lane-wrap' }, lane(`You can give ${acctName(partner.q)}`, give, pid, partner.q.id, counts)),
      !goldOk() && h('div', { class: 'alb-note', text: '★ Gold stickers are left out: turn on Golden Blitz (⋯ menu) while the event is on.' }),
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
        h('div', { class: 'sp-grid' }, set.stickers.map((s, k) => stickerCard(s, counts[s.i], { delay: 60 + k * 45, onclick: () => openSticker(s.i, pid),
          badge: !(counts[s.i] > 0) && tradeable(s) ? faces(donors(s.i, pid), 'give') : null }))),
        h('div', { class: 'sp-foot', text: `Set ${set.id}/${SETS.length}` }));
      page.classList.remove('in', 'in-l', 'in-r');
      void page.offsetWidth;
      page.classList.add(dir < 0 ? 'in-l' : dir > 0 ? 'in-r' : 'in');
    };
    const go = d => { const nx = cur + d; if (nx < 1 || nx > SETS.length) return; cur = nx; draw2(d); };
    const shut = () => { sl.classList.add('out'); live.delete(draw2); setTimeout(() => sl.remove(), 260); };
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
    live.add(draw2);
    draw2();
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
      s.gold && !goldOk() && h('div', { class: 'group-foot', text: 'Gold sticker: it can only be traded during a Golden Blitz event.' }),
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
  const plan = async (from, to) => {
    try { await X.S.be.createTrades([{ album_id: ALBUM.id, sticker: i, from_profile: from, to_profile: to }]); await X.refresh(); notify(`Trade planned: ${s.name}`, { app: ALBUM.name, icon: s.art, type: 'ok' }); }
    catch (e) { alertBox({ title: 'Could not plan the trade', message: e.message }); }
  };
  const sh = openSheet({ title: 'Sticker', body, right: h('button', { class: 'link-btn', text: 'Done', onclick: () => sh.close() }), onClose: () => { live.delete(draw); X.S.live.delete(draw); } });
  live.add(draw); X.S.live.add(draw);
  draw();
}

// ── a planned / sent / finished trade ──
function tradeRow(t, pid) {
  const s = STICKERS[t.sticker];
  if (!s) return null;
  const from = acct(t.from_profile), to = acct(t.to_profile);
  const incoming = t.to_profile === pid;
  const status = t.status === 'done' ? 'Finished' : t.status === 'sent' ? 'Sent · waiting' : 'Planned';
  return h('div', { class: 'row trade ' + t.status },
    h('img', { class: 'tr-art', src: s.art, alt: '' }),
    h('div', { class: 'grow' },
      h('div', { class: 'title', text: s.name + (s.gold ? ' ★' : '') }),
      h('div', { class: 'sub' }, h('b', { text: acctName(from) }), ' → ', h('b', { text: acctName(to) }), ` · ${status}`)),
    t.status === 'planned' && h('button', { class: 'mini-btn blue', text: incoming ? 'Got it' : 'Sent', title: incoming ? 'Mark received' : 'Mark sent', onclick: () => incoming ? finishTrade(t) : X.S.be.updateTrade(t.id, { status: 'sent' }).then(() => X.refresh()) }),
    t.status === 'sent' && h('button', { class: 'mini-btn green', text: 'Received', onclick: () => finishTrade(t) }),
    t.status !== 'done' && h('button', { class: 'mini-btn', text: '✕', title: 'Cancel this trade', onclick: async () => { await X.S.be.deleteTrades([t.id]); X.refresh(); } }));
}
// finished: one copy moves from the giver's album to the receiver's
async function finishTrade(t) {
  const fc = countsOf(t.from_profile), tc = countsOf(t.to_profile);
  try {
    if (fc) setCount(t.from_profile, t.sticker, Math.max(0, (fc[t.sticker] || 0) - 1), { quiet: true });
    setCount(t.to_profile, t.sticker, ((tc && tc[t.sticker]) || 0) + 1);
    await X.S.be.updateTrade(t.id, { status: 'done' });
    await X.refresh();
    notify(`${STICKERS[t.sticker].name} moved to ${acctName(acct(t.to_profile))}`, { app: ALBUM.name, icon: STICKERS[t.sticker].art, type: 'ok' });
  } catch (e) { alertBox({ title: 'Could not finish the trade', message: e.message }); }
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
