// Rebuild data/index.js, data/seasons.js and data/career/ from the player-season files.
//
// The per-player-season files are the only source of truth: the index, the shard
// and the career aggregates are derived from them. That matters because a
// 24-season backfill runs as several jobs writing different slices — if each job
// wrote its own index, the last one to finish would erase the others. Here any
// job can regenerate the full index from whatever files are on disk, in any
// order, because output depends only on content.
//
// Usage:
//   node scripts/build-index.mjs
//   node scripts/build-index.mjs --out data

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { ZONES, STYLES } from "./lib.mjs";

const ARGS = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = ARGS.indexOf(name);
  return i >= 0 ? ARGS[i + 1] : fallback;
};

const FILE_RE = /^(.+)-(\d{4}-\d{2})\.js$/;

function readSeasonFile(out, key, season) {
  const text = readFileSync(`${out}/${key}-${season}.js`, "utf8");
  const marker = `window.SHOTS["${key}|${season}"]=`;
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`${key}-${season}.js does not contain its own key`);
  const body = text.slice(at + marker.length).replace(/;\s*$/, "");
  return { body, payload: JSON.parse(body) };
}

export function buildIndex(out = "data") {
  const files = readdirSync(out).filter((f) => f.endsWith(".js") && f !== "index.js" && f !== "seasons.js");

  const cells = [];
  for (const file of files) {
    const m = file.match(FILE_RE);
    if (!m) continue;
    const [, key, season] = m;
    const { body, payload } = readSeasonFile(out, key, season);
    cells.push({ key, season, payload, hash: createHash("sha1").update(body).digest("hex"), bytes: body.length });
  }

  if (!cells.length) {
    console.log(`no player-season files in ${out}/; leaving index alone`);
    return null;
  }

  // Roster metadata (name, teams) comes from meta/players.json when present so a
  // partial slice still shows real names rather than slugs.
  const meta = new Map();
  for (const p of readRoster()) meta.set(p.key, { ...p, short: p.short ?? shortOf(p.name) });

  const seasons = [...new Set(cells.map((c) => c.season))].sort();
  const players = new Map();

  for (const cell of cells) {
    const info = meta.get(cell.key) ?? { key: cell.key, name: cell.key, short: cell.key, allNba: 0 };
    if (!players.has(cell.key)) {
      players.set(cell.key, {
        key: cell.key,
        short: info.short ?? cell.key,
        name: info.name ?? cell.key,
        espnId: info.espnId ?? null,
        first: info.first ?? 0,
        second: info.second ?? 0,
        third: info.third ?? 0,
        allNba: info.allNba ?? 0,
        seasons: [],
      });
    }
    const agg = cell.payload.agg ?? {};
    players.get(cell.key).seasons.push({
      season: cell.season,
      team: cell.payload.team ?? null,
      gp: agg.gp ?? 0,
      chartedFga: agg.chartedFga ?? 0,
      fga: agg.fga ?? 0,
    });
  }

  for (const p of players.values()) p.seasons.sort((a, b) => a.season.localeCompare(b.season));

  const digest = createHash("sha1")
    .update(cells.map((c) => `${c.key}|${c.season}|${c.bytes}|${c.hash}`).sort().join("\n"))
    .digest("hex")
    .slice(0, 12);
  const stamp = `content:${digest}`;

  const entries = [...players.values()].sort((a, b) => b.allNba - a.allNba || a.name.localeCompare(b.name));
  const index = {
    generated: stamp,
    schema: 2,
    source:
      "ESPN public play-by-play + athlete gamelog (sports.core.api.espn.com, site.web.api.espn.com). Shot coordinates as published by ESPN; free throws excluded from shot charts.",
    allNbaWindow: `${seasons[0]} to ${seasons.at(-1)}`,
    seasons,
    zones: ZONES,
    styles: STYLES,
    players: entries,
  };
  writeFileSync(`${out}/index.js`, `window.SHOT_INDEX=${JSON.stringify(index)};\n`);

  // Per-season shard: enough to rank and compare a season without loading any
  // shot coordinates, which is what makes year and decade search instant.
  const rate = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : 0);
  const shard = {
    generated: stamp,
    window: [seasons[0], seasons.at(-1)],
    zones: ZONES,
    styles: STYLES,
    seasons: seasons.map((season) => {
      const rows = cells
        .filter((c) => c.season === season)
        .map(({ key, payload }) => {
          const a = payload.agg ?? {};
          return {
            key,
            team: payload.team ?? null,
            gp: a.gp ?? 0,
            fga: a.fga ?? 0,
            chartedFga: a.chartedFga ?? 0,
            fgPct: a.fgPct ?? 0,
            efg: a.efg ?? 0,
            threeRate: a.threeRate ?? 0,
            paintRate: a.paintRate ?? 0,
            midRate: a.midRate ?? 0,
            avgDist: a.avgDist ?? 0,
            zones: ZONES.map((z) => a.zones?.[z]?.[0] ?? 0),
            styles: STYLES.map((s) => a.styles?.[s]?.[0] ?? 0),
          };
        })
        .sort((a, b) => b.fgPct - a.fgPct || a.key.localeCompare(b.key));

      const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
      const fga = sum((r) => r.chartedFga);
      return {
        season,
        players: rows.length,
        games: sum((r) => r.gp),
        chartedFga: fga,
        avgDist: rate(sum((r) => r.avgDist * r.chartedFga), fga),
        zoneRates: ZONES.map((_, i) => rate(sum((r) => r.zones[i]), fga)),
        styleRates: STYLES.map((_, i) => rate(sum((r) => r.styles[i]), fga)),
        rows,
      };
    }),
  };
  writeFileSync(`${out}/seasons.js`, `window.SHOT_SEASONS=${JSON.stringify(shard)};\n`);

  // Career aggregates: one file per player, so "whole career" is one request
  // instead of one per season. Shot coordinates are binned to a 2 ft grid —
  // enough for a career heat map, ~5 KB for 20 seasons, and it keeps the career
  // chart from shipping 20,000 circles.
  const careerDir = `${out}/career`;
  mkdirSync(careerDir, { recursive: true });
  const GRID_W = 25, GRID_H = 24, GRID_FT = 2;
  const SUMS = ["gp", "min", "pts", "fgm", "fga", "tpm", "tpa", "ftm", "fta",
    "chartedFga", "chartedFgm", "chartedTpa", "chartedTpm", "chartedPts", "skipped", "distSum"];

  const byPlayer = new Map();
  for (const cell of cells) {
    if (!byPlayer.has(cell.key)) byPlayer.set(cell.key, []);
    byPlayer.get(cell.key).push(cell);
  }

  const written = new Set();
  for (const [key, own] of byPlayer) {
    const total = Object.fromEntries(SUMS.map((f) => [f, 0]));
    const zones = Object.fromEntries(ZONES.map((z) => [z, [0, 0]]));
    const styles = Object.fromEntries(STYLES.map((s) => [s, [0, 0]]));
    const att = new Array(GRID_W * GRID_H).fill(0);
    const madeGrid = new Array(GRID_W * GRID_H).fill(0);
    // Shots the season chart can plot but the 0-50 x 0-47 grid cannot hold. They
    // are counted rather than clamped into an edge bin, so the grid total plus
    // this figure is exactly the charted total.
    let offGrid = 0;

    const rows = own
      .slice()
      .sort((a, b) => a.season.localeCompare(b.season))
      .map((cell) => {
        const a = cell.payload.agg ?? {};
        for (const f of SUMS) total[f] += a[f] ?? 0;
        for (const z of ZONES) {
          zones[z][0] += a.zones?.[z]?.[0] ?? 0;
          zones[z][1] += a.zones?.[z]?.[1] ?? 0;
        }
        for (const s of STYLES) {
          styles[s][0] += a.styles?.[s]?.[0] ?? 0;
          styles[s][1] += a.styles?.[s]?.[1] ?? 0;
        }
        for (const game of cell.payload.games ?? []) {
          for (const shot of game[13] ?? []) {
            const sx = shot[0], sy = shot[1];
            if (!(sx >= 0 && sx < 50 && sy >= 0 && sy < 47)) { offGrid += 1; continue; }
            const bx = Math.min(GRID_W - 1, Math.floor(sx / GRID_FT));
            const by = Math.min(GRID_H - 1, Math.floor(sy / GRID_FT));
            const i = by * GRID_W + bx;
            att[i] += 1;
            if (shot[2]) madeGrid[i] += 1;
          }
        }
        return {
          season: cell.season,
          team: cell.payload.team ?? null,
          gp: a.gp ?? 0,
          pts: a.pts ?? 0,
          chartedFga: a.chartedFga ?? 0,
          fgPct: a.fgPct ?? 0,
          efg: a.efg ?? 0,
          threeRate: a.threeRate ?? 0,
          paintRate: a.paintRate ?? 0,
          avgDist: a.avgDist ?? 0,
        };
      });

    const div = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : 0);
    const career = {
      key,
      name: meta.get(key)?.name ?? key,
      seasons: rows.map((r) => r.season),
      first: rows[0].season,
      last: rows.at(-1).season,
      ...total,
      fgPct: div(total.fgm, total.fga),
      efg: div(total.fgm + 0.5 * total.tpm, total.fga),
      threeRate: div(total.chartedTpa, total.chartedFga),
      paintRate: div(zones.Paint[0], total.chartedFga),
      midRate: div(zones["Short mid"][0] + zones["Long mid"][0], total.chartedFga),
      avgDist: div(total.distSum, total.chartedFga),
      zones,
      styles,
      grid: { w: GRID_W, h: GRID_H, ft: GRID_FT, att, made: madeGrid, offGrid },
      rows,
    };
    writeFileSync(
      `${careerDir}/${key}.js`,
      `window.SHOT_CAREER=window.SHOT_CAREER||{};window.SHOT_CAREER[${JSON.stringify(key)}]=${JSON.stringify(career)};\n`
    );
    written.add(`${key}.js`);
  }

  // A player who left the roster should not leave a career file behind.
  for (const f of readdirSync(careerDir)) {
    if (f.endsWith(".js") && !written.has(f)) unlinkSync(`${careerDir}/${f}`);
  }

  console.log(
    `${out}/index.js + ${out}/seasons.js + ${out}/career/: ${entries.length} players, ${cells.length} player-seasons, ${seasons.length} seasons (${stamp})`
  );
  return { index, shard };
}

const shortOf = (name) => {
  const parts = String(name).split(" ");
  const last = parts.at(-1);
  return last.length <= 2 ? parts.slice(-2).join(" ") : last;
};

function readRoster(path = "meta/players.json") {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, "utf8")).players ?? [];
}

if (import.meta.url === `file://${process.argv[1]}`) buildIndex(opt("--out", "data"));
