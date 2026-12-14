// Doomsday Go! (Monopoly GO x Marvel) sticker album: 22 sets x 9 stickers.
// Each set: [id, name, ribbon colour, [[sticker name, stars, gold?], ...]]
// Sticker index i = (set - 1) * 9 + (position - 1), the same order the official site uses (PancakesAlbum.<set>.<position>).
const RAW = [
  [1, "MGO! Marvel Con", '#F3A037', [["Go! Con",1],["Sofia Storms In",1],["Goblin Encounter",1],["Pup of Thunder",1],["Costume Hunt",1],["Panther Snack",1],["Big Booth",1],["Super Shopper",1],["Mr. Doom\u0027s Win",1]]],
  [2, "Doom\u0027s Throne", '#8F5815', [["First Hex",1],["Doom Dark Arts",1],["Hands of Havoc",1],["Enforcer",1],["Dominance of Doom",1],["Defender",1],["Target Locked",1],["Hold the Line",1],["Bring the Thunder",1]]],
  [3, "Marvel Armory", '#EC704E', [["Ten Rings",1],["Mjolnir",1],["Cyclops\u0027 Visor",1],["Red Guardian\u0027s Shield",1],["Gambit\u0027s Bo Staff",1],["Yelena\u0027s Batons",1],["M\u0027Baku\u0027s Knobkerrie",2],["Ant-Man\u0027s Helmet",2],["Cap\u0027s Shield",2]]],
  [4, "Spidey Showdown", '#D66F74', [["Lizard",1],["Hobgoblin",1],["Sandman",1],["Otto Octavius",2],["Spidey",2],["J. Jonah Jameson",2],["Mary Jane",2],["Electro",2],["Kraven",2]]],
  [5, "Wheels \u0026 Wings", '#686DBE', [["Spider-Mobile",2],["Steve\u0027s Motorcycle",2],["Thunderbird Jet",2],["Thanos Copter",2],["Quinjet",2],["Fantasticar",2],["Goblin Glider",2],["Mobile Bunker",2],["Robbie\u0027s Ride",2]]],
  [6, "H.E.R.B.I.E. Helps", '#46AABA', [["Morning Brief",2],["Cooking Crew",2],["Break Buddies",2],["Gambit\u0027s Trick",2],["Card Chaos",2],["Clean Sweep",2],["Lab Mischief",2],["Bot Blunder",2],["Quick Fix",2]]],
  [7, "Marvel Landmarks", '#8062A9', [["Asgard",2],["Sanctum Sanctorum",2],["K\u0027un-Lun",2],["Knowhere",2],["Klyntar",2],["Negative Zone",2],["Daily Bugle",2],["Stark Mansion",3],["Baxter Building",3]]],
  [8, "Guardians", '#90A734', [["Rocket Raccoon",2],["Groot",2],["Star-Lord",2],["Gamora",2],["Drax",3],["Mantis",3],["Nebula",3],["Adam Warlock",3],["Kraglin",3]]],
  [9, "Hero for Hire", '#737FA7', [["Morning Patrol",2],["Hero Partners",2],["Moving Muscle",2],["Luke Lifts",3],["Harlem Hoops",3],["Big Flex",3],["Wrong Block",3],["Subway Assist",3],["Rooftop Watch",3]]],
  [10, "Squirrel Girl\u0027s Day", '#B35D22', [["Off Duty",2],["Snack Snatch",2],["Squirrel Shuttle",3],["Book Club",3],["Secret Council",3],["Kite Quest",3],["Unwelcome Guest",3],["Tiny Rescue",3],["Nutty Naptime",3]]],
  [11, "Big Guys Road-Trip", '#FF8B17', [["Packed Up",2],["Shotgun!",3],["Navigator",3],["Tiny Tint",3],["Tree Pose",3],["Souvenir Stop",3],["Map Mishap",3],["Beast\u0027s Birdwatch",4],["Colossus\u0027 Solo",4]]],
  [12, "Young Avengers", '#9F70C6', [["Hulkling",3],["America Chavez",3],["Wiccan",3],["Prodigy",3],["Speed",3],["Kate Bishop",3],["Patriot",4],["Stature",4],["Kid Loki",5]]],
  [13, "Big Bads", '#CE5522', [["Emma Frost",3],["Ultron",3],["Green Goblin",3],["Apocalypse",3],["Doc Ock",3],["Dark Phoenix",4],["Thanos",4],["Red Skull",4,1],["Hela",5]]],
  [14, "90s X-Men", '#3F9DC3', [["Jubilee",3],["Psylocke",3],["Colossus",3],["Bishop",3],["Rogue",4],["Wolverine",4],["Storm",4],["Iceman",4,1],["Jean Grey",5]]],
  [15, "Wakanda FOUR-Ever", '#466CC1', [["Namor",3],["Thing",3],["H.E.R.B.I.E.",4],["Invisible Woman",4],["Human Torch",4],["Shuri",4],["M\u0027Baku",4,1],["Mr. Fantastic",5],["Team Up!",5]]],
  [16, "The Avengers", '#BD2F46', [["Ant-Man",3],["Falcon",4],["Shang-Chi",4],["Thor",4],["Captain America",4],["Worthy Warriors",4,1],["Steve Rogers",4,1],["Wings \u0026 Rings",5],["Meeting Room",5,1]]],
  [17, "Heroes Unleashed", '#D9513A', [["X-23",4],["Iron Man",4],["Spider-Man (Miles)",4],["Daredevil",4,1],["Iron Fist",4,1],["Misty Knight",5],["Ghost-Spider",5],["Blade",5,1],["Gwenpool",6]]],
  [18, "X-Men Doomsday", '#EEA025', [["Cyclops",4],["Gambit",4],["Cerebro",4,1],["Beast",4,1],["X-Mansion",5],["Nightcrawler",5],["Prof Xavier",5,1],["Mystique",5,1],["Magneto",6]]],
  [19, "Power Moves", '#5F9E62', [["Classic Cap",4],["Dr. Strange",4],["Silver Streak",4,1],["War Machine Blast",4,1],["Rambeau Rises",5],["Tiny, but Mighty",5],["Vision-ary",5,1],["Stretch Goals",5,1],["Web Slinging",6]]],
  [20, "Heavy Hitters", '#4EB54F', [["Hulk",4],["Luke Cage",4,1],["Valkyrie",4,1],["Juggernaut",5],["Titania",5],["Brawn",5,1],["Hercules",5,1],["Wonder Man",5,1],["She-Hulk",6]]],
  [21, "New Avengers", '#775B7A', [["Sentry",4],["Avengers in Town",4,1],["Ghost",4,1],["John Walker",5],["United Front",5],["Red Guardian",5,1],["Yelena",5,1],["New Avengers Tower",5,1],["Bucky",6]]],
  [22, "Beyond the Stars", '#DD5880', [["Captain Marvel",4],["Nova",4,1],["Phyla-Vell",5],["Silver Surfer",5],["Ronan the Accuser",5,1],["Beta Ray Bill",5,1],["Blue Marvel",5,1],["Galactus",5,1],["Proxima Midnight",6]]],
];

