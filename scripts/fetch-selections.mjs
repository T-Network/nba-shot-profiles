// Fetch the All-NBA first/second/third teams for 2002-03 through 2025-26 from
// Basketball-Reference's per-season awards pages and write meta/selections.json.
//
// The roster scope of the dashboard is defined by this file: every player with at
// least one All-NBA selection in the window. Keeping it as data (rather than a
// hand-maintained list inside the build script) means scope changes are auditable
// and the page can filter by team ("3rd team") and by season/decade.
//
// Usage: node scripts/fetch-selections.mjs [--refresh]

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";

const FIRST = 2003; // season 2002-03
const LAST = 2026; // season 2025-26
const CACHE = ".cache/selections";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

mkdirSync(CACHE, { recursive: true });
const REFRESH = process.argv.includes("--refresh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(year) {
  const file = `${CACHE}/${year}.html`;
  if (!REFRESH && existsSync(file)) return readFileSync(file, "utf8");
  const url = `https://www.basketball-reference.com/awards/awards_${year}.html`;
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA } });
      if (res.ok) {
        const text = await res.text();
        writeFileSync(file, text);
        return text;
      }
      lastErr = new Error(`${url} -> HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    await sleep(2500 * (i + 1));
  }
  throw lastErr;
}

// BR wraps some tables in HTML comments; strip them before matching.
const uncomment = (html) => html.replace(/<!--/g, "").replace(/-->/g, "");
const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&apos;/g, "'").trim();

function parseSeason(html, year) {
  const clean = uncomment(html);
  const table = clean.match(/<table[^>]*id="leading_all_nba"[^>]*>([\s\S]*?)<\/table>/);
  if (!table) throw new Error(`${year}: all-NBA table not found`);

  const teams = { "1st": [], "2nd": [], "3rd": [] };
  // Older pages say "1st"/"2nd"/"3rd"; 2021-22 onward say "1T"/"2T"/"3T".
  const teamKey = (raw) => {
    const m = raw.match(/^([123])(?:st|nd|rd|T)$/i);
    return m ? (m[1] === "1" ? "1st" : m[1] === "2" ? "2nd" : "3rd") : null;
  };

  for (const row of table[1].match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const team = teamKey(strip((row.match(/data-stat="all_nba_team"[^>]*>([\s\S]*?)<\/t[dh]>/) || [])[1] || ""));
    if (!team) continue;
    const player = strip((row.match(/data-stat="player"[^>]*>([\s\S]*?)<\/t[dh]>/) || [])[1] || "");
    // The club column is "team" on older pages and "team_id" on newer ones.
    const club = strip((row.match(/data-stat="team(?:_id)?"[^>]*>([\s\S]*?)<\/t[dh]>/) || [])[1] || "");
    if (!player) continue;
    teams[team].push({ name: player });
  }
  return teams;
}

const seasons = [];
const problems = [];

for (let year = FIRST; year <= LAST; year++) {
  const clean = parseSeason(await page(year), year);
  const counts = ["1st", "2nd", "3rd"].map((t) => clean[t].length);
  // 2019-20 onward the league went positionless for voting, but still names 15
  // players; a 15 total with any split is accepted and reported.
  if (counts.join("/") !== "5/5/5") problems.push(`${year}: ${counts.join("/")} (expected 5/5/5)`);

  const label = `${year - 1}-${String(year).slice(2)}`;
  seasons.push({
    season: label,
    first: clean["1st"].map((p) => p.name),
    second: clean["2nd"].map((p) => p.name),
    third: clean["3rd"].map((p) => p.name),
  });
  console.log(
    label,
    ["1st", "2nd", "3rd"].map((t) => clean[t].map((p) => p.name).join(", ")).join(" | ")
  );
  await sleep(1200);
}

const out = {
  generated: new Date().toISOString(),
  source: "Basketball-Reference per-season awards pages (all_nba_team column)",
  window: `${seasons[0].season} to ${seasons[seasons.length - 1].season}`,
  note:
    "Every player with at least one All-NBA (first, second or third team) selection in the window is charted for every season they played in the window.",
  teams: ["1st", "2nd", "3rd"],
  seasons,
};

mkdirSync("meta", { recursive: true });
writeFileSync("meta/selections.json", JSON.stringify(out) + "\n");

const total = seasons.reduce((n, s) => n + s.first.length + s.second.length + s.third.length, 0);
console.log(`\n${seasons.length} seasons · ${total} selections`);
console.log(`wrote meta/selections.json (${JSON.stringify(out).length} bytes)`);
if (problems.length) {
  console.log(`\nCHECK THESE (${problems.length}):`);
  for (const p of problems) console.log("  " + p);
}
