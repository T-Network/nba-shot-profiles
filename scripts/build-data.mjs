// Chart every regular-season shot by the All-NBA roster in `meta/players.json`.
//
// Scope comes from data, not from this file: `meta/selections.json` sets the
// season window (2002-03 onward), `meta/players.json` sets who is charted and
// their ESPN ids. A run picks a slice of that scope so the 24-season backfill
// can be split across jobs (one decade per job, all writing to the same repo).
//
// Output (small files, loaded lazily in the browser):
//   data/index.js                — who exists, which seasons, per-season totals
//   data/<player>-<season>.js    — one player-season: aggregates + games + shots
//   data/seasons.js              — per-season league rows for year/decade search
//
// The full scope is ~29,500 games and ~22 GB of raw play-by-play, so play-by-play
// is never kept: each game is reduced to its shots as it arrives, and only that
// compact form is cached. Cache is keyed by game, not by player, so a game one
// player already paid for is free for everyone else in it.
//
// Usage:
//   node scripts/build-data.mjs                        # whole window (long)
//   node scripts/build-data.mjs --decade 2000          # 2002-03 .. 2009-10
//   node scripts/build-data.mjs --seasons 2002-03,2003-04
//   node scripts/build-data.mjs --players tim-duncan,dirk-nowitzki
//   node scripts/build-data.mjs --out /tmp/preview-data
//   node scripts/build-data.mjs --sample 3             # first 3 games per season
//   node scripts/build-data.mjs --limit-games 60 --refresh
//   node scripts/build-data.mjs --verify-ids           # re-check every ESPN id

import { writeFileSync, mkdirSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { buildIndex } from "./build-index.mjs";
import {
  ZONES, STYLES, HOOP_X, playsUrl, gamelogUrl,
  getJson, pairOf, confirmIdentity, gamesOf, mostCommon, aggregate, athleteIdOf, zoneOf, styleOf, textDistance,
} from "./lib.mjs";

const ARGS = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = ARGS.indexOf(name);
  return i >= 0 ? ARGS[i + 1] : fallback;
};
const has = (name) => ARGS.includes(name);

