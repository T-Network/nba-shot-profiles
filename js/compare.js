// Compare: up to three player-seasons side by side, chosen by decade and season.
//
// Two comparisons share one view on purpose: pick LeBron 2013-14 against LeBron
// 2024-25 and you see how one player changed; pick him against Curry 2015-16 and
// you see two players against each other. Nothing here reads shot files until a
// pick is made — the season lists come from the shard, which carries aggregates
// only, so browsing years and decades costs one small file.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";

  const { INDEX, ZONES, STYLES, DATA, state, el, txt, pct, pct0 } = S;
  const COLORS = ["#ffd166", "#6c9dff", "#7ee2b8"];
  const MAX_PICKS = 3;

  const compare = { picks: [], decade: "all", season: null, loading: false };
  S.compare = compare;

  const nameOf = (key) => {
    const p = INDEX.players.find((x) => x.key === key);
    return p ? p.name : key;
  };
  const shortOf = (key) => {
    const p = INDEX.players.find((x) => x.key === key);
    return p ? p.short || p.name : key;
  };
  const decadeOf = (season) => Number(season.slice(0, 4)) - ((Number(season.slice(0, 4)) % 10)) + "s";

  const seasonsInShard = () => (DATA.shard() ? DATA.shard().seasons : []);

  function decades() {
    const set = new Set(INDEX.seasons.map(decadeOf));
    return ["all", ...[...set].sort()];
  }

  function rowsFor(season) {
    const entry = seasonsInShard().find((s) => s.season === season);
    return entry ? entry.rows.slice().sort((a, b) => b.chartedFga - a.chartedFga) : [];
  }

  function seasonOptions() {
    const list = INDEX.seasons.slice().sort().reverse();
    return compare.decade === "all" ? list : list.filter((s) => decadeOf(s) === compare.decade);
  }

  /* ---------- court + overlay ---------- */

  const PAD = 12, SCALE = 9.4, COURT_W = 50, COURT_D = 47;
  const VW = COURT_W * SCALE + PAD * 2;
  const VH = COURT_D * SCALE + PAD * 2;
  const fx = (x) => PAD + x * SCALE;
  const fy = (y) => PAD + (COURT_D - y) * SCALE;

  function drawCompare() {
    const host = document.getElementById("compareChart");
    if (!host) return;
    [...host.querySelectorAll("svg")].forEach((n) => n.remove());

    if (!compare.picks.length) {
      host.innerHTML = '<div class="hint">Pick a season, then add up to three player-seasons.</div>';
      return;
    }
    host.innerHTML = "";

    const svg = el("svg", {
      viewBox: "0 0 " + VW + " " + VH,
      role: "img",
      "aria-label": "Overlaid shot charts for " + compare.picks.length + " player-seasons",
    });
    svg.appendChild(S.courtBase());

    compare.picks.forEach((pick, i) => {
      const data = DATA.seasonData(pick.key, pick.season);
      if (!data) return;
      const color = COLORS[i % COLORS.length];
      const layer = el("g", { "data-key": pick.key, "data-season": pick.season });
      for (const game of data.games) {
        for (const shot of game[S.G.SHOTS]) {
          layer.appendChild(
            el("circle", {
              cx: fx(shot[0]).toFixed(1),
              cy: fy(Math.max(shot[1], 0.5)).toFixed(1),
              r: 2.1,
              fill: color,
              "fill-opacity": shot[S.SH.MADE] ? 0.5 : 0.16,
            })
          );
        }
      }
      svg.appendChild(layer);
    });

    host.appendChild(svg);
  }

  /* ---------- metrics ---------- */

  const METRICS = [
    ["GP", (a) => a.gp],
    ["FGA / g", (a) => (a.gp ? a.chartedFga / a.gp : 0), (v) => v.toFixed(1)],
    ["FG %", (a) => a.fgPct, (v) => pct(v)],
    ["eFG %", (a) => a.efg, (v) => pct(v)],
    ["3PA rate", (a) => a.threeRate, (v) => pct0(v)],
    ["Paint rate", (a) => a.paintRate, (v) => pct0(v)],
    ["Mid rate", (a) => a.midRate, (v) => pct0(v)],
    ["Avg distance", (a) => a.avgDist, (v) => v.toFixed(1) + " ft"],
  ];

  function renderTable() {
    const table = document.getElementById("compareTable");
    if (!table) return;
    if (!compare.picks.length) {
      table.innerHTML = "";
      return;
    }
    const aggs = compare.picks.map((p) => {
      const d = DATA.seasonData(p.key, p.season);
      return d ? d.agg : null;
    });
    const head =
      "<thead><tr><th></th>" +
      compare.picks
        .map(
          (p, i) =>
            '<th><i class="dot" style="background:' + COLORS[i % COLORS.length] + '"></i>' +
            shortOf(p.key) + ' <span class="dim">' + p.season + "</span></th>"
        )
        .join("") +
      "</tr></thead>";
    const body =
      "<tbody>" +
      METRICS.map(([label, get, fmt]) => {
        const cells = aggs
          .map((a) => {
            if (!a) return '<td class="dim">–</td>';
            const v = get(a);
            return "<td><b>" + (fmt ? fmt(v) : v) + "</b></td>";
          })
          .join("");
        return "<tr><th>" + label + "</th>" + cells + "</tr>";
      }).join("") +
      "</tbody>";
    table.innerHTML = head + body;
  }

  /* ---------- chrome ---------- */

  function renderDecades() {
    const host = document.getElementById("compareDecades");
    if (!host) return;
    host.innerHTML =
      '<span class="lab">Decade</span>' +
      decades()
        .map(
          (d) =>
            '<button type="button" data-decade="' + d + '" aria-pressed="' + (d === compare.decade) + '">' +
            (d === "all" ? "All" : d) +
            "</button>"
        )
        .join("");
  }

  function renderSeasonSelect() {
    const select = document.getElementById("compareSeasonSelect");
    if (!select) return;
    const options = seasonOptions();
    if (!options.includes(compare.season)) compare.season = options[0] || null;
    select.innerHTML = options.map((s) => '<option value="' + s + '">' + s + "</option>").join("");
    if (compare.season) select.value = compare.season;
  }

  function renderPicker() {
    const host = document.getElementById("comparePickList");
    if (!host) return;
    if (!compare.season) {
      host.innerHTML = '<div class="hint">No charted seasons yet.</div>';
      return;
    }
    const rows = rowsFor(compare.season);
    if (!rows.length) {
      host.innerHTML = '<div class="hint">Nothing charted for ' + compare.season + " yet.</div>";
      return;
    }
    host.innerHTML = rows
      .map((r) => {
        const picked = compare.picks.some((p) => p.key === r.key && p.season === compare.season);
        const full = compare.picks.length >= MAX_PICKS;
        return (
          '<button type="button" class="pick" data-key="' + r.key + '"' +
          (picked ? ' data-picked="1"' : "") + (full && !picked ? " disabled" : "") + ">" +
          "<span>" + nameOf(r.key) + "</span>" +
          '<span class="meta">' + Math.round(r.chartedFga) + " FGA · " + pct0(r.threeRate) + " 3PA</span>" +
          "</button>"
        );
      })
      .join("");
  }

  function renderChips() {
    const host = document.getElementById("compareChips");
    if (!host) return;
    host.innerHTML = compare.picks.length
      ? compare.picks
          .map(
            (p, i) =>
              '<button type="button" class="chip" data-i="' + i + '">' +
              '<i class="dot" style="background:' + COLORS[i % COLORS.length] + '"></i>' +
              nameOf(p.key) + ' <span class="dim">' + p.season + "</span> ×</button>"
          )
          .join("")
      : '<span class="hint">Nothing selected. A player against themselves in another season works too.</span>';
    const hint = document.getElementById("compareHint");
    if (hint) {
      hint.textContent = compare.picks.length
        ? compare.picks.map((p) => shortOf(p.key) + " " + p.season).join(" vs ")
        : "Overlaid shot charts and season metrics";
    }
  }

  function renderAll() {
    renderDecades();
    renderSeasonSelect();
    renderPicker();
    renderChips();
    renderTable();
    drawCompare();
  }
  S.renderCompare = renderAll;

  /* ---------- loading ---------- */

  async function ensurePicked() {
    await Promise.all(compare.picks.map((p) => DATA.loadSeason(p.key, p.season).catch(() => null)));
    renderTable();
    drawCompare();
    renderPicker();
  }

  function addPick(key) {
    if (!compare.season) return;
    if (compare.picks.length >= MAX_PICKS) return;
    if (compare.picks.some((p) => p.key === key && p.season === compare.season)) return;
    compare.picks.push({ key, season: compare.season });
    renderChips();
    renderPicker();
    ensurePicked();
  }

  /* ---------- init ---------- */

  async function init() {
    try {
      await DATA.loadShard();
    } catch (e) {
      const host = document.getElementById("comparePickList");
      if (host) host.innerHTML = '<div class="hint">Season summary failed to load.</div>';
      return;
    }
    renderAll();
  }

  document.addEventListener("click", (e) => {
    const decadeBtn = e.target.closest("#compareDecades button");
    if (decadeBtn) {
      compare.decade = decadeBtn.dataset.decade;
      renderDecades();
      renderSeasonSelect();
      renderPicker();
      return;
    }
    const pick = e.target.closest("#comparePickList .pick");
    if (pick) {
      addPick(pick.dataset.key);
      return;
    }
    const chip = e.target.closest("#compareChips .chip");
    if (chip) {
      compare.picks.splice(Number(chip.dataset.i), 1);
      renderChips();
      renderPicker();
      renderTable();
      drawCompare();
    }
  });

  document.addEventListener("change", (e) => {
    if (e.target.id === "compareSeasonSelect") {
      compare.season = e.target.value;
      renderPicker();
    }
  });

  S.initCompare = init;
  init();
})(window.SHOTAPP);
