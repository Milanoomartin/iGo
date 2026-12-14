// Name + bundle ID generators (shared rules with the install page: name ≤ 40 chars, no < > & " ' ; suffix letters/digits/hyphen)

export const NAME_BAD = /[<>&"'\r\n\t]/;
export const SUFFIX_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
export const validName = n => !!n && n.length <= 40 && !NAME_BAD.test(n);
export const validSuffix = s => SUFFIX_RE.test(s || '');

// Guest-style names: Adjective + Animal, sometimes with a number (WittyOtter, ThoughtfulGoat723 …)
export const ADJ = ['Witty', 'Magical', 'Thoughtful', 'Brave', 'Clever', 'Cheerful', 'Mighty', 'Gentle', 'Lucky', 'Jolly',
  'Swift', 'Sunny', 'Bold', 'Daring', 'Fancy', 'Happy', 'Curious', 'Fearless', 'Friendly', 'Glorious', 'Graceful',
  'Humble', 'Kind', 'Lively', 'Loyal', 'Merry', 'Noble', 'Playful', 'Proud', 'Quick', 'Radiant', 'Sassy', 'Shiny',
  'Silly', 'Sneaky', 'Spunky', 'Sparkly', 'Wise', 'Zesty', 'Cosmic', 'Dapper', 'Fuzzy', 'Golden', 'Rapid'];
export const ANIMALS = ['Otter', 'Dolphin', 'Goat', 'Panda', 'Fox', 'Tiger', 'Koala', 'Penguin', 'Falcon', 'Badger', 'Beaver',
  'Bunny', 'Camel', 'Cheetah', 'Eagle', 'Ferret', 'Gecko', 'Giraffe', 'Hedgehog', 'Hippo', 'Jaguar', 'Kitten',
  'Lemur', 'Lion', 'Llama', 'Lynx', 'Moose', 'Narwhal', 'Owl', 'Parrot', 'Puffin', 'Puppy', 'Raccoon', 'Rhino',
  'Seal', 'Sloth', 'Squirrel', 'Turtle', 'Walrus', 'Wolf', 'Yak', 'Zebra', 'Alpaca', 'Octopus'];

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];

export function randAlnum(len) {
  const c = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < len; i++) s += c[rnd(c.length)];
  return s;
}

export function guestName() {
  let n = pick(ADJ) + pick(ANIMALS);
  if (Math.random() < 0.55) n += String(rnd(1000));
  return n.slice(0, 40);
}

// base + 3–5 random letters/digits, always containing a letter (so it never looks like a sequence number)
export function randomSuffix(base, taken = new Set()) {
  for (let i = 0; i < 300; i++) {
    const v = randAlnum(3 + rnd(3));
    if (!/[a-z]/.test(v)) continue;
    const s = base + v;
    if (validSuffix(s) && !taken.has(s.toLowerCase())) return s;
  }
  return base + 'x' + randAlnum(10);
}

// Highest trailing number already used with this base (monopolygo7 → 7). 0 if none.
export function maxNumber(base, values) {
  let max = 0;
  const b = (base || '').toLowerCase();
  for (const v of values) {
    const m = /^(.*?)(\d+)$/.exec(v || '');
    if (m && m[1].toLowerCase() === b) max = Math.max(max, parseInt(m[2], 10));
  }
  return max;
}

/**
 * Numbered runs among saved apps, to "continue a series":
 * bundles milanoab1…9 named MilanoB1…9 → { nameBase: 'MilanoB', bundleBase: 'milanoab', next: 10 }.
 * nameBase is null when the names don't follow the numbers (e.g. monopolygo10…14 with mixed names).
 * Newest series first.
 */
export function findSeries(apps) {
  const map = new Map();
  for (const a of apps) {
    const m = /^(.*?[A-Za-z-])(\d+)$/.exec(a.bundle_suffix || '');
    if (!m) continue;
    const key = (a.bundle_prefix + m[1]).toLowerCase();
    let s = map.get(key);
    if (!s) map.set(key, s = { bundlePrefix: a.bundle_prefix, bundleBase: m[1], count: 0, max: 0, names: new Map(), last: '' });
    const n = parseInt(m[2], 10);
    s.count++;
    s.max = Math.max(s.max, n);
    if ((a.created_at || '') > s.last) s.last = a.created_at || '';
    const nm = /^(.*?)(\d+)$/.exec(a.name || '');
    if (nm && nm[1] && parseInt(nm[2], 10) === n) s.names.set(nm[1], (s.names.get(nm[1]) || 0) + 1);
  }
  const out = [];
  for (const s of map.values()) {
    let best = null, bestN = 0;
    for (const [k, v] of s.names) if (v > bestN) { best = k; bestN = v; }
    const nameBase = best && bestN * 2 >= s.count ? best : null;
    if (s.count < 2 && !nameBase) continue; // a lone "…k3x9" random bundle isn't a series
    out.push({ nameBase, bundleBase: s.bundleBase, bundlePrefix: s.bundlePrefix, count: s.count, max: s.max, next: s.max + 1, last: s.last });
  }
  return out.sort((a, b) => b.last.localeCompare(a.last));
}

// The bundle ID that "matches" a name: MonopolyGo1 → monopolygo1 (lowercase, letters/digits/hyphens only)
export function bundleFromName(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+/, '').slice(0, 64);
}

/**
 * Plan a batch of new apps.
 * nameMode: 'guest' | 'seq'   bundleMode: 'seq' | 'random' | 'match'
 * Numbered names and numbered bundles share the same number (MonopolyGo5 / monopolygo5).
 * 'match' makes each bundle ID the lowercase version of its name.
 */
export function planBatch({ count, nameMode, nameBase, bundleMode, bundleBase, start, existing }) {
  const takenS = new Set(existing.map(a => a.bundle_suffix.toLowerCase()));
  const takenN = new Set(existing.map(a => a.name.toLowerCase()));
  const nameTaken = n => nameMode === 'seq' && takenN.has(`${nameBase}${n}`.toLowerCase());
  const rows = [];
  let n = start;
  for (let i = 0; i < count; i++) {
    let name, suffix;
    if (bundleMode === 'seq' || (bundleMode === 'match' && nameMode === 'seq')) {
      const base = bundleMode === 'seq' ? bundleBase : bundleFromName(nameBase);
      while (takenS.has((base + n).toLowerCase()) || nameTaken(n)) n++;
      suffix = base + n;
      name = nameMode === 'seq' ? `${nameBase}${n}`.slice(0, 40) : guestName();
    } else if (bundleMode === 'match') {
      for (let tries = 0; tries < 50; tries++) {
        name = guestName();
        suffix = bundleFromName(name);
        if (validSuffix(suffix) && !takenS.has(suffix.toLowerCase())) break;
      }
    } else {
      suffix = randomSuffix(bundleBase, takenS);
      name = nameMode === 'seq' ? `${nameBase}${n}`.slice(0, 40) : guestName();
    }
    takenS.add(suffix.toLowerCase());
    rows.push({ name, bundle_suffix: suffix });
    n++;
  }
  return rows;
}

// Suggested first number for a sequence: one past the highest used by either the name or bundle base (min 2).
export function suggestStart(existing, nameBase, bundleBase) {
  return Math.max(1, // start at 1; if that name/bundle already exists, continue after the highest number
    maxNumber(bundleBase, existing.map(a => a.bundle_suffix)) + 1,
    maxNumber(nameBase, existing.map(a => a.name)) + 1);
}
