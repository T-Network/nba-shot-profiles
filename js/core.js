// Core: constants, state, data access, the court, shot chart, KPIs, game log.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";
  const INDEX = window.SHOT_INDEX;
  if (!INDEX) {
    document.body.innerHTML =
      '<div class="wrap"><p>Shot data failed to load (data/index.js).</p></div>';
    return;
  }

  const ZONES = INDEX.zones;
  const STYLES = INDEX.styles;
  const SEASONS = INDEX.seasons;

  // Pinned tabs are a starting point, not a roster: keep the players the page has
  // always opened with when the index has them, and otherwise take the top of the
  // index so the page works for a 27-player or a 107-player roster.
  const PREFERRED_PINS = ["anthony-edwards", "luka-doncic", "shai-gilgeous-alexander"];
  const PINNED = (() => {
    const keys = PREFERRED_PINS.filter((k) => INDEX.players.some((p) => p.key === k));
    for (const p of INDEX.players) {
      if (keys.length >= 3) break;
      if (!keys.includes(p.key)) keys.push(p.key);
    }
    return keys;
  })();

  // Eight seasons need more hues than the three the page started with. Oldest is
  // cool, newest warm, so the sequence reads in one direction everywhere.
  const RAMP = [
    "#6d7ff0", "#6c9dff", "#4fb8e8", "#46c9b4",
    "#7ed957", "#ffd166", "#ffa63d", "#ff7a59",
  ];
  const ZONE_COLORS = {
    Paint: "#ff8a4c",
    "Short mid": "#ffd166",
    "Long mid": "#7ee2b8",
    "Corner 3": "#6c9dff",
    "Above break 3": "#b388ff",
  };
  const seasonColor = (label) => RAMP[Math.max(0, SEASONS.indexOf(label)) % RAMP.length];

  // Game tuple order, as written by scripts/build-data.mjs.
  const G = { DATE: 0, OPP: 1, HOME: 2, RES: 3, SCORE: 4, MIN: 5, PTS: 6,
    FGM: 7, FGA: 8, TPM: 9, TPA: 10, FTM: 11, FTA: 12, SHOTS: 13 };
  // Shot tuple order.
  const SH = { X: 0, Y: 1, MADE: 2, ZONE: 3, STYLE: 4, PERIOD: 5, DIST: 6 };

  const state = {
    player: PINNED[0] || INDEX.players[0].key,
    season: null,
    game: null,
    colorMode: "make",
    dim: "zone",
    metric: "threeRate",
    token: 0,
  };

  const el = (tag, attrs, kids) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    (kids || []).forEach((c) => n.appendChild(c));
    return n;
  };
  const txt = (s) => document.createTextNode(s);
  const pct = (v) => (v * 100).toFixed(1) + "%";
  const pct0 = (v) => Math.round(v * 100) + "%";
  const numCls = (v) => (v >= 0 ? "up" : "down");

  const player = () => INDEX.players.find((p) => p.key === state.player) || INDEX.players[0];
  const seasonsOf = (p) => (p || player()).seasons.slice().sort((a, b) => a.season.localeCompare(b.season));
  const seasonMeta = (label) => seasonsOf().find((s) => s.season === label) || null;
  const seasonData = (label) => {
    const d = window.SHOTS && window.SHOTS[state.player + "|" + label];
    return d && d.games && d.games.length ? d : null;
  };
  const aggOf = (label) => {
    const d = seasonData(label);
    return d ? d.agg : null;
  };
  const nameOf = (g) => (g[G.HOME] ? "vs " : "at ") + (g[G.OPP] || "?");

  /* ---------- season loading ---------- */

  // Loading lives in js/data.js so switching to a query backend later is one file.
  const loadSeason = (playerKey, label) => S.DATA.loadSeason(playerKey, label);

  /* ---------- court ---------- */

  const PAD = 12, SCALE = 10, COURT_W = 50, COURT_D = 47;
  const VW = COURT_W * SCALE + PAD * 2;
  const VH = COURT_D * SCALE + PAD * 2;
  const fx = (x) => PAD + x * SCALE;
  const fy = (y) => PAD + (COURT_D - y) * SCALE;

  function arcPoints(cx, cy, r, from, to, steps) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = from + ((to - from) * i) / steps;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }
  function polyline(pts, attrs) {
    return el("polyline", Object.assign({
      points: pts.map(([x, y]) => fx(x).toFixed(1) + "," + fy(y).toFixed(1)).join(" "),
      fill: "none",
    }, attrs));
  }
  function courtBase() {
    const g = el("g", {});
    g.appendChild(el("rect", { x: fx(0), y: fy(COURT_D), width: COURT_W * SCALE, height: COURT_D * SCALE, fill: "#0d1623" }));
    g.appendChild(el("rect", { x: fx(0), y: fy(COURT_D), width: COURT_W * SCALE, height: COURT_D * SCALE, fill: "none", stroke: "#2a3a52", "stroke-width": 1.5 }));
    g.appendChild(el("rect", { x: fx(17), y: fy(19), width: 16 * SCALE, height: 19 * SCALE, fill: "rgba(108,157,255,.055)", stroke: "#2a3a52", "stroke-width": 1.2 }));
    g.appendChild(el("circle", { cx: fx(25), cy: fy(19), r: 6 * SCALE, fill: "none", stroke: "#2a3a52", "stroke-width": 1.2, "stroke-dasharray": "4 4" }));
    g.appendChild(polyline(arcPoints(25, 0, 4, 0, Math.PI, 40), { stroke: "#2a3a52", "stroke-width": 1.2 }));
    const R3 = 23.75, cornerAt = Math.acos(22 / R3);
    g.appendChild(polyline([[3, 0], [3, R3 * Math.sin(cornerAt)]], { stroke: "#3a4d69", "stroke-width": 1.6 }));
    g.appendChild(polyline([[47, 0], [47, R3 * Math.sin(cornerAt)]], { stroke: "#3a4d69", "stroke-width": 1.6 }));
    g.appendChild(polyline(arcPoints(25, 0, R3, cornerAt, Math.PI - cornerAt, 80), { stroke: "#3a4d69", "stroke-width": 1.6 }));
    g.appendChild(el("line", { x1: fx(22), y1: fy(0.6), x2: fx(28), y2: fy(0.6), stroke: "#4d6386", "stroke-width": 2 }));
    g.appendChild(el("circle", { cx: fx(25), cy: fy(0), r: 0.75 * SCALE, fill: "none", stroke: "#ff9f43", "stroke-width": 1.8 }));
    return g;
  }

  /* ---------- shot chart ---------- */

  const tip = () => document.getElementById("tip");

  function drawChart(shots, game) {
    const host = document.getElementById("chartHost");
    [...host.querySelectorAll("svg")].forEach((s) => s.remove());

    const svg = el("svg", { viewBox: "0 0 " + VW + " " + VH, role: "img",
      "aria-label": "Shot chart, " + shots.length + " attempts" });
    svg.appendChild(courtBase());

    const n = shots.length;
    const r = n > 1200 ? 2.2 : n > 900 ? 2.5 : n > 300 ? 3.1 : n > 60 ? 4.0 : 5.4;
    const layer = el("g", {});
    const points = [];
    const byZone = state.colorMode === "zone";

    const ordered = shots.slice().sort((a, b) => a[SH.MADE] - b[SH.MADE]);
    for (const s of ordered) {
      const cx = fx(s[SH.X]);
      const cy = fy(Math.max(s[SH.Y], 0.5));
      const made = s[SH.MADE] === 1;
      const fill = byZone ? ZONE_COLORS[ZONES[s[SH.ZONE]]] || "#888" : made ? "rgba(53,211,153,.85)" : "rgba(255,95,109,.30)";
      layer.appendChild(el("circle", {
        class: "shot",
        cx: cx.toFixed(1), cy: cy.toFixed(1), r: byZone ? r : made ? r * 1.15 : r,
        fill,
        stroke: byZone ? "rgba(0,0,0,.35)" : made ? "none" : "rgba(255,95,109,.85)",
        "stroke-width": 0.7,
      }));
      points.push({ cx, cy, s });
    }
    svg.appendChild(layer);

    const t = tip();
    svg.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const px = ((e.clientX - rect.left) * VW) / rect.width;
      const py = ((e.clientY - rect.top) * VH) / rect.height;
      let best = null, bd = Math.max(10, r * 2.4);
      for (const p of points) {
        const d = Math.hypot(p.cx - px, p.cy - py);
        if (d < bd) { bd = d; best = p; }
      }
      if (!best) { t.style.opacity = 0; return; }
      const s = best.s;
      t.innerHTML =
        "<b>" + (s[SH.MADE] ? "Made" : "Missed") + "</b> " + (s[SH.ZONE] >= 3 ? "3" : "2") + " · " +
        s[SH.DIST].toFixed(1) + " ft<br>" + ZONES[s[SH.ZONE]] + " · " + STYLES[s[SH.STYLE]] +
        (game ? " · " + nameOf(game) + " " + game[G.DATE] : "");
      const box = host.getBoundingClientRect();
      t.style.left = (e.clientX - box.left) + "px";
      t.style.top = (e.clientY - box.top) + "px";
      t.style.opacity = 1;
    });
    svg.addEventListener("mouseleave", () => (t.style.opacity = 0));

    host.appendChild(svg);

    const legend = document.getElementById("chartLegend");
    legend.innerHTML = byZone
      ? ZONES.map((z) => '<span><i class="dot" style="background:' + ZONE_COLORS[z] + '"></i>' + z + "</span>").join("")
      : '<span><i class="dot" style="background:var(--make)"></i>Made</span>' +
        '<span><i class="dot" style="background:rgba(255,95,109,.5)"></i>Missed</span>' +
        '<span style="margin-left:auto">hoop at the bottom · half court to the top</span>';
  }

  /* ---------- season stats ---------- */

  function statsForSeason(agg) {
    if (!agg) return null;
    return {
      label: agg.season + " season" + (agg.team ? " · " + agg.team : ""),
      gp: agg.gp,
      mpg: agg.gp ? agg.min / agg.gp : 0,
      ppg: agg.gp ? agg.pts / agg.gp : 0,
      fga: agg.chartedFga,
      fgapg: agg.gp ? agg.chartedFga / agg.gp : 0,
      fg: agg.efg,
      fgPct: agg.fgPct,
      threeRate: agg.threeRate,
      paintRate: agg.paintRate,
      avgDist: agg.avgDist,
      charted: agg.chartedFga,
      official: agg.fga,
    };
  }

  function statsForGame(g) {
    const shots = g[G.SHOTS];
    const fga = shots.length || 1;
    const fgm = shots.filter((s) => s[SH.MADE]).length;
    const tpa = shots.filter((s) => s[SH.ZONE] >= 3).length;
    const tpm = shots.filter((s) => s[SH.ZONE] >= 3 && s[SH.MADE]).length;
    const distSum = shots.reduce((a, s) => a + s[SH.DIST], 0);
    return {
      label: g[G.DATE] + " " + nameOf(g),
      gp: 1,
      mpg: g[G.MIN],
      ppg: g[G.PTS],
      fga: shots.length,
      fgapg: shots.length,
      fg: fga ? (fgm + 0.5 * tpm) / fga : 0,
      fgPct: g[G.FGA] ? g[G.FGM] / g[G.FGA] : 0,
      threeRate: fga ? tpa / fga : 0,
      paintRate: fga ? shots.filter((s) => s[SH.ZONE] === 0).length / fga : 0,
      avgDist: fga ? distSum / fga : 0,
      charted: shots.length,
      official: g[G.FGA],
    };
  }

  function renderKpis() {
    const host = document.getElementById("kpiStrip");
    const d = seasonData(state.season);
    const games = d ? d.games : [];
    const g = state.game != null ? games[state.game] : null;
    const s = g ? statsForGame(g) : statsForSeason(d ? d.agg : null);
    if (!s) { host.innerHTML = '<div class="hint">No data for this season.</div>'; return; }

    const cells = [
      [s.gp, g ? "game" : "games"],
      [s.mpg.toFixed(1), "min / g"],
      [s.ppg.toFixed(1), "pts / g"],
      [s.fgapg.toFixed(1), "FGA / g"],
      [pct(s.fgPct), "FG %"],
      [pct0(s.threeRate), "3PA rate"],
      [pct(s.fg), "eFG %"],
      [s.avgDist.toFixed(1) + "<small> ft</small>", "avg shot"],
      [pct0(s.paintRate), "paint rate"],
      [s.charted + "<small> / " + s.official + "</small>", "charted / official"],
    ];
    host.innerHTML =
      '<div class="kpi" style="flex:1 1 100%;margin-bottom:4px"><div class="k">' +
      (g ? "Selected game" : "Season") + '</div><div style="font-size:13.5px;font-weight:650">' +
      s.label + "</div></div>" +
      cells.map(([v, k]) => '<div class="kpi"><div class="v">' + v + '</div><div class="k">' + k + "</div></div>").join("");
  }

  /* ---------- chart + log ---------- */

  function renderChart() {
    const d = seasonData(state.season);
    const title = document.getElementById("chartTitle");
    const splits = document.getElementById("chartSplits");

    if (!d) {
      title.textContent = state.season + " — not loaded";
      splits.textContent = "data/" + state.player + "-" + state.season + ".js";
      const host = document.getElementById("chartHost");
      [...host.querySelectorAll("svg")].forEach((s) => s.remove());
      return;
    }

    const games = d.games;
    const game = state.game != null ? games[state.game] : null;
    const shots = game ? game[G.SHOTS] : games.flatMap((x) => x[G.SHOTS]);

    if (game) {
      const fga = shots.length, fgm = shots.filter((s) => s[SH.MADE]).length;
      const tpa = shots.filter((s) => s[SH.ZONE] >= 3).length;
      const tpm = shots.filter((s) => s[SH.ZONE] >= 3 && s[SH.MADE]).length;
      title.innerHTML = '<span style="color:' + seasonColor(state.season) + '">' + nameOf(game) + "</span> " +
        "<small>" + game[G.DATE] + " · " + (game[G.SCORE] || "") + "</small>";
      splits.textContent = fgm + "-" + fga + " charted FG · " + tpm + "-" + tpa + " 3P · " +
        (game[G.FGM] + "-" + game[G.FGA]) + " official";
    } else {
      title.innerHTML = state.season + " season <small>· " + games.length + " games</small>";
      const fgm = shots.filter((s) => s[SH.MADE]).length;
      const tpa = shots.filter((s) => s[SH.ZONE] >= 3).length;
      const tpm = shots.filter((s) => s[SH.ZONE] >= 3 && s[SH.MADE]).length;
      splits.textContent = fgm + "-" + shots.length + " charted FG · " + tpm + "-" + tpa + " 3P · hover any dot";
    }
    drawChart(shots, game);
    document.getElementById("clearGame").disabled = !game;
  }

  function renderLog() {
    const table = document.getElementById("gameLog");
    const d = seasonData(state.season);
    const count = document.getElementById("logCount");
    if (!d) {
      table.innerHTML = "";
      count.textContent = "";
      return;
    }
    const games = d.games;
    count.textContent = "· " + games.length + " games";
    const head =
      "<thead><tr><th>Date</th><th>Opp</th><th>W/L</th><th>Min</th><th>Pts</th><th>FG</th><th>3P</th><th>Att</th></tr></thead>";
    const rows = games
      .map((g, i) => {
        const res = g[G.RES] === "W" ? '<span class="w">W</span>' : g[G.RES] === "L" ? '<span class="l">L</span>' : "–";
        return (
          '<tr class="g" data-i="' + i + '" aria-selected="' + (state.game === i) + '">' +
          "<td>" + g[G.DATE].slice(5) + "</td>" +
          '<td><span class="at">' + (g[G.HOME] ? "vs" : "at") + '</span><span class="opp">' + (g[G.OPP] || "?") + "</span></td>" +
          "<td>" + res + "</td>" +
          "<td>" + g[G.MIN] + "</td>" +
          "<td><b>" + g[G.PTS] + "</b></td>" +
          "<td>" + g[G.FGM] + "-" + g[G.FGA] + "</td>" +
          "<td>" + g[G.TPM] + "-" + g[G.TPA] + "</td>" +
          "<td>" + g[G.SHOTS].length + "</td>" +
          "</tr>"
        );
      })
      .join("");
    table.innerHTML = head + "<tbody>" + rows + "</tbody>";
  }

  Object.assign(S, { INDEX, ZONES, STYLES, SEASONS, PINNED, RAMP, ZONE_COLORS, seasonColor, G, SH, state, el, txt, pct, pct0, numCls, player, seasonsOf, seasonMeta, seasonData, aggOf, nameOf, loadSeason, drawChart, renderKpis, renderChart, renderLog, courtBase, DATA: S.DATA });
})(window.SHOTAPP);