const ROSTER_PATH = opt("--roster", "meta/players.json");
const SELECTIONS_PATH = opt("--selections", "meta/selections.json");
const OUT = opt("--out", "data");
const CACHE = opt("--cache", ".cache/shots");
const REFRESH = has("--refresh");
const VERIFY_IDS = has("--verify-ids");
const SAMPLE = Number(opt("--sample", 0)) || 0;
const LIMIT_GAMES = Number(opt("--limit-games", 0)) || 0;
const DECADE = opt("--decade", "");
const ONLY_SEASONS = (opt("--seasons", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const ONLY = (opt("--players", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const CONCURRENCY = Number(opt("--concurrency", 8)) || 8;

/* ---------- scope ---------- */

const rosterFile = JSON.parse(readFileSync(ROSTER_PATH, "utf8"));
const selections = JSON.parse(readFileSync(SELECTIONS_PATH, "utf8"));

// ESPN's season param is the year the season ends: 2002-03 is season=2003.
const endYear = (label) => 2000 + Number(label.slice(5));

const allSeasons = selections.seasons.map((s) => ({
  label: s.season,
  season: endYear(s.season),
  teams: s,
}));

let seasons = allSeasons;
if (DECADE) {
  const start = Number(DECADE);
  // 2000-01 belongs to the 2000s decade, so match on the starting year.
  seasons = seasons.filter((s) => Number(s.label.slice(0, 4)) >= start && Number(s.label.slice(0, 4)) < start + 10);
}
if (ONLY_SEASONS.length) {
  const known = new Map(allSeasons.map((s) => [s.label, s]));
  const malformed = ONLY_SEASONS.filter((s) => !/^\d{4}-\d{2}$/.test(s));
  if (malformed.length) {
    console.error(`not a season label: ${malformed.join(", ")} (expected e.g. 2002-03)`);
    process.exit(1);
  }
  // A season still in progress has no All-NBA team yet, so it is not in
  // selections.json — but its games exist and should be chartable.
  seasons = ONLY_SEASONS
    .map((label) => known.get(label) ?? { label, season: endYear(label), teams: null })
    .filter((s) => s.season >= allSeasons[0].season);
  if (!seasons.length) {
    console.error(`no chartable season in ${ONLY_SEASONS.join(", ")}`);
    process.exit(1);
  }
}
if (!seasons.length) {
  console.error("no seasons selected");
  process.exit(1);
}

const shortName = (name) => {
  const parts = name.split(" ");
  const last = parts.at(-1);
  return last.length <= 2 ? parts.slice(-2).join(" ") : last;
};

let roster = rosterFile.players.map((p) => ({
  key: p.key,
  name: p.name,
  espnId: p.espnId,
  allNba: p.allNba,
  first: p.first,
  second: p.second,
  third: p.third,
  short: shortName(p.name),
}));
if (ONLY.length) {
  const unknown = ONLY.filter((k) => !roster.some((p) => p.key === k));
  if (unknown.length) {
    console.error(`unknown player key(s): ${unknown.join(", ")}`);
    process.exit(1);
  }
  roster = roster.filter((p) => ONLY.includes(p.key));
}
if (!roster.length) {
  console.error("no players selected");
  process.exit(1);
}

/* ---------- per-game shot extraction ---------- */

mkdirSync(CACHE, { recursive: true });

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const byId = new Map(roster.map((p) => [p.espnId, p]));
// Older ESPN feeds pad names with runs of spaces ("Tim    Duncan   made ..."),
// so name matching normalises whitespace and accepts past or present tense.
const nameRows = [];
for (const p of roster) {
  for (const n of new Set([p.name, p.name.replace(/ (III|II|Jr\.?|Sr\.?)$/i, "")])) {
    nameRows.push({
      player: p,
      re: new RegExp(`^(${esc(n).replace(/ +/g, "\\s+")})\\s+(makes|made|misses|missed)`, "i"),
    });
  }
}

// Reduce one play-by-play to compact shot tuples for whoever on the roster shot
// it. Everything player-independent (zone, style, distance) is computed here, so
// the cache is reusable by every player-season that touches this game.
function extractGame(items) {
  const out = new Map();
  for (const p of items) {
    if (!p.shootingPlay) continue;
    const text = (p.text ?? "").replace(/\s+/g, " ").trim();
    if (p.pointsAttempted === 1 || /free throw/i.test(text)) continue;

    let player = byId.get(athleteIdOf(p));
    if (!player) {
      const hit = nameRows.find((r) => r.re.test(text));
      if (!hit) continue;
      player = hit.player;
    }

    const x = Number(p.coordinate?.x);
    const y = Number(p.coordinate?.y);
    if (!(Number.isFinite(x) && Number.isFinite(y) && x > -5 && x < 55 && y > -5 && y < 50)) continue;

    const made = typeof p.scoringPlay === "boolean" ? p.scoringPlay : /\bmakes\b|\bmade\b/.test(text);
    const isThree = p.pointsAttempted === 3 || /three point|three-pointer|3-point|3pt|heave/i.test(text);
    const geom = Math.hypot(x - HOOP_X, y);
    const dist = textDistance(text) ?? geom;
    const zone = Math.max(0, ZONES.indexOf(zoneOf({ x, y, isThree, geom })));
    const style = STYLES.indexOf(styleOf(text));

    const list = out.get(player.key) ?? [];
    list.push([
      Math.round(x * 10) / 10,
      Math.round(y * 10) / 10,
      made ? 1 : 0,
      zone,
      style < 0 ? STYLES.length - 1 : style,
      p.period?.number ?? 0,
      Math.round(dist * 10) / 10,
    ]);
    out.set(player.key, list);
  }
  return out;
}

let cacheHits = 0;
let cacheMisses = 0;

async function shotsFor(eventId) {
  const file = `${CACHE}/${eventId}.json`;
  if (!REFRESH && existsSync(file)) {
    cacheHits++;
    const raw = JSON.parse(readFileSync(file, "utf8"));
    return new Map(Object.entries(raw));
  }
  cacheMisses++;
  const body = await getJson(playsUrl(eventId));
  const shots = extractGame(body.items ?? []);
  writeFileSync(file, JSON.stringify(Object.fromEntries(shots)));
  return shots;
}

/* ---------- main ---------- */

const t0 = Date.now();
const step = (msg) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);

step(`scope: ${roster.length} players x ${seasons.length} seasons (${seasons[0].label}..${seasons.at(-1).label}) -> ${OUT}/`);

if (VERIFY_IDS) {
  step(`checking ${roster.length} ESPN ids`);
  for (const p of roster) await confirmIdentity(p);
}

step("fetching gamelogs");
const cells = [];
for (const player of roster) {
  for (const season of seasons) {
    try {
      const log = await getJson(gamelogUrl(player.espnId, season.season));
      const r = gamesOf(log, SAMPLE);
      cells.push({ player, season, ...r });
    } catch (e) {
      console.warn(`  ! ${player.key} ${season.label}: gamelog failed (${e.message})`);
      cells.push({ player, season, games: [], chosen: [], error: e.message });
    }
  }
}

// One play-by-play download per unique game, shared by everyone who played in it.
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
const shotsByCell = new Map();
for (const cell of cells) shotsByCell.set(cellKey(cell.player, cell.season), new Map());

let done = 0;
const failures = [];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const shots = await shotsFor(id);
        for (const cell of watchers.get(id) ?? []) {
          const list = shots.get(cell.player.key) ?? [];
          shotsByCell.get(cellKey(cell.player, cell.season)).set(id, list);
        }
      } catch (e) {
        failures.push({ id, error: e.message });
      }
      done++;
      if (done % 500 === 0) step(`  ${done}/${watchers.size} games (${failures.length} failed, cache ${cacheHits} hits)`);
    }
  })
);
step(`done: ${done - failures.length}/${watchers.size} games (${failures.length} failed, cache hits ${cacheHits}, misses ${cacheMisses})`);

