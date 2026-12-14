// Data layer. SupaBackend talks to your Supabase project; DemoBackend keeps everything in this browser
// (and fakes a companion that "signs" queued apps so the queue can be tried out).

import { IGO_CONFIG } from './config.js';

const ACTIVE = ['queued', 'signing'];
const nowIso = () => new Date().toISOString();
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
export const appBaseUrl = () => new URL('.', location.href).href;

function b64url(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Square-crop + shrink an uploaded picture to 256×256 so icons stay small.
export async function resizeIcon(file, size = 256) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    const blob = await new Promise(res => c.toBlob(res, 'image/webp', 0.9));
    return blob && blob.size ? blob : await new Promise(res => c.toBlob(res, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
const blobToDataUrl = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

// ────────────────────────────────────────────────────────────────
//  Demo (localStorage)
// ────────────────────────────────────────────────────────────────
class DemoBackend {
  constructor() {
    this.demo = true;
    this.key = 'igo_demo_v1';
    this.listeners = new Set();
    this.authListeners = new Set();
    try { this.db = JSON.parse(localStorage.getItem(this.key)); } catch { this.db = null; }
    if (!this.db) this.db = this.seed();
    this.timer = setInterval(() => this.simulate(), 1000);
  }
  async init() {}

  seed() {
    const h = 3600e3, now = Date.now();
    const mk = (name, suffix, icon, installedAgo, installs) => ({
      id: uuid(), user_id: 'demo', name, bundle_prefix: IGO_CONFIG.bundlePrefix, bundle_suffix: suffix,
      icon: 'preset:' + icon, last_installed_at: installedAgo == null ? null : new Date(now - installedAgo).toISOString(),
      installs: installs || 0, created_at: new Date(now - 30 * h).toISOString(),
    });
    return {
      user: null,
      simulate: true,
      apps: [
        mk('Tycoon2', IGO_CONFIG.bundleBase + '2', 'tycoon-cheer', 20 * h, 3),
        mk('Tycoon3', IGO_CONFIG.bundleBase + '3', 'tycoon-scheme', 19 * h, 2),
        mk('WittyOtter', IGO_CONFIG.bundleBase + 'k3x9', 'tycoon-cheer', 1 * h, 1),
        mk('LuckyPanda482', IGO_CONFIG.bundleBase + 'q7ma', 'tycoon-scheme', null, 0),
      ],
      jobs: [],
      builds: [{ user_id: 'demo', build_id: 'demo-build', name: 'Tycoon Mod', bundle_id: IGO_CONFIG.bundlePrefix + IGO_CONFIG.bundleBase + '1', uploaded_at: new Date(now - 6 * h).toISOString() }],
      links: [],
    };
  }
  save() { localStorage.setItem(this.key, JSON.stringify(this.db)); }
  emit() { this.save(); this.listeners.forEach(f => f()); }
  subscribe(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  onAuth(cb) { this.authListeners.add(cb); }
  setAuth(u) { this.db.user = u; this.save(); this.authListeners.forEach(f => f(u)); }

  async getUser() { return this.db.user; }
  async signIn(email) { this.setAuth({ id: 'demo', email: email || 'demo@igo.local' }); }
  async signUp(email) { this.setAuth({ id: 'demo', email: email || 'demo@igo.local' }); return { needsConfirm: false }; }
  async google() { this.setAuth({ id: 'demo', email: 'demo.google@igo.local' }); }
  async signOut() { this.setAuth(null); }

  async listApps() { return this.db.apps.slice().sort((a, b) => a.created_at.localeCompare(b.created_at)); }
  async createApps(rows) {
    const taken = new Set(this.db.apps.map(a => (a.bundle_prefix + a.bundle_suffix).toLowerCase()));
    const out = [];
    for (const r of rows) {
      const prefix = r.bundle_prefix || IGO_CONFIG.bundlePrefix;
      const k = (prefix + r.bundle_suffix).toLowerCase();
      if (taken.has(k)) throw new Error(`Bundle ID ${prefix}${r.bundle_suffix} already exists`);
      taken.add(k);
      const row = { id: uuid(), user_id: 'demo', installs: 0, last_installed_at: null, created_at: nowIso(), icon: 'preset:tycoon-cheer', bundle_prefix: prefix, ...r };
      this.db.apps.push(row);
      out.push(row);
    }
    this.emit();
    return out;
  }
  async updateApp(id, patch) {
    const a = this.db.apps.find(x => x.id === id);
    if (!a) throw new Error('App not found');
    if (patch.bundle_suffix && this.db.apps.some(x => x.id !== id && (x.bundle_prefix + x.bundle_suffix).toLowerCase() === (a.bundle_prefix + patch.bundle_suffix).toLowerCase())) {
      throw new Error('That bundle ID is already used by another app');
    }
    Object.assign(a, patch);
    this.emit();
  }
  async deleteApps(ids) {
    const s = new Set(ids);
    this.db.apps = this.db.apps.filter(a => !s.has(a.id));
    this.db.jobs = this.db.jobs.filter(j => !s.has(j.app_id));
    this.emit();
  }

  async listJobs() { return this.db.jobs.filter(j => j.status !== 'canceled').slice().sort((a, b) => a.queued_at.localeCompare(b.queued_at)); }
  async enqueue(appIds) {
    const active = new Set(this.db.jobs.filter(j => ACTIVE.includes(j.status)).map(j => j.app_id));
    let t = Date.now();
    for (const id of appIds) {
      if (active.has(id)) continue;
      this.db.jobs.push({ id: uuid(), user_id: 'demo', app_id: id, status: 'queued', itms_url: null, error: null, attempts: 0, queued_at: new Date(t++).toISOString(), started_at: null, finished_at: null });
    }
    this.emit();
  }
  async retry(jobIds) {
    let t = Date.now();
    for (const j of this.db.jobs) if (jobIds.includes(j.id)) Object.assign(j, { status: 'queued', error: null, itms_url: null, queued_at: new Date(t++).toISOString(), started_at: null, finished_at: null });
    this.emit();
  }
  async cancel(jobIds) { this.db.jobs = this.db.jobs.filter(j => !(jobIds.includes(j.id) && j.status === 'queued')); this.emit(); }
  async clearFinished() { this.db.jobs = this.db.jobs.filter(j => ACTIVE.includes(j.status)); this.emit(); }

  async latestBuild() { return this.db.builds.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] || null; }

  async uploadIcon(file) { return blobToDataUrl(await resizeIcon(file, 160)); }

  async createLink(label) {
    const key = randomHex(24);
    this.db.links.push({ id: uuid(), label: label || 'Companion', created_at: nowIso(), last_used_at: null, revoked_at: null });
    this.emit();
    return 'IGO1.' + b64url(JSON.stringify({ u: 'demo', a: 'demo', k: key, w: appBaseUrl() }));
  }
  async listLinks() { return this.db.links.filter(l => !l.revoked_at); }
  async revokeLink(id) { const l = this.db.links.find(x => x.id === id); if (l) l.revoked_at = nowIso(); this.emit(); }

  // Pretend companion: signs one queued app at a time, 4–9 s each, ~15 % failures.
  get simulating() { return this.db.simulate !== false; }
  set simulating(v) { this.db.simulate = !!v; this.save(); }
  companionOnline() { return this.simulating; }
  simulate() {
    if (!this.db.user || !this.simulating) return;
    const signing = this.db.jobs.find(j => j.status === 'signing');
    if (signing) {
      if (Date.now() >= signing._doneAt) {
        const fail = Math.random() < 0.15;
        Object.assign(signing, fail
          ? { status: 'failed', error: 'Signing failed: the server timed out (demo)', finished_at: nowIso() }
          : { status: 'signed', itms_url: 'itms-services://?action=download-manifest&url=https%3A%2F%2Fexample.invalid%2Fdemo%2F' + signing.id, finished_at: nowIso() });
        if (!fail) {
          const a = this.db.apps.find(x => x.id === signing.app_id);
          if (a) { a.last_installed_at = nowIso(); a.installs = (a.installs || 0) + 1; }
        }
        delete signing._doneAt;
        this.emit();
      }
      return;
    }
    const next = this.db.jobs.find(j => j.status === 'queued');
    if (next) {
      Object.assign(next, { status: 'signing', started_at: nowIso(), attempts: (next.attempts || 0) + 1, _doneAt: Date.now() + 4000 + Math.random() * 5000 });
      this.emit();
    }
  }
}

// ────────────────────────────────────────────────────────────────
//  Supabase
// ────────────────────────────────────────────────────────────────
class SupaBackend {
  constructor() {
    this.demo = false;
    this.listeners = new Set();
  }
  async init() {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    this.sb = createClient(IGO_CONFIG.supabaseUrl, IGO_CONFIG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
  }
  ok({ data, error }) { if (error) throw new Error(error.message || String(error)); return data; }
  redirect() { return location.origin + location.pathname; }

  async getUser() { const { data } = await this.sb.auth.getSession(); return data.session?.user || null; }
  onAuth(cb) { this.sb.auth.onAuthStateChange((_e, s) => cb(s?.user || null)); }
  async signIn(email, password) { this.ok(await this.sb.auth.signInWithPassword({ email, password })); }
  async signUp(email, password) {
    const data = this.ok(await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: this.redirect() } }));
    return { needsConfirm: !data.session };
  }
  async google() { this.ok(await this.sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: this.redirect() } })); }
  async resetPassword(email) { this.ok(await this.sb.auth.resetPasswordForEmail(email, { redirectTo: this.redirect() })); }
  async signOut() { await this.sb.auth.signOut(); }

  async listApps() { return this.ok(await this.sb.from('apps').select('*').order('created_at', { ascending: true })); }
  async createApps(rows) {
    const payload = rows.map(r => ({ bundle_prefix: IGO_CONFIG.bundlePrefix, ...r }));
    try {
      return this.ok(await this.sb.from('apps').insert(payload).select());
    } catch (e) {
      if (/duplicate key/i.test(e.message)) throw new Error('One of those bundle IDs already exists');
      throw e;
    }
  }
  async updateApp(id, patch) {
    try { this.ok(await this.sb.from('apps').update(patch).eq('id', id)); }
    catch (e) { if (/duplicate key/i.test(e.message)) throw new Error('That bundle ID is already used by another app'); throw e; }
  }
  async deleteApps(ids) { this.ok(await this.sb.from('apps').delete().in('id', ids)); }

  async listJobs() { return this.ok(await this.sb.from('install_jobs').select('*').neq('status', 'canceled').order('queued_at', { ascending: true })); }
  async enqueue(appIds) {
    const active = new Set((await this.listJobs()).filter(j => ACTIVE.includes(j.status)).map(j => j.app_id));
    const t = Date.now();
    const rows = appIds.filter(id => !active.has(id)).map((app_id, i) => ({ app_id, queued_at: new Date(t + i).toISOString() }));
    if (rows.length) this.ok(await this.sb.from('install_jobs').insert(rows));
  }
  async retry(jobIds) {
    const t = Date.now();
    await Promise.all(jobIds.map((id, i) => this.sb.from('install_jobs')
      .update({ status: 'queued', error: null, itms_url: null, queued_at: new Date(t + i).toISOString(), started_at: null, finished_at: null })
      .eq('id', id).then(r => this.ok(r))));
  }
  async cancel(jobIds) { this.ok(await this.sb.from('install_jobs').delete().in('id', jobIds).eq('status', 'queued')); }
  async clearFinished() { this.ok(await this.sb.from('install_jobs').delete().in('status', ['signed', 'failed', 'canceled'])); }

  async latestBuild() {
    const rows = this.ok(await this.sb.from('builds').select('*').order('uploaded_at', { ascending: false }).limit(1));
    return rows[0] || null;
  }

  async uploadIcon(file) {
    const user = await this.getUser();
    const blob = await resizeIcon(file, 256);
    const ext = blob.type === 'image/png' ? 'png' : 'webp';
    const path = `${user.id}/${uuid()}.${ext}`;
    this.ok(await this.sb.storage.from('icons').upload(path, blob, { contentType: blob.type, upsert: false }));
    return this.sb.storage.from('icons').getPublicUrl(path).data.publicUrl;
  }

  async createLink(label) {
    const key = randomHex(32);
    this.ok(await this.sb.from('link_keys').insert({ key_hash: await sha256Hex(key), label: label || 'Companion' }));
    return 'IGO1.' + b64url(JSON.stringify({ u: IGO_CONFIG.supabaseUrl, a: IGO_CONFIG.supabaseAnonKey, k: key, w: appBaseUrl() }));
  }
  async listLinks() {
    return this.ok(await this.sb.from('link_keys').select('id,label,created_at,last_used_at,revoked_at').is('revoked_at', null).order('created_at', { ascending: false }));
  }
  async revokeLink(id) { this.ok(await this.sb.from('link_keys').update({ revoked_at: nowIso() }).eq('id', id)); }

  companionOnline() { return null; } // decided from link last_used_at / job activity in the UI

  subscribe(cb) {
    this.listeners.add(cb);
    if (!this.channel) {
      const fire = () => this.listeners.forEach(f => f());
      this.channel = this.sb.channel('igo-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'apps' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'install_jobs' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'builds' }, fire)
        .subscribe();
      this.poll = setInterval(fire, 20000); // safety net if Realtime is off
    }
    return () => this.listeners.delete(cb);
  }
}

export async function createBackend() {
  const b = IGO_CONFIG.supabaseUrl && IGO_CONFIG.supabaseAnonKey ? new SupaBackend() : new DemoBackend();
  await b.init();
  return b;
}
