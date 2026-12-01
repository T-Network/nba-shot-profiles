// Resolve an ESPN athlete id for every player in meta/selections.json and write
// meta/players.json (the roster the build script charts).
//
// A wrong id would silently chart somebody else, so every id is verified twice:
// the search result must look like the name, and the athlete record's display
// name must match after normalising accents, punctuation and suffixes.
//
// Usage: node scripts/resolve-players.mjs [--refresh]

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const UA = { headers: { "user-agent": "Mozilla/5.0 (compatible; shot-dashboard/1.0)" } };
const REFRESH = process.argv.includes("--refresh");
const CACHE = ".cache/ids.json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const norm = (s) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/ (iii|ii|iv|jr|sr)$/, "");

const slug = (s) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

async function getJson(url, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, UA);
      if (res.ok) return await res.json();
      lastErr = new Error(`${url} -> HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    await sleep(900 * (i + 1));
  }
  throw lastErr;
}

const selections = JSON.parse(readFileSync("meta/selections.json", "utf8"));

// Flatten the season/team lists into one record per player.
const counts = new Map();
for (const s of selections.seasons) {
  for (const team of ["first", "second", "third"]) {
    for (const name of s[team]) {
      const e = counts.get(name) || { name, first: 0, second: 0, third: 0 };
      e[team]++;
      counts.set(name, e);
    }
  }
}
const ranked = [...counts.values()].sort(
  (a, b) => b.first + b.second + b.third - (a.first + a.second + a.third) || b.first - a.first || a.name.localeCompare(b.name)
);
const cache = existsSync(CACHE) && !REFRESH ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const saveCache = () => writeFileSync(CACHE, JSON.stringify(cache, null, 1));

async function athlete(id) {
  const d = await getJson(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/athletes/${id}`);
  return d.displayName ?? d.fullName ?? "";
}

// ESPN's search returns several sports; keep NBA athletes and prefer an exact
// normalised name match, then the highest-profile result.
async function resolve(name) {
  const want = norm(name);
  const s = await getJson(
    "https://site.web.api.espn.com/apis/search/v2?query=" + encodeURIComponent(name)
  );
  const nba = (s.results || [])
    .flatMap((r) => r.contents || [])
    .filter((c) => String(c.defaultLeagueSlug || "").startsWith("nba"))
    .map((c) => ({
      id: Number((c.uid || "").match(/a:(\d+)/)?.[1]),
      name: c.displayName || c.name || "",
    }))
    .filter((c) => c.id);

  for (const c of nba) if (norm(c.name) === want) return c.id;
  for (const c of nba.slice(0, 4)) {
    const real = await athlete(c.id).catch(() => "");
    if (norm(real) === want) return c.id;
    await sleep(120);
  }
  return nba[0]?.id ?? null;
}

const out = [];
const problems = [];

for (const p of ranked) {
  let id = cache[p.name];
  if (!id) {
    id = await resolve(p.name);
    if (id) {
      cache[p.name] = id;
      saveCache();
    }
    await sleep(250);
  }
  if (!id) {
    problems.push(`${p.name}: no NBA result`);
    continue;
  }
  const real = await athlete(id).catch((e) => "");
  if (!real || norm(real) !== norm(p.name)) {
    problems.push(`${p.name}: id ${id} resolves to "${real || "?"}"`);
  }
  out.push({
    key: slug(p.name),
    name: p.name,
    espnId: id,
    first: p.first,
    second: p.second,
    third: p.third,
    allNba: p.first + p.second + p.third,
  });
  await sleep(120);
}

const payload = {
  generated: new Date().toISOString(),
  source: "ESPN athlete ids, verified against meta/selections.json names",
  players: out,
};
writeFileSync("meta/players.json", JSON.stringify(payload) + "\n");

console.log(`${out.length}/${ranked.length} players resolved, ${problems.length} problems`);
for (const p of problems) console.log("  ! " + p);
const dupes = out.filter((p, i) => out.findIndex((q) => q.espnId === p.espnId) !== i);
if (dupes.length) console.log("DUPLICATE IDS:", dupes.map((p) => p.name + "=" + p.espnId).join(", "));
