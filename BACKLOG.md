# Shot Profiles — Backlog (FIFO)

Work is done **one item at a time**, in the order below. Each item stops for your
approval before the next one starts. An item is only "done" when it is checked on
the deployed page, not when the code is written.

Status values: `queued` · `in progress` · `awaiting check` · `done`

| # | Item | Status |
|---|---|---|
| SP-1 | Career mode per player | done |
| SP-2 | Game log filters and sorting | queued |
| SP-3 | Shot chart ↔ shot diet linking (both ways) | queued |
| SP-4 | Court-region shot filter | queued |
| SP-5 | Radar: choose which seasons are shown | queued |
| SP-6 | Radar: choose the inputs (shot types / styles) | queued |
| SP-7 | Career radar and career shot diet | queued |
| SP-8 | Trend graph: hover highlight, career line, season pick | queued |
| SP-9 | Compare metrics: stats and efficiency dropdowns | queued |

---

## SP-1 — Career mode per player

See a player's whole career (2002-03 onward), not one season.

**Built.** `scripts/build-index.mjs` writes one `data/career/<key>.js` per player:
totals, zone and style sums, per-season rows, and shots binned to a 2 ft grid
(25 × 24 bins). `js/data.js` loads it through `loadCareer`. `js/career.js` wraps
`renderHeader/renderKpis/renderChart/renderLog/renderDiet`, adding a Career pill, a
career heat map, career KPIs, a season list in place of the game log, and a career
bar in the shot diet. `js/boot.js` handles entering and leaving the mode.

**Checked.** Career totals equal the sum of the season files; grid plus off-grid
counts equal `chartedFga` (LeBron: 29,863 + 1,290 = 31,153); one pill is pressed at
a time; every heat bin has a `<title>`; season rows work by click and by keyboard.
Live check: 15/15.

**Follow-up (your check).** The career heat-bin hover and title now name the shot
diet zone (Paint, Short mid, Long mid, Corner 3, Above break 3). Each 2 ft bin
takes the zone most of its shots had at build time, so the label matches the shot
diet. A selected game in the game log now shows a "← Back to game log" button
that returns to the full season log and hides again when no game is selected.

**Not verified.** The career diet tag width, the heat-map shading and the new
hover text were not viewed in a real browser.

**Known trade-off.** `js/career.js` wraps the season renderers rather than the
season path branching on career state. That avoided rewriting `js/core.js` (20 KB,
above the per-commit upload limit) and keeps career knowledge in one file; the
cost is that load order in `index.html` is the contract.

---

## SP-2 — Game log filters and sorting

**Notes.** Each game tuple already carries date, opponent, home/away, W/L, score,
minutes, points and the shooting line. Filters: opponent, home/away, win/loss,
minimum minutes, date range. Sorts: date, points, FGA, FG%, 3PA, average distance.
FG% and average distance are derived per game, not stored — compute them in the view.

**Open question.** Should filters also apply to the chart and the shot-diet numbers,
or only to the log? Plan: log only, with a note, so SP-4 stays the one place that
filters the court.

**Done when** every filter and sort changes the log immediately and clearing them
restores the full log.

---

## SP-3 — Shot chart ↔ shot diet linking

Click a region of the court → the matching shot-diet row highlights. Click a diet
row → that region highlights on the court. Both directions.

**Notes.** The five zones are computed from coordinates at build time, so zone ↔
court is exact. A free click anywhere on the court is *not* the same thing: an
arbitrary point has no zone label unless it is tested against the same zone rules.
Plan: hit-test the click against the five zone polygons, then highlight both sides.
This keeps one definition of a zone.

**Done when** clicking each of the five regions highlights the correct diet row, and
clicking each diet row highlights the correct court region, on the live page.

---

## SP-4 — Filter shots by court region

Show only shots from a chosen part of the court.

