// Small UI toolkit: element builder, sheets, alerts, banners, confetti, segmented controls, switches.

import { brand } from './branding.js';

export const $ = (s, r = document) => r.querySelector(s);

export function h(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') n.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  const add = c => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  return n;
}

// replaceChildren that skips null/false and flattens arrays
export const setKids = (el, ...c) => el.replaceChildren(...c.flat(Infinity).filter(x => x != null && x !== false));

// ── Time helpers ────────────────────────────────────────────────
export function relTime(iso) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return fmtDate(iso);
}
export const fmtDate = iso => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ── Sheets ──────────────────────────────────────────────────────
export function openSheet({ title = '', left = null, right = null, full = false, body, onClose } = {}) {
  const layer = $('.sheet-layer');
  const bd = h('div', { class: 'backdrop' });
  const titleEl = h('h3', { text: title });
  const head = h('div', { class: 'sheet-head' }, h('div', { class: 'side' }, left), titleEl, h('div', { class: 'side' }, right));
  const bodyEl = h('div', { class: 'sheet-body' }, body);
  const grab = h('div', { class: 'grabber' });
  const sheet = h('div', { class: 'sheet' + (full ? ' full' : '') }, grab, head, bodyEl);
  layer.append(bd, sheet);
  requestAnimationFrame(() => requestAnimationFrame(() => { bd.classList.add('show'); sheet.classList.add('show'); }));

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    sheet.style.transform = '';
    sheet.classList.remove('show');
    bd.classList.remove('show');
    setTimeout(() => { bd.remove(); sheet.remove(); }, 450);
    onClose && onClose();
  };
  bd.addEventListener('click', close);

  // drag the grabber/header down to dismiss
  let startY = null;
  const down = e => { if (e.target.closest('button,input,a')) return; startY = e.clientY; sheet.style.transition = 'none'; };
  const move = e => { if (startY == null) return; const dy = Math.max(0, e.clientY - startY); sheet.style.transform = `translateY(${dy}px)`; };
  const up = e => {
    if (startY == null) return;
    const dy = e.clientY - startY;
    startY = null;
    sheet.style.transition = '';
    if (dy > 110) close(); else sheet.style.transform = '';
  };
  [grab, head].forEach(el => el.addEventListener('pointerdown', down));
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);

  return { close, sheet, body: bodyEl, setTitle: t => { titleEl.textContent = t; } };
}

// ── Alerts ──────────────────────────────────────────────────────
export function alertBox({ title, message, buttons = [{ text: 'OK', value: true, bold: true }], stack = false, content = null }) {
  return new Promise(resolve => {
    const layer = h('div', { class: 'alert-layer' });
    const done = v => { layer.remove(); resolve(v); };
    layer.append(h('div', { class: 'alert' },
      h('div', { class: 'a-body' }, title && h('h4', { text: title }), message && h('p', { text: message }), content),
      h('div', { class: 'a-btns' + (stack || buttons.length > 2 ? ' stack' : '') },
        buttons.map(b => h('button', { class: (b.bold ? 'bold ' : '') + (b.destructive ? 'destructive' : ''), text: b.text, onclick: () => done(b.value) })))));
    $('.screen').append(layer);
  });
}
export const confirmBox = (title, message, okText = 'OK', destructive = false) =>
  alertBox({ title, message, buttons: [{ text: 'Cancel', value: false }, { text: okText, value: true, bold: true, destructive }] });

// ── Notification banners ───────────────────────────────────────
export function notify(msg, { app = 'iGo', icon = brand.icon, type = '', ms = 3200 } = {}) {
  const layer = $('.notif-layer');
  if (!layer) return;
  const n = h('div', { class: 'notif ' + type }, h('img', { src: icon, alt: '' }),
    h('div', {}, h('div', { class: 'n-app', text: app }), h('div', { class: 'n-msg', text: msg })));
  layer.prepend(n);
  while (layer.children.length > 3) layer.lastChild.remove();
  const kill = () => { n.classList.add('out'); setTimeout(() => n.remove(), 350); };
  n.addEventListener('click', kill);
  setTimeout(kill, ms);
}

// ── Confetti ───────────────────────────────────────────────────
export function confetti(count = 70) {
  const box = h('div', { class: 'confetti' });
  const colors = ['#ff453a', '#30d158', '#0a84ff', '#ffd60a', '#bf5af2', '#ff9f0a', '#fff'];
  for (let i = 0; i < count; i++) {
    box.append(h('i', { style: `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-duration:${1.6 + Math.random() * 1.6}s;animation-delay:${Math.random() * .4}s;transform:rotate(${Math.random() * 360}deg)` }));
  }
  $('.screen').append(box);
  setTimeout(() => box.remove(), 3800);
}

// ── Controls ────────────────────────────────────────────────────
export function seg(options, value, onChange) {
  const thumb = h('div', { class: 'seg-thumb' });
  const wrap = h('div', { class: 'seg' }, thumb);
  const btns = options.map(o => h('button', { type: 'button', text: o.label, onclick: () => set(o.value, true) }));
  wrap.append(...btns);
  function set(v, fire) {
    value = v;
    const i = Math.max(0, options.findIndex(o => o.value === v));
    btns.forEach((b, j) => b.classList.toggle('on', i === j));
    thumb.style.left = `calc(${(100 / options.length) * i}% + 2px)`;
    thumb.style.width = `calc(${100 / options.length}% - 4px)`;
    if (fire) onChange && onChange(v);
  }
  set(value, false);
  wrap.setValue = v => set(v, false);
  return wrap;
}

export function toggle(checked, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange && onChange(input.checked));
  return h('label', { class: 'switch' }, input, h('span'));
}

export function stepper(value, min, max, onChange) {
  const b = h('b', { text: value });
  const set = v => { value = Math.min(max, Math.max(min, v)); b.textContent = value; onChange(value); };
  return h('div', { class: 'stepper' },
    h('button', { type: 'button', text: '−', onclick: () => set(value - 1) }), b,
    h('button', { type: 'button', text: '+', onclick: () => set(value + 1) }));
}

// Long-press (iOS "hold to edit"). Swallows the click that follows a long press.
export function onLongPress(el, cb, ms = 520) {
  let t = null, sx = 0, sy = 0, fired = false;
  el.addEventListener('pointerdown', e => {
    fired = false; sx = e.clientX; sy = e.clientY;
    t = setTimeout(() => { fired = true; t = null; if (navigator.vibrate) navigator.vibrate(12); cb(e); }, ms);
  });
  const cancel = () => { if (t) { clearTimeout(t); t = null; } };
  el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) cancel(); });
  el.addEventListener('pointerup', cancel);
  el.addEventListener('pointerleave', cancel);
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('click', e => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = h('textarea', { style: 'position:fixed;opacity:0' });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
