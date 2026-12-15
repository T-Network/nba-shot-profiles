// Career mode: one player's whole record on one page.
//
// It wraps the season renderers instead of branching inside them, so the season
// path stays as it was and this file is the only place that knows about career
// payloads. It must load after js/views.js and before js/boot.js: boot takes its
// references from window.SHOTAPP at load time, so it must see the wrapped ones.
//
// Data shape (written by scripts/build-index.mjs): totals, zone and style sums,
// one row per season, and shots binned to a 2 ft grid for the heat map.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";

  const base = {
    header: S.renderHeader,
    kpis: S.renderKpis,
    chart: S.renderChart,
    log: S.renderLog,
    diet: S.renderDiet,
  };

  // The same court geometry as js/core.js. Duplicated deliberately: it keeps the
  // career module from needing new exports out of the season path.
  const PAD = 12, SCALE = 10, COURT_D = 47;
  const VW = 50 * SCALE + PAD * 2;
  const VH = COURT_D * SCALE + PAD * 2;
  const fx = (x) => PAD + x * SCALE;
  const fy = (y) => PAD + (COURT_D - y) * SCALE;

  const careerOf = () => (S.DATA && S.DATA.career ? S.DATA.career(S.state.player) : null);
  S.careerOf = careerOf;

  const tip = () => document.getElementById("tip");
  const clearChart = () => {
    const host = document.getElementById("chartHost");
    [...host.querySelectorAll("svg")].forEach((n) => n.remove());
  };

  function statsForCareer(c) {
    if (!c) return null;
    return {
      label: c.first + " to " + c.last + " · " + c.seasons.length + " seasons",
      gp: c.gp,
      mpg: c.gp ? c.min / c.gp : 0,
      ppg: c.gp ? c.pts / c.gp : 0,
      fga: c.chartedFga,
      fgapg: c.gp ? c.chartedFga / c.gp : 0,
      fg: c.efg,
      fgPct: c.fgPct,
      threeRate: c.threeRate,
      paintRate: c.paintRate,
      avgDist: c.avgDist,
      charted: c.chartedFga,
      official: c.fga,
    };
  }
  S.statsForCareer = statsForCareer;

  /* ---------- KPIs ---------- */

  function renderCareerKpis() {
    const host = document.getElementById("kpiStrip");
    const s = statsForCareer(careerOf());
    if (!s) { host.innerHTML = '<div class="hint">Career data not loaded.</div>'; return; }

    const cells = [
      [s.gp, "games"],
      [s.mpg.toFixed(1), "min / g"],
      [s.ppg.toFixed(1), "pts / g"],
      [s.fgapg.toFixed(1), "FGA / g"],
      [S.pct(s.fgPct), "FG %"],
      [S.pct0(s.threeRate), "3PA rate"],
      [S.pct(s.fg), "eFG %"],
      [s.avgDist.toFixed(1) + "<small> ft</small>", "avg shot"],
      [S.pct0(s.paintRate), "paint rate"],
      [s.charted + "<small> / " + s.official + "</small>", "charted / official"],
    ];
    host.innerHTML =
      '<div class="kpi" style="flex:1 1 100%;margin-bottom:4px"><div class="k">Career</div>' +
      '<div style="font-size:13.5px;font-weight:650">' + s.label + "</div></div>" +
      cells.map(([v, k]) => '<div class="kpi"><div class="v">' + v + '</div><div class="k">' + k + "</div></div>").join("");
  }

  /* ---------- heat map ---------- */

  // Same zone rules as scripts/lib.mjs zoneOf; a fallback for an unloaded season.
  function zoneAt(x, y) {
    const dx = Math.abs(x - 25);
    const geom = Math.hypot(x - 25, y);
    const corner = y <= 13 && dx >= 21.5;
    if (corner || geom >= 23.75) return corner ? 3 : 4;
    return geom < 8 ? 0 : geom < 16 ? 1 : 2;
  }

  // A bin can straddle a zone line, so each bin takes the zone most of its shots
  // had at build time. Counts come from the season files already loaded, so the
  // label matches the shot diet.
  function binZoneIndex(c, g) {
    const counts = new Uint32Array(g.w * g.h * 5);
    for (const season of c.seasons) {
      const d = S.DATA && S.DATA.seasonData ? S.DATA.seasonData(c.key, season) : null;
      if (!d) continue;
      for (const game of d.games || []) {
        for (const s of game[S.G.SHOTS] || []) {
          const x = s[S.SH.X], y = s[S.SH.Y];
          if (!(x >= 0 && x < 50 && y >= 0 && y < 47)) continue;
          const bx = Math.min(g.w - 1, Math.floor(x / g.ft));
          const by = Math.min(g.h - 1, Math.floor(y / g.ft));
          counts[(by * g.w + bx) * 5 + s[S.SH.ZONE]]++;
        }
      }
    }
    const out = new Int8Array(g.w * g.h);
    for (let i = 0; i < out.length; i++) {
      let best = -1, top = 0;
      for (let z = 0; z < 5; z++) {
        const v = counts[i * 5 + z];
        if (v > top) { top = v; best = z; }
      }
      out[i] = best >= 0 ? best : zoneAt(((i % g.w) + 0.5) * g.ft, (Math.floor(i / g.w) + 0.5) * g.ft);
    }
    return out;
  }

  // One rectangle per 2 ft bin, not one circle per shot: a 20-season career is
  // ~20,000 attempts, which is unreadable and slow as dots.
  function drawHeat(c) {
    clearChart();
    const host = document.getElementById("chartHost");
    const g = c.grid;
    const binZone = binZoneIndex(c, g);

    const svg = S.el("svg", { viewBox: "0 0 " + VW + " " + VH, role: "img",
      "aria-label": "Career shot heat map, " + c.chartedFga + " attempts over " + c.seasons.length + " seasons" });
    svg.appendChild(S.courtBase());

    const max = Math.max(1, ...g.att);
    const layer = S.el("g", {});
    for (let by = 0; by < g.h; by++) {
      for (let bx = 0; bx < g.w; bx++) {
        const i = by * g.w + bx;
        const n = g.att[i];
        if (!n) continue;
        const zone = S.ZONES[binZone[i]];
        const a = 0.05 + 0.85 * Math.pow(n / max, 0.5);
        const hh = Math.min(g.ft, COURT_D - by * g.ft);
        const shade = "rgba(255,138,76," + a.toFixed(3) + ")";
        layer.appendChild(S.el("rect", {
          class: "heat",
          "data-bx": bx, "data-by": by, "data-n": n, "data-m": g.made[i],
          x: fx(bx * g.ft).toFixed(1),
          y: fy(by * g.ft + hh).toFixed(1),
          width: (g.ft * SCALE - 0.6).toFixed(1),
          height: (hh * SCALE - 0.6).toFixed(1),
          fill: shade,
        }, [
          S.el("title", {}, [document.createTextNode(
            zone + " · " + n + " attempts, " + g.made[i] + " made (" + (100 * (g.made[i] / n)).toFixed(1) + "%) in this 2 ft bin"
          )]),
        ]));
      }
    }
    svg.appendChild(layer);

    const t = tip();
    svg.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const px = ((e.clientX - rect.left) * VW) / rect.width;
      const py = ((e.clientY - rect.top) * VH) / rect.height;
      const bx = Math.floor((px - PAD) / SCALE / g.ft);
      const by = Math.floor((COURT_D - (py - PAD) / SCALE) / g.ft);
      if (bx < 0 || by < 0 || bx >= g.w || by >= g.h) { t.style.opacity = 0; return; }
      const n = g.att[by * g.w + bx];
      if (!n) { t.style.opacity = 0; return; }
      const m = g.made[by * g.w + bx];
      const zone = S.ZONES[binZone[by * g.w + bx]];
      t.innerHTML = "<b>" + n + "</b> attempts · " + m + " made (" +
        (100 * (m / n)).toFixed(1) + "%)<br><b>" + zone + "</b> · " +
        bx * g.ft + "–" + (bx * g.ft + g.ft) + " ft across";
      const box = host.getBoundingClientRect();
      t.style.left = (e.clientX - box.left) + "px";
      t.style.top = (e.clientY - box.top) + "px";
      t.style.opacity = 1;
    });
    svg.addEventListener("mouseleave", () => (t.style.opacity = 0));
    host.appendChild(svg);

    document.getElementById("chartLegend").innerHTML =
      '<span><i class="dot" style="background:rgba(255,138,76,.85)"></i>most attempts</span>' +
      '<span><i class="dot" style="background:rgba(255,138,76,.2)"></i>fewest</span>' +
      '<span style="margin-left:auto">career heat · 2&nbsp;ft bins · hover a bin</span>';
  }

  function renderCareerChart() {
    const title = document.getElementById("chartTitle");
    const splits = document.getElementById("chartSplits");
    document.getElementById("colorToggle").style.display = "none";
    document.getElementById("clearGame").disabled = true;

    const c = careerOf();
    if (!c) {
      title.textContent = "Career — not loaded";
      splits.textContent = "data/career/" + S.state.player + ".js";
      clearChart();
      return;
    }
    title.innerHTML = "Career <small>· " + c.first + " to " + c.last + " · " + c.seasons.length + " seasons</small>";
    splits.textContent = c.gp + " games · " + c.chartedFgm + "-" + c.chartedFga + " charted FG · " +
      c.skipped + " without coordinates · " + (c.grid.offGrid || 0) + " outside the half-court box";
    drawHeat(c);
  }

  /* ---------- log ---------- */

  // In career mode the log lists seasons, not games: 1,500 rows is not a log, and
  // clicking a season is the action a reader actually wants.
  function renderCareerLog() {
    const table = document.getElementById("gameLog");
    const count = document.getElementById("logCount");
    const c = careerOf();
    if (!c) { table.innerHTML = ""; count.textContent = ""; return; }

    count.textContent = "· " + c.seasons.length + " seasons";
    const head = "<thead><tr><th>Season</th><th>Team</th><th>GP</th><th>Pts</th><th>FG%</th><th>3PA</th><th>Att</th><th>Ft</th></tr></thead>";
    const rows = c.rows
      .slice()
      .reverse()
      .map((r) =>
        '<tr class="g" data-season="' + r.season + '" tabindex="0">' +
        "<td>" + r.season + "</td>" +
        '<td><span class="opp">' + (r.team || "?") + "</span></td>" +
        "<td>" + r.gp + "</td>" +
        "<td><b>" + r.pts + "</b></td>" +
        "<td>" + S.pct(r.fgPct) + "</td>" +
        "<td>" + S.pct0(r.threeRate) + "</td>" +
        "<td>" + r.chartedFga + "</td>" +
        "<td>" + r.avgDist.toFixed(1) + "</td>" +
        "</tr>"
      )
      .join("");
    table.innerHTML = head + "<tbody>" + rows + "</tbody>";
  }

  /* ---------- diet ---------- */

  function renderCareerDiet() {
    const host = document.getElementById("diet");
    const c = careerOf();
    const rows = S.seasonsOf()
      .map((s) => ({ season: s.season, agg: S.aggOf(s.season) }))
      .filter((r) => r.agg && r.agg.chartedFga);
    if (!c || !rows.length) { host.innerHTML = '<div class="hint">No data.</div>'; return; }

    const share = (agg, z) => (agg.chartedFga ? agg.zones[z][0] / agg.chartedFga : 0);
    const careerShare = (z) => (c.chartedFga ? c.zones[z][0] / c.chartedFga : 0);
    const max = Math.max(0.01, ...S.ZONES.map(careerShare),
      ...rows.flatMap((r) => S.ZONES.map((z) => share(r.agg, z))));

    const bar = (label, value, colour, att, made, z) =>
      '<div class="bar-line" title="' + label + " " + z + ": " + made + "-" + att +
      " (" + S.pct0(value) + ' of attempts)">' +
      '<span class="tag">' + label + "&nbsp;" + att.toLocaleString() + "</span>" +
      '<span class="fill" style="width:' + ((value / max) * 100).toFixed(1) + "%;background:" + colour + '"></span></div>';

    host.innerHTML = S.ZONES.map((z) =>
      '<div class="row"><div class="head"><span class="z">' + z +
      '</span><span class="seq">career <b>' + S.pct0(careerShare(z)) + "</b> of attempts</span></div>" +
      '<div class="bars">' +
      bar("career", careerShare(z), "#e8eef7", c.zones[z][0], c.zones[z][1], z) +
      rows.map((r) => bar(r.season.slice(2), share(r.agg, z), S.seasonColor(r.season),
        r.agg.zones[z][0], r.agg.zones[z][1], z)).join("") +
      "</div></div>"
    ).join("");
  }

  /* ---------- wrappers ---------- */

  S.renderHeader = function () {
    base.header();
    const pills = document.getElementById("seasonPills");
    if (!pills) return;
    // views.js marks the current season pressed; in career mode no season is
    // selected, so clearing those keeps one pressed pill, not two.
    if (S.state.career) {
      [...pills.querySelectorAll('button[data-season]:not([data-season="career"])')]
        .forEach((n) => n.setAttribute("aria-pressed", "false"));
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "career-pill";
    b.dataset.season = "career";
    b.setAttribute("aria-pressed", String(!!S.state.career));
    b.innerHTML = 'Career<span class="n">' + S.seasonsOf().length + " seasons</span>";
    const lab = pills.querySelector(".lab");
    if (lab && lab.nextSibling) pills.insertBefore(b, lab.nextSibling);
    else pills.appendChild(b);
  };

  S.renderKpis = function () {
    if (S.state.career) return renderCareerKpis();
    return base.kpis();
  };

  S.renderChart = function () {
    if (!S.state.career) {
      document.getElementById("colorToggle").style.display = "";
      return base.chart();
    }
    return renderCareerChart();
  };

  S.renderLog = function () {
    if (S.state.career) return renderCareerLog();
    return base.log();
  };

  S.renderDiet = function () {
    if (S.state.career) return renderCareerDiet();
    return base.diet();
  };

  // Season rows in the career log must be reachable without a mouse.
  document.getElementById("gameLog").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const tr = e.target.closest("tr.g[data-season]");
    if (!tr) return;
    e.preventDefault();
    S.state.career = false;
    S.state.season = tr.dataset.season;
    S.state.game = null;
    S.renderHeader();
    S.renderKpis();
    S.renderChart();
    S.renderLog();
    S.renderDiet();
  });
})(window.SHOTAPP);
