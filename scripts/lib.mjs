// Shared helpers for scripts/build-data.mjs.
//
// ESPN specifics live here so the build script stays about orchestration:
//   - gamelogs carry the official per-game box line, so one request per
//     player-season is enough for the game list;
//   - play-by-play carries shot coordinates, one request per game;
//   - ESPN's `season` param is the calendar year the season ENDS in
//     (2019-20 is season=2020);
//   - coordinates are x: 0..50 ft across the court (hoop at 25) and
//     y: ft out from the baseline (hoop at 0).

export const HOOP_X = 25;
const UA = { headers: { "user-agent": "Mozilla/5.0 (compatible; shot-dashboard/1.0)" } };

// Zone order is the order the dashboard draws them in.
export const ZONES = ["Paint", "Short mid", "Long mid", "Corner 3", "Above break 3"];
export const STYLES = [
  "Dunk", "Layup", "Floater", "Hook", "Tip-in", "Alley-oop",
  "Fadeaway", "Step-back", "Pull-up", "Catch & shoot", "Jumper", "Heave",
];

export const playsUrl = (id) =>
  `https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/${id}/competitions/${id}/plays?limit=1000`;
export const gamelogUrl = (espnId, season) =>
  `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${espnId}/gamelog?season=${season}`;
export const athleteUrl = (espnId) =>
  `https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/athletes/${espnId}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getText(url, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, UA);
      if (res.ok) return await res.text();
      const retryAfter = Number(res.headers.get("retry-after")) || 0;
      lastErr = new Error(`${url} -> HTTP ${res.status}`);
      if (res.status === 429 || res.status >= 500) {
        await sleep(Math.max(retryAfter * 1000, 900 * (i + 1)));
        continue;
      }
      break;
    } catch (e) {
      lastErr = e;
      await sleep(500 * (i + 1));
    }
  }
  throw lastErr;
}

export const getJson = async (url) => JSON.parse(await getText(url));

// ESPN plots the shooter's release point, so layups/dunks sit ~4-7 ft from the
// rim. Anything inside 8 ft is one "Paint" bucket rather than pretending to
// split rim attempts from close paint attempts.
export function zoneOf({ x, y, isThree, geom }) {
  if (isThree) {
    const corner = y <= 13 && Math.abs(x - HOOP_X) >= 21.5;
    return corner ? "Corner 3" : "Above break 3";
  }
  if (geom < 8) return "Paint";
  if (geom < 16) return "Short mid";
  return "Long mid";
}

// Shot "style" from ESPN's play text. Order matters: most specific first.
export function styleOf(text) {
  const t = text.toLowerCase();
  if (/heave|half.?court/.test(t)) return "Heave";
  if (/alley.?oop/.test(t)) return "Alley-oop";
  if (/dunk/.test(t)) return "Dunk";
  if (/tip|putback/.test(t)) return "Tip-in";
  if (/layup|finger roll/.test(t)) return "Layup";
  if (/hook/.test(t)) return "Hook";
  if (/floating|floater|runner/.test(t)) return "Floater";
  if (/fade\s?away|turnaround/.test(t)) return "Fadeaway";
  if (/step.?back/.test(t)) return "Step-back";
  if (/pull.?up/.test(t)) return "Pull-up";
  if (/assists/.test(t)) return "Catch & shoot";
  return "Jumper";
}

export function textDistance(text) {
  const m = text.match(/(\d+)\s*-?\s*foot/);
  return m ? Number(m[1]) : null;
}

/* ---------- identity ---------- */

export const strip = (s) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/gi, "")
    .trim()
    .toLowerCase();

// A wrong ESPN id would silently chart somebody else, so every id is checked
// against the name it is supposed to be before anything is downloaded.
export async function confirmIdentity(player) {
  const d = await getJson(athleteUrl(player.espnId));
  const actual = d.displayName ?? d.fullName ?? "";
  player.displayName = actual || player.name;
  if (strip(actual).replace(/ (iii|ii|jr|sr)$/, "") !== strip(player.name)) {
    throw new Error(`id ${player.espnId} is "${actual}", expected "${player.name}"`);
  }
  return actual;
}

/* ---------- gamelog ---------- */

// The gamelog's stat arrays are positional; `names` (when present) tells us which
// position is which so a schema change shows up as a loud failure, not bad data.
export function statIndexer(log) {
  const names = log?.names ?? [];
  const find = (re) => names.findIndex((n) => re.test(n));
  const idx = {
    min: find(/^minutes$/i),
    fg: find(/^fieldGoalsMade-fieldGoalsAttempted$/i),
    three: find(/^threePointFieldGoalsMade-threePointFieldGoalsAttempted$/i),
    ft: find(/^freeThrowsMade-freeThrowsAttempted$/i),
    pts: find(/^points$/i),
  };
  const ok = Object.values(idx).every((v) => v >= 0);
  // Fallback to ESPN's long-standing default order if `names` is missing.
  return ok ? idx : { min: 0, fg: 1, three: 3, ft: 5, pts: 13 };
}

export function pairOf(v) {
  if (typeof v !== "string" || !v.includes("-")) return [null, null];
  const [a, b] = v.split("-").map(Number);
  const ok = Number.isFinite(a) && Number.isFinite(b);
  return [ok ? a : null, ok ? b : null];
}

// ESPN labels the play-in tournament "2022-23 Play In Regular Season", which
// also matches /regular season/ and, being listed first, silently charted 1-2
// play-in games instead of the whole season. Exclude it explicitly.
export function regularSeasonType(log) {
  return (log.seasonTypes ?? []).find(
    (t) => /regular season/i.test(t.displayName ?? "") && !/play.?in/i.test(t.displayName ?? "")
  );
}

export function gamesOf(log, sample) {
  const idx = statIndexer(log);
  const meta = log.events ?? {};
  const regular = regularSeasonType(log);
  const rows = (regular?.categories ?? []).flatMap((c) =>
    (c.events ?? []).map((e) => ({ eventId: String(e.eventId ?? e.id), stats: e.stats ?? [] }))
  );

  const games = rows.map((r) => {
    const m = meta[r.eventId] ?? {};
    const date = String(m.gameDate ?? "").slice(0, 10);
    // ESPN's gamelog event uses atVs ("vs" | "@"), gameResult ("W" | "L") and a
    // free-text score like "127-125 OT" — not the numeric score object.
    return {
      eventId: r.eventId,
      date,
      opponent: (m.opponent ?? {}).abbreviation ?? null,
      home: m.atVs === "vs",
      result: m.gameResult === "W" ? "W" : m.gameResult === "L" ? "L" : null,
      scoreLine: typeof m.score === "string" ? m.score : null,
      min: Number(r.stats[idx.min]) || null,
      pts: Number(r.stats[idx.pts]) || 0,
      fg: r.stats[idx.fg] ?? null,
      three: r.stats[idx.three] ?? null,
      ft: r.stats[idx.ft] ?? null,
      team: (m.team ?? {}).abbreviation ?? null,
    };
  });

  games.sort((a, b) => a.date.localeCompare(b.date));
  return { games, chosen: sample ? games.slice(0, sample) : games, seasonName: regular?.displayName ?? null };
}

/* ---------- shots ---------- */

export function athleteIdOf(play) {
  const ref = play.participants?.[0]?.athlete?.$ref ?? "";
  const m = ref.match(/athletes\/(\d+)/);
  return m ? Number(m[1]) : null;
}

// Compact shot record: [x, y, made, zoneIndex, styleIndex, period, distance]
export function makeExtractor(player) {
  const base = player.displayName ?? player.name;
  const names = [...new Set([base, base.replace(/ (III|II|Jr\.?|Sr\.?)$/i, "")])];
  // Older ESPN feeds pad names with runs of spaces ("Tim    Duncan   made ...")
  // and write past tense ("made"/"missed") where newer ones write "makes".
  const namePattern = names
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ +/g, "\\s+"))
    .join("|");
  const nameRe = new RegExp(`^(${namePattern})\\s+(makes|made|misses|missed)`, "i");

  return function extract(plays) {
    const shots = [];
    let skipped = 0;

    for (const p of plays) {
      if (!p.shootingPlay) continue;
      const text = (p.text ?? "").replace(/\s+/g, " ").trim();
      if (athleteIdOf(p) !== player.espnId && !nameRe.test(text)) continue;
      if (p.pointsAttempted === 1 || /free throw/i.test(text)) continue; // not a field goal

      const x = Number(p.coordinate?.x);
      const y = Number(p.coordinate?.y);
      const onCourt = Number.isFinite(x) && Number.isFinite(y) && x > -5 && x < 55 && y > -5 && y < 50;
      if (!onCourt) {
        skipped++;
        continue;
      }

      const made = typeof p.scoringPlay === "boolean" ? p.scoringPlay : /\bmakes\b|\bmade\b/.test(text);
      const isThree =
        p.pointsAttempted === 3 || /three point|three-pointer|3-point|3pt|heave/i.test(text);
      const geom = Math.hypot(x - HOOP_X, y);
      const dist = textDistance(text) ?? geom;
      const zone = ZONES.indexOf(zoneOf({ x, y, isThree, geom }));
      const style = STYLES.indexOf(styleOf(text));

      shots.push([
        Math.round(x * 10) / 10,
        Math.round(y * 10) / 10,
        made ? 1 : 0,
        zone < 0 ? 2 : zone,
        style < 0 ? STYLES.length - 1 : style,
        p.period?.number ?? 0,
        Math.round(dist * 10) / 10,
      ]);
    }
    return { shots, skipped };
  };
}

/* ---------- aggregation ---------- */

export function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = null;
  let n = 0;
  for (const [v, c] of counts) if (c > n) [best, n] = [v, c];
  return best;
}

export function aggregate(games, shotsByGame) {
  const zones = Object.fromEntries(ZONES.map((z) => [z, [0, 0]]));
  const styles = Object.fromEntries(STYLES.map((s) => [s, [0, 0]]));
  const acc = {
    gp: 0, min: 0, pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
    chartedFga: 0, chartedFgm: 0, chartedTpa: 0, chartedTpm: 0, chartedPts: 0,
    chartedGames: 0, skipped: 0, distSum: 0,
  };

  for (const g of games) {
    acc.gp++;
    acc.min += Number(g.min) || 0;
    acc.pts += Number(g.pts) || 0;
    const [fm, fa] = pairOf(g.fg);
    const [tm, ta] = pairOf(g.three);
    const [ftm, fta] = pairOf(g.ft);
    acc.fgm += fm ?? 0; acc.fga += fa ?? 0;
    acc.tpm += tm ?? 0; acc.tpa += ta ?? 0;
    acc.ftm += ftm ?? 0; acc.fta += fta ?? 0;

    const shots = shotsByGame.get(g.eventId) ?? [];
    if (!shots.length) continue;
    acc.chartedGames++;
    for (const [, , made, z, s, , dist] of shots) {
      acc.chartedFga++;
      acc.distSum += dist;
      zones[ZONES[z]][0]++;
      styles[STYLES[s]][0]++;
      if (made) {
        acc.chartedFgm++;
        zones[ZONES[z]][1]++;
        styles[STYLES[s]][1]++;
      }
      if (z >= 3) acc.chartedTpa++;
      if (z >= 3 && made) acc.chartedTpm++;
    }
  }
  acc.chartedPts = acc.chartedFgm * 2 + acc.chartedTpm;

  const r3 = (v) => Math.round(v * 1000) / 1000;
  const fga = acc.chartedFga || 1;
  return {
    ...acc,
    fgPct: acc.fga ? r3(acc.fgm / acc.fga) : 0,
    efg: r3((acc.chartedFgm + 0.5 * acc.chartedTpm) / fga),
    threeRate: r3(acc.chartedTpa / fga),
    paintRate: r3(zones.Paint[0] / fga),
    midRate: r3((zones["Short mid"][0] + zones["Long mid"][0]) / fga),
    avgDist: r3(acc.distSum / fga),
    zones,
    styles,
  };
}
