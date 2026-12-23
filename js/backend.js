// Data layer. SupaBackend talks to your Supabase project; DemoBackend keeps everything in this browser
// (and fakes a companion that "signs" queued apps so the queue can be tried out).

import { IGO_CONFIG } from './config.js';
import { native, nativeAuth, APP_SCHEME } from './native.js';
import { squareIcon } from './branding.js';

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
    let order = 0;
    const mk = (name, suffix, icon, installedAgo, installs) => ({
      sort_order: ++order,
      id: uuid(), user_id: 'demo', name, bundle_prefix: IGO_CONFIG.bundlePrefix, bundle_suffix: suffix,
      icon: 'preset:' + icon, last_installed_at: installedAgo == null ? null : new Date(now - installedAgo).toISOString(),
      installs: installs || 0, created_at: new Date(now - 30 * h).toISOString(),
    });
    const t2 = mk('Tycoon2', IGO_CONFIG.bundleBase + '2', 'tycoon-cheer', 20 * h, 3);
    const t3 = mk('Tycoon3', IGO_CONFIG.bundleBase + '3', 'tycoon-scheme', 19 * h, 2);
    t2.folder = t3.folder = 'Main';
    const witty = mk('WittyOtter', IGO_CONFIG.bundleBase + 'k3x9', 'tycoon-cheer', 1 * h, 1);
    [t2, t3].forEach(a => { a.installed_version = '1.82.0'; a.installed_build_at = new Date(now - 72 * h).toISOString(); });
    witty.installed_version = '1.83.0'; witty.installed_build_at = new Date(now - 6 * h).toISOString();
    return {
      user: null,
      simulate: true,
      groups: [],
      apps: [
        t2, t3, witty,
        mk('LuckyPanda482', IGO_CONFIG.bundleBase + 'q7ma', 'tycoon-scheme', null, 0),
      ],
      profiles: [
        { id: uuid(), app_id: t2.id, name: 'Main account', mgo_code: 'MGO-7K2Q9', links: ['https://mply.io/example-main'], avatar: null, notes: '', sort_order: 1, created_at: new Date(now - 20 * h).toISOString() },
        { id: uuid(), app_id: t2.id, name: 'Alt account', mgo_code: 'MGO-3XP4L', links: [], avatar: null, notes: 'Daily dice friend', sort_order: 2, created_at: new Date(now - 19 * h).toISOString() },
      ],
      jobs: [],
      builds: [
        { user_id: 'demo', build_id: 'demo-build', name: 'Tycoon Mod', version: '1.83.0', bundle_id: IGO_CONFIG.bundlePrefix + IGO_CONFIG.bundleBase + '1', uploaded_at: new Date(now - 6 * h).toISOString() },
        { user_id: 'demo', build_id: 'demo-build-old', name: 'Tycoon Mod', version: '1.82.0', bundle_id: IGO_CONFIG.bundlePrefix + IGO_CONFIG.bundleBase + '1', uploaded_at: new Date(now - 72 * h).toISOString() },
      ],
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

  async schemaReady() { return true; }
  // a bundle ID is unique within a space (personal, or one group)
  spaceKey(a) { return (a.group_id || 'me') + '|' + (a.bundle_prefix + a.bundle_suffix).toLowerCase(); }
  async listApps() {
    this.db.groups = this.db.groups || [];
    const mine = new Set(this.db.groups.map(g => g.id));
    return this.db.apps.filter(a => !a.group_id || mine.has(a.group_id)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async createApps(rows) {
    const taken = new Set(this.db.apps.map(a => this.spaceKey(a)));
    const out = [];
    const t0 = Date.now() / 1000;
    for (const [i, r] of rows.entries()) {
      const row = { id: uuid(), user_id: 'demo', installs: 0, last_installed_at: null, created_at: nowIso(), icon: 'preset:tycoon-cheer',
        group_id: null, folder: null, sort_order: t0 + i * 1e-3, ...r, bundle_prefix: r.bundle_prefix || IGO_CONFIG.bundlePrefix };
      const k = this.spaceKey(row);
      if (taken.has(k)) throw new Error(`Bundle ID ${row.bundle_prefix}${row.bundle_suffix} already exists`);
      taken.add(k);
      this.db.apps.push(row);
      out.push(row);
    }
    this.emit();
    return out;
  }
  async updateApp(id, patch) {
    const a = this.db.apps.find(x => x.id === id);
    if (!a) throw new Error('App not found');
    const next = { ...a, ...patch };
    if (this.db.apps.some(x => x.id !== id && this.spaceKey(x) === this.spaceKey(next))) {
      throw new Error(`${a.name}: that bundle ID is already used by another app there`);
    }
    Object.assign(a, patch);
    this.emit();
  }

  // ── Game accounts saved on an app ──
  async listProfiles() {
    const ids = new Set((await this.listApps()).map(a => a.id));
    return (this.db.profiles || []).filter(p => ids.has(p.app_id)).map(p => ({ ...p, links: [...(p.links || [])] }));
  }
  async createProfiles(rows) {
    this.db.profiles = this.db.profiles || [];
    const t0 = Date.now() / 1000;
    const out = rows.map((r, i) => ({ id: uuid(), name: '', mgo_code: null, links: [], avatar: null, notes: null, sort_order: t0 + i * 1e-3, created_at: nowIso(), updated_at: nowIso(), ...r }));
    this.db.profiles.push(...out);
    this.emit();
    return out;
  }
  async updateProfile(id, patch) {
    const p = (this.db.profiles || []).find(x => x.id === id);
    if (!p) throw new Error('That account was deleted');
    Object.assign(p, patch, { updated_at: nowIso() });
    this.emit();
  }
  async deleteProfile(id) { this.db.profiles = (this.db.profiles || []).filter(p => p.id !== id); this.emit(); }

  // ── Sticker album, trades, rewards (1.7) ──
  seedPlay() {
    const ps = this.db.profiles || [];
    const main = ps.find(p => p.name === 'Main account'), alt = ps.find(p => p.name === 'Alt account');
    let r = 7;
    const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    // Main account = the album from the screenshots (sets 1–9), the rest filled in to make 120 / 198
    const top = [1,2,6,1,6,8,4,4,4, 2,6,4,2,2,7,4,7,3, 3,4,5,2,3,3,4,3,1, 3,1,2,0,3,1,0,1,1, 0,2,0,0,1,1,1,2,0,
      2,2,0,1,1,3,3,0,2, 3,1,3,2,4,5,4,1,3, 1,2,1,3,1,1,1,0,1, 4,0,4,0,1,0,3,3,3];
    const fill = (target, dupe) => { const c = []; for (let i = 81; i < 198; i++) { const want = (198 - i) / 117 * 0.75 + 0.1; c.push(rnd() < want ? 1 + (rnd() < dupe ? Math.floor(rnd() * 3) + 1 : 0) : 0); } let have = c.filter(Boolean).length; for (let k = 0; have > target && k < c.length; k++) if (c[k]) { c[k] = 0; have--; } return c; };
    const mainCounts = [...top, ...fill(52, 0.25)];
    const altCounts = Array.from({ length: 198 }, (_, i) => (rnd() < 0.85 - i / 300 ? 1 + (rnd() < 0.4 ? Math.floor(rnd() * 4) : 0) : 0));
    const at = new Date(Date.now() - 50 * 60e3).toISOString();
    this.db.albums = [];
    if (main) { main.player_name = 'Milano'; this.db.albums.push({ profile_id: main.id, album_id: 'PancakesAlbum', counts: mainCounts, player_name: 'Milano', source: 'companion', captured_at: at, updated_at: at }); }
    if (alt) { alt.player_name = 'Milano Alt'; this.db.albums.push({ profile_id: alt.id, album_id: 'PancakesAlbum', counts: altCounts, player_name: 'Milano Alt', source: 'companion', captured_at: at, updated_at: at }); }
    this.db.trades = [];
    const t = Date.now();
    this.db.rewards = [
      main && { profile_id: main.id, player_name: 'Milano', loyalty_points: 70, gift_at: new Date(t + 71 * 60e3).toISOString(), wheel_at: null, free_at: new Date(t + 71 * 60e3).toISOString(), auto_collect: true, last_run_at: at, last_result: 'Collected the free gift and 2 free shop items', updated_at: at },
      alt && { profile_id: alt.id, player_name: 'Milano Alt', loyalty_points: 140, gift_at: new Date(t - 5 * 60e3).toISOString(), wheel_at: new Date(t + 9 * 3600e3).toISOString(), free_at: null, auto_collect: true, last_run_at: null, last_result: null, updated_at: at },
    ].filter(Boolean);
  }
  ensurePlay() { if (!this.db.albums) { this.seedPlay(); this.save(); } }
  async visibleProfileIds() { return new Set((await this.listProfiles()).map(p => p.id)); }
  async listAlbums() { this.ensurePlay(); const ids = await this.visibleProfileIds(); return this.db.albums.filter(a => ids.has(a.profile_id)).map(a => ({ ...a, counts: [...a.counts] })); }
  async saveAlbum(profileId, albumId, counts, extra = {}) {
    this.ensurePlay();
    let row = this.db.albums.find(a => a.profile_id === profileId && a.album_id === albumId);
    if (!row) { row = { profile_id: profileId, album_id: albumId, source: 'manual', captured_at: null }; this.db.albums.push(row); }
    Object.assign(row, extra, { counts: [...counts], updated_at: nowIso() });
    this.emit();
  }
  async deleteAlbum(profileId, albumId) { this.ensurePlay(); this.db.albums = this.db.albums.filter(a => !(a.profile_id === profileId && a.album_id === albumId)); this.emit(); }
  async listTrades() { this.ensurePlay(); const ids = await this.visibleProfileIds(); return this.db.trades.filter(t => ids.has(t.from_profile) && ids.has(t.to_profile) && t.status !== 'canceled').map(t => ({ ...t })); }
  async createTrades(rows) { this.ensurePlay(); const out = rows.map(r => ({ id: uuid(), status: 'planned', note: null, created_at: nowIso(), updated_at: nowIso(), ...r })); this.db.trades.push(...out); this.emit(); return out; }
  async updateTrade(id, patch) { const t = (this.db.trades || []).find(x => x.id === id); if (t) Object.assign(t, patch, { updated_at: nowIso() }); this.emit(); }
  async deleteTrades(ids) { this.db.trades = (this.db.trades || []).filter(t => !ids.includes(t.id)); this.emit(); }
  async listRewards() { this.ensurePlay(); const ids = await this.visibleProfileIds(); return this.db.rewards.filter(r => ids.has(r.profile_id)).map(r => ({ ...r })); }
  async saveRewards(profileId, patch) {
    this.ensurePlay();
    let row = this.db.rewards.find(r => r.profile_id === profileId);
    if (!row) { row = { profile_id: profileId, auto_collect: true }; this.db.rewards.push(row); }
    Object.assign(row, patch, { updated_at: nowIso() });
    this.emit();
  }

  // ── Shared groups (demo: only you, plus a pretend friend when you "join") ──
  async listGroups() { return JSON.parse(JSON.stringify(this.db.groups || [])); }
  inviteCode() { const c = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 8; i++) s += c[Math.floor(Math.random() * c.length)]; return s; }
  async createGroup(name) {
    const g = { id: uuid(), name, invite_code: this.inviteCode(), created_by: 'demo', created_at: nowIso(),
      members: [{ user_id: 'demo', role: 'owner', email: this.db.user?.email, joined_at: nowIso() }] };
    this.db.groups.push(g);
    this.emit();
    return g;
  }
  async joinGroup(code) {
    const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length < 6) throw new Error('That invite code is not valid (it may have been reset)');
    const own = this.db.groups.find(g => g.invite_code === c);
    if (own) return own;
    // pretend someone else's group, with a couple of their apps in it
    const g = { id: uuid(), name: "Friend's group", invite_code: c, created_by: 'friend', created_at: nowIso(),
      members: [{ user_id: 'friend', role: 'owner', email: 'friend@igo.local', joined_at: nowIso() },
        { user_id: 'demo', role: 'member', email: this.db.user?.email, joined_at: nowIso() }] };
    this.db.groups.push(g);
    for (const [n, s] of [['SharedOne', 'sharedone'], ['SharedTwo', 'sharedtwo']]) {
      this.db.apps.push({ id: uuid(), user_id: 'friend', group_id: g.id, folder: null, name: n, bundle_prefix: IGO_CONFIG.bundlePrefix, bundle_suffix: s,
        icon: 'preset:tycoon-scheme', last_installed_at: null, installs: 0, created_at: nowIso() });
    }
    this.emit();
    return g;
  }
  dropGroup(gid) {
    const personal = new Set(this.db.apps.filter(a => !a.group_id).map(a => this.spaceKey(a)));
    this.db.apps = this.db.apps.filter(a => {
      if (a.group_id !== gid) return true;
      if (a.user_id !== 'demo') return false; // the pretend friend's apps go with them
      if (personal.has(this.spaceKey({ ...a, group_id: null }))) return false;
      a.group_id = null;
      return true;
    });
    this.db.groups = this.db.groups.filter(g => g.id !== gid);
  }
  async leaveGroup(gid) {
    const g = this.db.groups.find(x => x.id === gid);
    if (!g) return;
    g.members = g.members.filter(m => m.user_id !== 'demo');
    if (!g.members.length || g.created_by === 'friend') this.dropGroup(gid);
    else if (!g.members.some(m => m.role === 'owner')) g.members[0].role = 'owner';
    this.emit();
  }
  async deleteGroup(gid) { this.dropGroup(gid); this.emit(); }
  async renameGroup(gid, name) { const g = this.db.groups.find(x => x.id === gid); if (g) g.name = name; this.emit(); }
  async resetInvite(gid) { const g = this.db.groups.find(x => x.id === gid); if (g) g.invite_code = this.inviteCode(); this.emit(); return g && g.invite_code; }
  async removeMember(gid, uid) { const g = this.db.groups.find(x => x.id === gid); if (g) g.members = g.members.filter(m => m.user_id !== uid); this.emit(); }
  async deleteApps(ids) {
    const s = new Set(ids);
    this.db.apps = this.db.apps.filter(a => !s.has(a.id));
    this.db.jobs = this.db.jobs.filter(j => !s.has(j.app_id));
    this.db.profiles = (this.db.profiles || []).filter(p => !s.has(p.app_id));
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
  async listBuilds() { return this.db.builds.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)).slice(0, 30); }

  async uploadIcon(file) { return blobToDataUrl(await resizeIcon(file, 160)); }
  async uploadAppIcon(file) { return blobToDataUrl(await squareIcon(file, 256)); }
  async saveAppIcon() {}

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
          const b = this.db.builds.slice().sort((x, y) => y.uploaded_at.localeCompare(x.uploaded_at))[0];
          if (a) Object.assign(a, { last_installed_at: nowIso(), installs: (a.installs || 0) + 1, installed_version: b?.version || null, installed_build_at: b?.uploaded_at || null });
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
  async google() {
    if (!native) { this.ok(await this.sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: this.redirect() } })); return; }
    // inside the iPhone app: sign in on iOS's own sheet, then finish here with the code it returns
    const { url } = this.ok(await this.sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${APP_SCHEME}://auth`, skipBrowserRedirect: true } }));
    const back = await nativeAuth(url);
    if (!back) return; // sheet closed
    const q = new URL(back).searchParams;
    if (!q.get('code')) throw new Error(q.get('error_description') || q.get('error') || 'Google did not finish the sign-in.');
    this.ok(await this.sb.auth.exchangeCodeForSession(q.get('code')));
  }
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
    catch (e) { if (/duplicate key/i.test(e.message)) throw new Error('That bundle ID is already used by another app there'); throw e; }
  }
  async deleteApps(ids) { this.ok(await this.sb.from('apps').delete().in('id', ids)); }

  // ── Game accounts saved on an app ──
  async listProfiles() { return this.ok(await this.sb.from('app_profiles').select('*').order('sort_order', { ascending: true })); }
  async createProfiles(rows) { return this.ok(await this.sb.from('app_profiles').insert(rows).select()); }
  async updateProfile(id, patch) { this.ok(await this.sb.from('app_profiles').update({ ...patch, updated_at: nowIso() }).eq('id', id)); }
  async deleteProfile(id) { this.ok(await this.sb.from('app_profiles').delete().eq('id', id)); }

  // ── Sticker album, trades, rewards (1.7) ──
  async listAlbums() { return this.ok(await this.sb.from('album_counts').select('*')); }
  async saveAlbum(profileId, albumId, counts, extra = {}) {
    this.ok(await this.sb.from('album_counts').upsert({ profile_id: profileId, album_id: albumId, counts, ...extra, updated_at: nowIso() }, { onConflict: 'profile_id,album_id' }));
  }
  async deleteAlbum(profileId, albumId) { this.ok(await this.sb.from('album_counts').delete().eq('profile_id', profileId).eq('album_id', albumId)); }
  async listTrades() { return this.ok(await this.sb.from('sticker_trades').select('*').neq('status', 'canceled').order('created_at', { ascending: true })); }
  async createTrades(rows) { return this.ok(await this.sb.from('sticker_trades').insert(rows).select()); }
  async updateTrade(id, patch) { this.ok(await this.sb.from('sticker_trades').update({ ...patch, updated_at: nowIso() }).eq('id', id)); }
  async deleteTrades(ids) { this.ok(await this.sb.from('sticker_trades').delete().in('id', ids)); }
  async listRewards() { return this.ok(await this.sb.from('profile_rewards').select('*')); }
  async saveRewards(profileId, patch) {
    this.ok(await this.sb.from('profile_rewards').upsert({ profile_id: profileId, ...patch, updated_at: nowIso() }, { onConflict: 'profile_id' }));
  }

  // Has the latest supabase/schema.sql been run (groups + folders 1.4, order + accounts 1.5)?
  async schemaReady() {
    const { error } = await this.sb.from('apps').select('id,folder,group_id,sort_order').limit(1);
    if (error) return false;
    const g = await this.sb.from('groups').select('id').limit(1);
    if (g.error) return false;
    const p = await this.sb.from('app_profiles').select('id').limit(1);
    return !p.error;
  }

  // ── Shared groups ──
  async listGroups() {
    const rows = this.ok(await this.sb.from('groups')
      .select('id,name,invite_code,created_by,created_at,group_members(user_id,role,email,joined_at)')
      .order('created_at', { ascending: true }));
    return rows.map(g => ({ ...g, members: (g.group_members || []).sort((a, b) => a.joined_at.localeCompare(b.joined_at)) }));
  }
  async rpc(fn, args) { return this.ok(await this.sb.rpc(fn, args)); }
  createGroup(name) { return this.rpc('igo_create_group', { group_name: name }); }
  joinGroup(code) { return this.rpc('igo_join_group', { code }); }
  leaveGroup(gid) { return this.rpc('igo_leave_group', { gid }); }
  deleteGroup(gid) { return this.rpc('igo_delete_group', { gid }); }
  renameGroup(gid, name) { return this.rpc('igo_rename_group', { gid, new_name: name }); }
  resetInvite(gid) { return this.rpc('igo_reset_invite', { gid }); }
  removeMember(gid, uid) { return this.rpc('igo_remove_member', { gid, member: uid }); }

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
  async listBuilds() { return this.ok(await this.sb.from('builds').select('*').order('uploaded_at', { ascending: false }).limit(30)); }

  async uploadIcon(file) {
    const user = await this.getUser();
    const blob = await resizeIcon(file, 256);
    const ext = blob.type === 'image/png' ? 'png' : 'webp';
    const path = `${user.id}/${uuid()}.${ext}`;
    this.ok(await this.sb.storage.from('icons').upload(path, blob, { contentType: blob.type, upsert: false }));
    return this.sb.storage.from('icons').getPublicUrl(path).data.publicUrl;
  }
  // iGo's own icon: a full-size square, remembered on the account so your other devices use it too
  async uploadAppIcon(file) {
    const user = await this.getUser();
    const path = `${user.id}/igo-${uuid()}.jpg`;
    this.ok(await this.sb.storage.from('icons').upload(path, await squareIcon(file), { contentType: 'image/jpeg', upsert: false }));
    return this.sb.storage.from('icons').getPublicUrl(path).data.publicUrl;
  }
  async saveAppIcon(url) { this.ok(await this.sb.auth.updateUser({ data: { igo_icon: url } })); }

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
        .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'app_profiles' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'album_counts' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sticker_trades' }, fire)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profile_rewards' }, fire)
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