**Notes.** Reuses the zone rules from SP-3. Must also decide what happens to the
percentages: recompute them on the filtered subset, or keep the full-season figure
and show the filtered count beside it. Plan: recompute, and show "12 of 843 shots"
so the number is never mistaken for the season total.

**Done when** a region filter changes the dots, the counts and the percentages
consistently, and clearing it restores the season view exactly.

---

## SP-5 — Radar: choose which seasons are shown

The overlap stays. Add the ability to switch individual seasons on and off.

**Notes.** The radar already draws one polygon per season and holds them all in
state. This is a toggle per season in `js/views.js`, plus legible handling when one
or none are selected.

**Done when** any subset of seasons can be shown, the legend reflects it, and the
axes do not change scale in a way that makes a single polygon look wrong.

---

## SP-6 — Radar: choose what feeds it

Pick which shot types (styles) and zones are included, then rebuild the radar from
that selection. Same for the style radar.

**Notes.** Zone and style matrices are already stored per player-season as
`[attempts, makes]`, so rebuilding a polygon needs no new data. Two radars exist —
zone profile and style profile — and each gets its own input set. Axes must be
chosen from the selected subset so the shape stays readable.

**Done when** deselecting an input redraws the polygon from the remaining inputs,
with the axis labels matching.

---

## SP-7 — Career radar and career shot diet

A profile radar and a shot diet for the whole career.

**Notes.** Depends on SP-1's career aggregate: it carries the career zone and style
matrices. SP-1 already ships a career diet bar per zone; SP-7 adds the career radar
polygon and can turn the diet into a proper career view.

**Done when** the career radar matches the career matrices and uses the same
interaction as SP-3.

---

## SP-8 — Trend graph: hover, career line, season pick

Hovering a line identifies its season. Add a career line. Add a season selector so
finer comparisons are possible.

**Notes.** The chart currently draws a 5-game rolling average per season. A career
line needs a definition: games ordered across the whole career, with x as career
game number, would compress each season to a sliver when 21 seasons are on one axis.
Plan: x stays "game number within season", and the career line is the career rolling
average plotted against the same axis, with a note that it is a career average.

**Open question.** Is the career line per season-window average, or a true career
rolling line? Ask before building.

**Done when** hovering highlights the matching legend entry, the career line can be
toggled, and the season picker changes which lines are drawn.

---

## SP-9 — Compare metrics: stats and efficiency dropdowns

Add to the compared metrics, in two groups:

- **Points ▾ (dropdown):** PTS, REB, AST, STL, BLK, total of the five, stocks (BLK+STL)
- **Efficiency ▾ (its own group, TS% first):** TS%, FG%, FT%, 3P%, shots per game

**Notes.** This one needs a pipeline change. The ESPN gamelog returns
`MIN, FG, FG%, 3PT, 3P%, FT, FT%, REB, AST, BLK, STL, PF, TO, PTS`, but the build
keeps only minutes, points and the shooting line. The extra six values must be added
to the game tuple and the aggregates, then **all 25 seasons must be rebuilt** —
play-by-play is cached, so this is a gamelog re-read, about 2 min for the modern
slate and ~5 min per decade. Payload grows by roughly 1–2 MB in total.

Formulas: TS% = PTS / (2 × (FGA + 0.44 × FTA)); stocks = BLK + STL; total of five =
PTS + REB + AST + STL + BLK. Shots per game needs a definition: charted attempts / GP
or FGA / GP. Plan: charted attempts per game, labelled as such.

**Done when** every new metric appears in the compare table, matches the official
box score for a spot-checked player-season, and the groups open and close cleanly.

---

## Done log

<!-- newest first -->
- **SP-1 (done)** — career mode: career aggregates, heat map, career KPIs, season
  list, career diet bar. Commits from `f5c5379d` to `f2838308` plus the off-grid
  fix in `964d00ee`. Live check 15/15. Approved by you, with two follow-ups:
  heat-bin hover names the shot diet zone, and the game log has a back button.
