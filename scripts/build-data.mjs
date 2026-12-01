// Pull EVERY regular-season shot by a set of NBA players from ESPN's public APIs.
//
// Scope: players with 2+ All-NBA selections between 2019-20 and 2025-26, charted
// for every season from 2019-20 through 2026-27.
//
// Output (small files, loaded lazily in the browser):
//   data/index.js             — who exists and which seasons have games
//   data/<player>-<season>.js — one player-season: aggregates + games + shots
//
// The full scope is ~6,500 games and roughly 5 GB of raw play-by-play, so shots
// are extracted as each game arrives and the payload is then dropped. The
// on-disk cache is a convenience for local re-runs and is bounded
// (CACHE_MAX_BYTES, default 1.6 GB) so it cannot fill the workspace.
//
// Usage:
//   node scripts/build-data.mjs                 # full build
//   node scripts/build-data.mjs --refresh       # ignore the cache
//   node scripts/build-data.mjs --sample 3      # first 3 games per season
//   node scripts/build-data.mjs --players luka,ant
//   node scripts/build-data.mjs --limit-games 40

import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import {
  ZONES, STYLES, playsUrl, gamelogUrl,
  getText, getJson, pairOf, confirmIdentity, gamesOf, makeExtractor, mostCommon, aggregate,
} from "./lib.mjs";

const CACHE = ".cache/plays";
const CACHE_MAX_BYTES = Number(process.env.CACHE_MAX_BYTES || 1_600_000_000);
mkdirSync(CACHE, { recursive: true });

const ARGS = process.argv.slice(2);
const REFRESH = ARGS.includes("--refresh");
const opt = (name, fallback) => {
  const i = ARGS.indexOf(name);
  return i >= 0 ? ARGS[i + 1] : fallback;
};
const SAMPLE = Number(opt("--sample", 0)) || 0;
const LIMIT_GAMES = Number(opt("--limit-games", 0)) || 0;
const ONLY = (opt("--players", "") || "").split(",").filter(Boolean);
const CONCURRENCY = 8;

// key: file/manifest name. allNba counts are 1st+2nd+3rd team selections in
// 2019-20 through 2025-26 (checked against the league's year-by-year list:
// 105 slots, 88 of them belong to these 27 players).
const PLAYERS = [
  { key: "jokic", short: "Jokić", name: "Nikola Jokic", espnId: 3112335, allNba: 7 },
  { key: "giannis", short: "Giannis", name: "Giannis Antetokounmpo", espnId: 3032977, allNba: 6 },
  { key: "lebron", short: "LeBron", name: "LeBron James", espnId: 1966, allNba: 6 },
  { key: "luka", short: "Luka", name: "Luka Doncic", espnId: 3945274, allNba: 6 },
  { key: "tatum", short: "Tatum", name: "Jayson Tatum", espnId: 4065648, allNba: 5 },
  { key: "curry", short: "Curry", name: "Stephen Curry", espnId: 3975, allNba: 5 },
  { key: "kawhi", short: "Kawhi", name: "Kawhi Leonard", espnId: 6450, allNba: 4 },
  { key: "sga", short: "SGA", name: "Shai Gilgeous-Alexander", espnId: 4278073, allNba: 4 },
  { key: "cp3", short: "CP3", name: "Chris Paul", espnId: 2779, allNba: 3 },
  { key: "lillard", short: "Lillard", name: "Damian Lillard", espnId: 6606, allNba: 3 },
  { key: "butler", short: "Butler", name: "Jimmy Butler", espnId: 6430, allNba: 3 },
  { key: "embiid", short: "Embiid", name: "Joel Embiid", espnId: 3059318, allNba: 3 },
  { key: "mitchell", short: "Mitchell", name: "Donovan Mitchell", espnId: 3908809, allNba: 3 },
  { key: "durant", short: "Durant", name: "Kevin Durant", espnId: 3202, allNba: 3 },
  { key: "brunson", short: "Brunson", name: "Jalen Brunson", espnId: 3934672, allNba: 3 },
  { key: "davis", short: "AD", name: "Anthony Davis", espnId: 6583, allNba: 2 },
  { key: "harden", short: "Harden", name: "James Harden", espnId: 3992, allNba: 2 },
  { key: "gobert", short: "Gobert", name: "Rudy Gobert", espnId: 3032976, allNba: 2 },
  { key: "siakam", short: "Siakam", name: "Pascal Siakam", espnId: 3149673, allNba: 2 },
  { key: "booker", short: "Booker", name: "Devin Booker", espnId: 3136193, allNba: 2 },
  { key: "towns", short: "KAT", name: "Karl-Anthony Towns", espnId: 3136195, allNba: 2 },
  { key: "jaylen", short: "J. Brown", name: "Jaylen Brown", espnId: 3917376, allNba: 2 },
  { key: "ant", short: "Ant", name: "Anthony Edwards", espnId: 4594268, allNba: 2 },
  { key: "haliburton", short: "Haliburton", name: "Tyrese Haliburton", espnId: 4396993, allNba: 2 },
  { key: "sabonis", short: "Sabonis", name: "Domantas Sabonis", espnId: 3155942, allNba: 2 },
  { key: "randle", short: "Randle", name: "Julius Randle", espnId: 3064514, allNba: 2 },
  { key: "cade", short: "Cade", name: "Cade Cunningham", espnId: 4432166, allNba: 2 },
];

