# NBA shot profiles

Shot-chart comparison for 27 NBA players across the 2019-20 to 2026-27 seasons.
Every regular-season field-goal attempt is plotted from ESPN's published shot
coordinates, so each dot is traceable to an actual play.

The roster is every player with **at least two All-NBA selections** (first,
second or third team) between 2019-20 and 2025-26 — 27 players, 88 of the 105
selections in that window. Each player is charted for every season from 2019-20
through 2026-27, whether or not they made a team that year.

Open `index.html` in a browser, or serve the folder with any static server.

## What it shows

- A searchable player picker plus pinned quick tabs, and one season pill per
  season the player actually played.
- Full-season shot charts on identical half-courts, with make/miss vs shot-zone
  colouring and hover text for every attempt.
- Season KPIs, a shot-diet breakdown by zone (one bar per season), and a radar
  comparing shot profile across seasons (shot zone or shot style; the selected
  season is drawn bold).
- A 5-game rolling trend for three-point rate, paint rate, average distance and
  scoring, one line per season.
- A full game log; click a game to chart only that game.

## Data

`data/index.js` lists the players and which seasons they have (~17 KB, always
loaded). `data/<player>-<season>.js` holds one player-season: its aggregates and
every game with its shots (~10–40 KB), fetched only when that player is opened.

Everything is generated from ESPN's public APIs:

```bash
node scripts/build-data.mjs                 # full build (~75s with a warm cache)
node scripts/build-data.mjs --refresh       # re-download play-by-play
node scripts/build-data.mjs --sample 3      # first 3 games per season
node scripts/build-data.mjs --players luka,ant
node scripts/build-data.mjs --limit-games 40
```

A full build charts ~6,500 games, roughly 5 GB of raw play-by-play. Shots are
extracted as each game arrives and the payload is dropped, so nothing large is
held in memory; the optional `.cache/plays/` directory is capped at 1.6 GB
(`CACHE_MAX_BYTES`) and is git-ignored. GitHub Actions runs the same command and
commits the result whenever `scripts/build-data.mjs` or `scripts/lib.mjs`
changes.

Free throws are excluded from the charts. The build report prints charted
attempts next to the official box-score attempts for every player-season, so any
drift is visible rather than silent — currently 198,669 charted of 198,839
official (99.9%).

## Known caveats

- **Play-in games are excluded.** ESPN labels them "Play In Regular Season",
  which a naive `/regular season/` match picks up first; the build script matches
  the true Regular Season bucket explicitly.
- 2026-27 is in progress, so those seasons show only the games played so far.
- Seasons shortened by injury (e.g. Curry's 5 games in 2019-20, Embiid's 19 in
  2024-25) are charted as they happened and are not comparable to full seasons.
- A season's team label is the player's most frequent team, which is misleading
  for players traded mid-season.
- ESPN's play feed occasionally disagrees with its own box score by a handful of
  attempts; the build report and the page footer both surface those differences.