/* ---------- build files ---------- */

mkdirSync(OUT, { recursive: true });

const built = new Set(); // "key|season" actually written this run
const report = [];

for (const player of roster) {
  for (const season of seasons) {
    const cell = cells.find((c) => c.player.key === player.key && c.season.label === season.label);
    if (!cell || !cell.games.length) {
      // A season this player did not play: drop any file left from a wider run.
      const file = `${OUT}/${player.key}-${season.label}.js`;
      if (existsSync(file)) unlinkSync(file);
      continue;
    }

    const gameShots = shotsByCell.get(cellKey(player, season)) ?? new Map();
    const agg = aggregate(cell.games, gameShots);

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
          gameShots.get(g.eventId) ?? [],
        ];
      }),
    };

    const body = JSON.stringify(payload);
    writeFileSync(`${OUT}/${player.key}-${season.label}.js`,
      `window.SHOTS=window.SHOTS||{};window.SHOTS["${player.key}|${season.label}"]=${body};\n`);
    built.add(cellKey(player, season));

    report.push({
      player: player.short, season: season.label,
      games: agg.gp, charted: agg.chartedGames,
      chartedFga: agg.chartedFga, boxFga: agg.fga,
      diff: agg.chartedFga - agg.fga,
      unreadable: cell.games.length - agg.chartedGames,
    });
  }
}

/* ---------- index + season shard ---------- */

buildIndex(OUT);

/* ---------- prune, scoped to what this run covered ---------- */

// Only files for players and seasons this run actually built are candidates, so
// decade jobs running in parallel cannot delete each other's work.
const stale = [];
for (const player of roster) {
  for (const season of seasons) {
    const file = `${OUT}/${player.key}-${season.label}.js`;
    if (existsSync(file) && !built.has(cellKey(player, season))) stale.push(file);
  }
}
for (const f of stale) unlinkSync(f);
if (stale.length) console.log(`removed ${stale.length} stale file(s)`);

/* ---------- report ---------- */

console.log("\nplayer | season   | games | charted | chartedFGA vs official | diff | uncharted");
for (const r of report) {
  console.log(
    [
      r.player.padEnd(13), r.season.padEnd(8),
      String(r.games).padStart(5), String(r.charted).padStart(7),
      `${r.chartedFga} vs ${r.boxFga}`.padStart(22),
      String(r.diff).padStart(4), String(r.unreadable).padStart(9),
    ].join(" | ")
  );
}

const totals = report.reduce(
  (t, r) => ({ games: t.games + r.games, shots: t.shots + r.chartedFga, box: t.box + r.boxFga }),
  { games: 0, shots: 0, box: 0 }
);
console.log(
  `\n${new Set(report.map((r) => r.player)).size} players · ${report.length} player-seasons · ${totals.games} player-games · ${totals.shots} charted attempts (official ${totals.box}, ${(totals.box ? (100 * totals.shots) / totals.box : 0).toFixed(1)}%)`
);
if (failures.length) console.log(`failed games (${failures.length}):`, failures.slice(0, 5));
console.log(`wrote ${OUT}/index.js, ${OUT}/seasons.js + ${report.length} player-season files (cache ${cacheHits} hits / ${cacheMisses} misses)`);