export const ALBUM = {
  id: 'PancakesAlbum',
  name: 'Doomsday Go!',
  ends: '2027-01-28T03:40:00',
  prize: { dice: '15K', cash: '6.68T' },
  logo: 'assets/album/doomsday-go-logo.webp',
  icon: 'assets/album/album-icon.webp',
  back: 'assets/album/cardback-question.webp',
};

const pad = n => String(n).padStart(2, '0');
// cash part of the set prizes as seen in the game (it grows with net worth, so it's only a guide)
const CASH = { 4: '78.4B', 5: '86.7B', 6: '105B', 8: '122B', 9: '140B' };
export const SETS = RAW.map(([id, name, color, list]) => ({
  id, name, color,
  dice: 500 + 25 * id, // matches every set prize seen in the game (set 4 = 600 … set 9 = 725)
  cash: CASH[id] || null,
  badge: `assets/album/sets/set-${pad(id)}.webp`,
  header: `assets/album/sets/header-${pad(id)}.webp`,
  stickers: list.map(([n, stars, gold], k) => ({
    i: (id - 1) * 9 + k, set: id, pos: k + 1, name: n, stars, gold: !!gold, super: stars === 6,
    art: `assets/album/stickers/s${pad(id)}-${pad(k + 1)}.webp`,
  })),
}));
export const STICKERS = SETS.flatMap(s => s.stickers);
export const TOTAL = STICKERS.length; // 198
export const emptyCounts = () => new Array(TOTAL).fill(0);
export const fixCounts = c => STICKERS.map((_, i) => { const v = Math.floor(Number(c && c[i])); return Number.isFinite(v) && v > 0 ? Math.min(v, 9999) : 0; });

// totals for one account's counts
export function albumStats(counts) {
  const c = fixCounts(counts);
  const have = c.filter(n => n > 0).length;
  const dupes = c.reduce((a, n) => a + Math.max(0, n - 1), 0);
  const stars = STICKERS.reduce((a, s) => a + (c[s.i] > 0 ? s.stars : 0), 0);
  const dupeStars = STICKERS.reduce((a, s) => a + Math.max(0, c[s.i] - 1) * s.stars, 0);
  const sets = SETS.filter(s => s.stickers.every(x => c[x.i] > 0)).length;
  return { have, missing: TOTAL - have, dupes, stars, dupeStars, sets };
}
export const setHave = (counts, set) => set.stickers.filter(x => (counts[x.i] || 0) > 0).length;