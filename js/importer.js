// Turn dropped / picked files into app rows { name, bundle_prefix, bundle_suffix, ... }.
// Understands:
//   • iGo exports and old saved-apps backups (.json)
//   • app data backups (.zip) – reads manifest.json { name, bundle }, or the Preferences/<bundle>.plist file name
//   • plain lists (.csv / .txt): "Name, com.x.bundle" or "Name, bundle" or just a name / bundle per line
//   • a single <bundle>.plist file

const NAME_BAD = /[<>&"'\r\n\t]/g;
const cleanName = n => String(n || '').replace(NAME_BAD, '').trim().slice(0, 40);

// "com.scopely.goharda1" → { prefix: "com.scopely.", suffix: "goharda1" }; "goharda1" → default prefix
export function splitBundle(b, defaultPrefix) {
  b = String(b || '').trim().replace(/\s+/g, '');
  if (!b) return null;
  const i = b.lastIndexOf('.');
  if (i <= 0) return { prefix: defaultPrefix, suffix: b };
  return { prefix: b.slice(0, i + 1), suffix: b.slice(i + 1) };
}

// ── tiny zip reader (stored + deflate), enough to pull out one small file ──
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open zip files');
  const ds = new DecompressionStream('deflate-raw');
  const out = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export async function zipEntries(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`${file.name} is not a zip file`);
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = [];
  for (let i = 0; i < count && dv.getUint32(p, true) === 0x02014b50; i++) {
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/'); // some Windows zippers write "\"
    entries.push({
      name, size: dv.getUint32(p + 24, true),
      read: async () => {
        const ln = dv.getUint16(local + 26, true), le = dv.getUint16(local + 28, true);
        const data = buf.subarray(local + 30 + ln + le, local + 30 + ln + le + csize);
        if (method === 0) return data;
        if (method === 8) return inflateRaw(data);
        throw new Error('Unsupported zip compression');
      },
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function fromZip(file, defaultPrefix) {
  const entries = await zipEntries(file);
  const fallbackName = file.name.replace(/\.zip$/i, '');
  const manifest = entries.filter(e => /(^|\/)manifest\.json$/i.test(e.name) && e.size < 65536)
    .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  if (manifest) {
    try {
      const m = JSON.parse(new TextDecoder().decode(await manifest.read()));
      const b = splitBundle(m.bundle || m.bundleId || m.bundle_id || m.CFBundleIdentifier, defaultPrefix);
      if (b) return [{ name: cleanName(m.name || m.appName || fallbackName), bundle_prefix: b.prefix, bundle_suffix: b.suffix, source: file.name }];
    } catch { /* fall through to the plist name */ }
  }
  const plist = entries.map(e => /(?:^|\/)Preferences\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\.plist$/.exec(e.name)).find(Boolean);
  if (plist) {
    const b = splitBundle(plist[1], defaultPrefix);
    return [{ name: cleanName(fallbackName), bundle_prefix: b.prefix, bundle_suffix: b.suffix, source: file.name }];
  }
  throw new Error(`${file.name}: no manifest.json or Preferences/<bundle>.plist inside`);
}

function fromJson(text, file, defaultPrefix) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : Array.isArray(data.apps) ? data.apps : (data.bundle || data.name) ? [data] : null;
  if (!list) throw new Error(`${file.name}: no "apps" list found`);
  const rows = [];
  for (const x of list) {
    if (!x) continue;
    let prefix = x.bundle_prefix || x.prefix, suffix = x.bundle_suffix || x.suffix;
    if (!suffix && (x.bundle || x.bundle_id)) { const b = splitBundle(x.bundle || x.bundle_id, defaultPrefix); prefix = b.prefix; suffix = b.suffix; }
    if (!suffix) continue;
    rows.push({
      name: cleanName(x.name || suffix), bundle_prefix: prefix || defaultPrefix, bundle_suffix: String(suffix).trim(),
      icon: typeof x.icon === 'string' ? x.icon : undefined,
      folder: typeof x.folder === 'string' && x.folder.trim() ? x.folder.trim().slice(0, 30) : undefined,
      last_installed_at: x.last_installed_at || (x.lastInstalled ? new Date(x.lastInstalled).toISOString() : null),
      installs: Number(x.installs) || 0,
      created_at: x.created_at || (x.created ? new Date(x.created).toISOString() : undefined),
      // saved game accounts (iGo 1.5 exports)
      profiles: Array.isArray(x.profiles) ? x.profiles.filter(p => p && typeof p === 'object').slice(0, 50).map(p => ({
        name: String(p.name || '').slice(0, 60),
        mgo_code: p.mgo_code ? String(p.mgo_code).slice(0, 60) : null,
        // keep just the link if invite text came along with it
        links: Array.isArray(p.links) ? p.links.map(l => { const s = String(l || ''); const m = s.match(/https?:\/\/[^\s<>"'`]+/i); return (m ? m[0].replace(/[)\].,;:!?'"]+$/, '') : s.trim()).slice(0, 500); }).filter(Boolean).slice(0, 10) : [],
        avatar: typeof p.avatar === 'string' && /^(https:|data:image\/)/.test(p.avatar) ? p.avatar.slice(0, 600) : null,
        notes: p.notes ? String(p.notes).slice(0, 1000) : null,
      })) : [],
      source: file.name,
    });
  }
  return rows;
}

function fromList(text, file, defaultPrefix, bundleFromName) {
  const rows = [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  lines.forEach((line, i) => {
    const parts = line.split(/\s*[,;\t|]\s*/).map(s => s.replace(/^"|"$/g, '').trim()).filter(Boolean);
    if (!parts.length) return;
    if (i === 0 && /^(app\s*)?name$/i.test(parts[0])) return; // header row
    let name, b;
    if (parts.length >= 2) { name = parts[0]; b = splitBundle(parts[1], defaultPrefix); }
    else if (/\./.test(parts[0])) { b = splitBundle(parts[0], defaultPrefix); name = b.suffix; }
    else { name = parts[0]; b = { prefix: defaultPrefix, suffix: bundleFromName(parts[0]) }; }
    rows.push({ name: cleanName(name), bundle_prefix: b.prefix, bundle_suffix: b.suffix, folder: parts[2] ? parts[2].slice(0, 30) : undefined, source: file.name });
  });
  return rows;
}

// Read every file; returns { rows, errors }
export async function readImportFiles(files, { defaultPrefix, bundleFromName }) {
  const rows = [], errors = [];
  for (const file of files) {
    try {
      const n = file.name.toLowerCase();
      if (n.endsWith('.zip')) rows.push(...await fromZip(file, defaultPrefix));
      else if (n.endsWith('.json')) rows.push(...fromJson(await file.text(), file, defaultPrefix));
      else if (n.endsWith('.plist')) {
        const b = splitBundle(file.name.replace(/\.plist$/i, ''), defaultPrefix);
        rows.push({ name: cleanName(b.suffix), bundle_prefix: b.prefix, bundle_suffix: b.suffix, source: file.name });
      } else if (n.endsWith('.csv') || n.endsWith('.txt') || file.type.startsWith('text/')) rows.push(...fromList(await file.text(), file, defaultPrefix, bundleFromName));
      else errors.push(`${file.name}: use .json, .zip, .csv, .txt or .plist`);
    } catch (e) {
      errors.push(e.message.startsWith(file.name) ? e.message : `${file.name}: ${e.message}`);
    }
  }
  return { rows, errors };
}