const SEASONS = [
  { label: "2019-20", season: 2020 },
  { label: "2020-21", season: 2021 },
  { label: "2021-22", season: 2022 },
  { label: "2022-23", season: 2023 },
  { label: "2023-24", season: 2024 },
  { label: "2024-25", season: 2025 },
  { label: "2025-26", season: 2026 },
  { label: "2026-27", season: 2027 },
];

let cacheBytesWritten = 0;
let cacheHits = 0;

async function playsFor(eventId) {
  const file = `${CACHE}/${eventId}.json`;
  if (!REFRESH && existsSync(file)) {
    cacheHits++;
    return JSON.parse(readFileSync(file, "utf8"));
  }
  const text = await getText(playsUrl(eventId));
  // Bounded cache: a full build is ~5 GB of JSON and the workspace is not that big.
  if (text.length + cacheBytesWritten < CACHE_MAX_BYTES) {
    writeFileSync(file, text);
    cacheBytesWritten += text.length;
  }
  return JSON.parse(text);
}

/* ---------- main ---------- */

const t0 = Date.now();
const step = (msg) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);

const roster = PLAYERS.filter((p) => !ONLY.length || ONLY.includes(p.key));
step(`checking ${roster.length} ESPN ids`);
for (const p of roster) await confirmIdentity(p);

step(`fetching ${roster.length} players x ${SEASONS.length} season gamelogs`);
const cells = [];
for (const player of roster) {
  for (const season of SEASONS) {
    try {
      const log = await getJson(gamelogUrl(player.espnId, season.season));
      const r = gamesOf(log, SAMPLE);
      cells.push({ player, season, ...r });
      if (r.games.length) {
        step(`  ${player.short} ${season.label}: ${r.games.length} games${SAMPLE ? ` (sampling ${r.chosen.length})` : ""}`);
      }
    } catch (e) {
      console.warn(`  ! ${player.short} ${season.label}: gamelog failed (${e.message})`);
      cells.push({ player, season, games: [], chosen: [], error: e.message });
    }
  }
}

// One play-by-play download per unique game, shared across players who played in it.
const watchers = new Map();
for (const cell of cells) {
  for (const g of cell.chosen) {
    if (!watchers.has(g.eventId)) watchers.set(g.eventId, []);
    watchers.get(g.eventId).push(cell);
  }
}
let queue = [...watchers.keys()];
if (LIMIT_GAMES) queue = queue.slice(0, LIMIT_GAMES);
step(`${queue.length} unique games to chart`);

const cellKey = (p, s) => `${p.key}|${s.label}`;
const shots = new Map();
for (const cell of cells) {
  shots.set(cellKey(cell.player, cell.season), new Map());
  cell.extract = makeExtractor(cell.player);
}

let done = 0;
const failures = [];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const items = (await playsFor(id)).items ?? [];
        for (const cell of watchers.get(id) ?? []) {
          const { shots: list, skipped } = cell.extract(items);
          shots.get(cellKey(cell.player, cell.season)).set(id, list);
          cell.skipped = (cell.skipped ?? 0) + skipped;
        }
      } catch (e) {
        failures.push({ id, error: e.message });
      }
      done++;
      if (done % 500 === 0) step(`  ${done}/${watchers.size} games charted (${failures.length} failed, cache ${cacheHits} hits)`);
    }
  })
);
step(`play-by-play done: ${done - failures.length}/${watchers.size} games (${failures.length} failed)`);

/* ---------- build files ---------- */

mkdirSync("data", { recursive: true });
const index = {
  generated: new Date().toISOString(),
  source:
    "ESPN public play-by-play + athlete gamelog (sports.core.api.espn.com, site.web.api.espn.com). Shot coordinates as published by ESPN; free throws excluded from shot charts.",
  allNbaWindow: "2019-20 to 2025-26",
  seasons: SEASONS.map((s) => s.label),
  zones: ZONES,
  styles: STYLES,
  players: [],
};

const report = [];

for (const player of roster) {
  const entry = {
    key: player.key,
    short: player.short,
    name: player.displayName ?? player.name,
    espnId: player.espnId,
    allNba: player.allNba,
    seasons: [],
  };

  for (const season of SEASONS) {
    const cell = cells.find((c) => c.player.key === player.key && c.season.label === season.label);
    if (!cell || !cell.games.length) continue;

    const shotsByGame = shots.get(cellKey(player, season)) ?? new Map();
    const agg = aggregate(cell.games, shotsByGame);
    agg.skipped = cell.skipped ?? 0;

    const payload = {
      season: season.label,
      team: mostCommon(cell.games.map((g) => g.team)),
      agg,
      // Game tuple order is documented in index.html.
      games: cell.games.map((g) => {
        const [fm, fa] = pairOf(g.fg);
        const [tm, ta] = pairOf(g.three);
        const [ftm, fta] = pairOf(g.ft);
        return [
          g.date, g.opponent, g.home ? 1 : 0, g.result, g.scoreLine,
          Number(g.min) || 0, Number(g.pts) || 0,
          fm ?? 0, fa ?? 0, tm ?? 0, ta ?? 0, ftm ?? 0, fta ?? 0,
          shotsByGame.get(g.eventId) ?? [],
        ];
      }),
    };

    writeFileSync(
      `data/${player.key}-${season.label}.js`,
      `window.SHOTS=window.SHOTS||{};window.SHOTS["${player.key}|${season.label}"]=${JSON.stringify(payload)};\n`
    );

    entry.seasons.push({
      season: season.label,
      team: payload.team,
      gp: agg.gp,
      chartedFga: agg.chartedFga,
      fga: agg.fga,
    });

    report.push({
      player: player.short, season: season.label,
      games: agg.gp, charted: agg.chartedGames,
      chartedFga: agg.chartedFga, boxFga: agg.fga,
      diff: agg.chartedFga - agg.fga, skipped: agg.skipped,
      unreadable: cell.games.length - agg.chartedGames,
    });
  }

  index.players.push(entry);
}

index.players.sort((a, b) => b.allNba - a.allNba || a.name.localeCompare(b.name));
writeFileSync("data/index.js", `window.SHOT_INDEX=${JSON.stringify(index)};\n`);

// Drop files for players who are no longer in scope, so shrinking or editing the
// roster cannot leave orphan player-seasons in the repo. A season that merely
// failed to download keeps its file: its player key is still in PLAYERS.
const known = new Set(PLAYERS.map((p) => p.key));
const stale = readdirSync("data").filter(
  (f) => f.endsWith(".js") && f !== "index.js" && !known.has(f.split("-")[0])
);
for (const f of stale) unlinkSync(`data/${f}`);
if (stale.length) console.log(`removed ${stale.length} stale file(s): ${stale.join(", ")}`);

/* ---------- console report ---------- */

console.log("\nplayer | season   | games | charted | chartedFGA vs official | diff | no-coord | uncharted");
for (const r of report) {
  console.log(
    [
      r.player.padEnd(11), r.season.padEnd(8),
      String(r.games).padStart(5), String(r.charted).padStart(7),
      `${r.chartedFga} vs ${r.boxFga}`.padStart(22),
      String(r.diff).padStart(4), String(r.skipped).padStart(8), String(r.unreadable).padStart(9),
    ].join(" | ")
  );
}

const totals = report.reduce(
  (t, r) => ({ games: t.games + r.games, shots: t.shots + r.chartedFga, box: t.box + r.boxFga }),
  { games: 0, shots: 0, box: 0 }
);
console.log(
  `\n${index.players.length} players · ${report.length} player-seasons · ${totals.games} player-games · ${totals.shots} charted attempts (official ${totals.box}, ${(100 * (totals.shots / totals.box)).toFixed(1)}%)`
);
if (failures.length) console.log(`failed games (${failures.length}):`, failures.slice(0, 5));
console.log(`wrote data/index.js + ${report.length} player-season files (cache hits: ${cacheHits})`);
