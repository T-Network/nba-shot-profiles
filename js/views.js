// Views: shot diet, radar, season trend, findings, header/picker, footer.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";
  const { INDEX, ZONES, STYLES, SEASONS, PINNED, RAMP, ZONE_COLORS, seasonColor, G, SH, state, el, txt, pct, pct0, numCls, player, seasonsOf, seasonMeta, seasonData, aggOf, nameOf, loadSeason, drawChart, renderKpis, renderChart, renderLog } = S;

  /* ---------- diet ---------- */

  function metaOfSeason(label) {
    return seasonMeta(label);
  }

  function renderDiet() {
    const host = document.getElementById("diet");
    const rows = seasonsOf().map((s) => ({ s, agg: aggOf(s.season) })).filter((x) => x.agg && x.agg.chartedFga);
    if (!rows.length) { host.innerHTML = '<div class="hint">No data.</div>'; return; }

    const share = (agg, z) => (agg.chartedFga ? agg.zones[z][0] / agg.chartedFga : 0);
    const maxShare = Math.max(0.01, ...ZONES.flatMap((z) => rows.map((r) => share(r.agg, z))));

    host.innerHTML = ZONES.map((z) => {
      const seq = rows
        .map((r) => '<b style="color:' + seasonColor(r.s.season) + '">' + pct0(share(r.agg, z)) + "</b>")
        .join(" → ");
      const bars = rows
        .map((r) => {
          const att = r.agg.zones[z][0], made = r.agg.zones[z][1];
          const w = (share(r.agg, z) / maxShare) * 100;
          return (
            '<div class="bar-line" title="' + r.s.season + " " + z + ": " + made + "-" + att +
            " (" + pct0(share(r.agg, z)) + ' of attempts)">' +
            '<span class="tag">' + r.s.season.slice(2) + "&nbsp;" + made + "-" + att + "</span>" +
            '<span class="fill" style="width:' + w.toFixed(1) + "%;background:" + seasonColor(r.s.season) + '"></span>' +
            "</div>"
          );
        })
        .join("");
      return '<div class="row"><div class="head"><span class="z">' + z +
        '</span><span class="seq">' + seq + ' <span style="color:#55637a">of attempts</span></span></div>' +
        '<div class="bars">' + bars + "</div></div>";
    }).join("");
  }

  /* ---------- radar ---------- */

  const RADAR = { cx: 220, cy: 196, r: 118 };

  function radarAxes(aggs) {
    if (state.dim === "zone") return ZONES.slice();
    const totals = {};
    aggs.forEach((a) => Object.keys(a.styles).forEach((k) => (totals[k] = (totals[k] || 0) + a.styles[k][0])));
    return Object.keys(totals)
      .filter((k) => totals[k] > 0)
      .sort((a, b) => totals[b] - totals[a])
      .slice(0, 7);
  }

  function renderRadar() {
    const svg = document.getElementById("radar");
    svg.innerHTML = "";
    const series = seasonsOf().map((s) => ({ s, agg: aggOf(s.season) })).filter((x) => x.agg && x.agg.chartedFga);
    if (!series.length) return;

    const axes = radarAxes(series.map((x) => x.agg));
    const n = axes.length || 1;
    const lines = series.map((x) => {
      const src = state.dim === "zone" ? x.agg.zones : x.agg.styles;
      return {
        season: x.s.season,
        color: seasonColor(x.s.season),
        selected: x.s.season === state.season,
        values: axes.map((a) => (src[a] ? src[a][0] / x.agg.chartedFga : 0)),
      };
    });

    const max = Math.max(0.08, ...lines.flatMap((s) => s.values)) * 1.1;
    const pt = (i, v) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const rr = (v / max) * RADAR.r;
      return [RADAR.cx + rr * Math.cos(a), RADAR.cy + rr * Math.sin(a)];
    };

    [0.25, 0.5, 0.75, 1].forEach((f) => {
      svg.appendChild(el("polygon", {
        points: axes.map((_, i) => pt(i, max * f).map((v) => v.toFixed(1)).join(",")).join(" "),
        fill: "none", stroke: "#1e2a3d", "stroke-width": 1,
      }));
    });
    axes.forEach((ax, i) => {
      const [x, y] = pt(i, max);
      svg.appendChild(el("line", { x1: RADAR.cx, y1: RADAR.cy, x2: x.toFixed(1), y2: y.toFixed(1), stroke: "#1e2a3d", "stroke-width": 1 }));
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const lx = RADAR.cx + (RADAR.r + 26) * Math.cos(a);
      const ly = RADAR.cy + (RADAR.r + 26) * Math.sin(a);
      const anchor = Math.abs(Math.cos(a)) < 0.25 ? "middle" : Math.cos(a) > 0 ? "start" : "end";
      const t = el("text", { x: lx.toFixed(1), y: ly.toFixed(1), "text-anchor": anchor, class: "radar-axis" });
      t.appendChild(txt(ax));
      svg.appendChild(t);
    });

    // Oldest drawn first so the newest, and the selected season, sit on top.
    lines.forEach((s) => {
      const pts = s.values.map((v, i) => pt(i, v));
      svg.appendChild(el("polygon", {
        points: pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" "),
        fill: s.color,
        "fill-opacity": s.selected ? 0.18 : 0.05,
        stroke: s.color,
        "stroke-width": s.selected ? 2.6 : 1.3,
        "stroke-opacity": s.selected ? 1 : 0.75,
        "data-season": s.season,
      }));
      if (s.selected) {
        pts.forEach(([x, y], i) => {
          svg.appendChild(el("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 3.2, fill: s.color }, [
            el("title", {}, [txt(s.season + " · " + axes[i] + ": " + (s.values[i] * 100).toFixed(1) + "% of attempts")]),
          ]));
        });
      }
    });

    svg.appendChild(el("text", { x: 8, y: 14, class: "radar-tick" }, [
      txt("Max " + (max * 100).toFixed(0) + "% of attempts"),
    ]));

    document.getElementById("radarHint").textContent =
      state.dim === "zone" ? "Share of attempts by zone · selected season bold" : "Share of attempts by shot style · selected season bold";
    document.getElementById("radarLegend").innerHTML = lines
      .map((s) => '<span class="' + (s.selected ? "" : "off") + '"><i style="background:' + s.color + '"></i>' + s.season + "</span>")
      .join("");
  }

  /* ---------- trend ---------- */

  const METRICS = {
    threeRate: { label: "3PA rate", fmt: (v) => Math.round(v * 100) + "%", get: (g) => (g[G.FGA] ? g[G.TPA] / g[G.FGA] : 0) },
    paintRate: { label: "Paint rate", fmt: (v) => Math.round(v * 100) + "%", get: (g) => {
      const n = g[G.SHOTS].length || 1;
      return g[G.SHOTS].filter((s) => s[SH.ZONE] === 0).length / n;
    } },
    avgDist: { label: "Avg shot distance", fmt: (v) => v.toFixed(1) + " ft", get: (g) => {
      const n = g[G.SHOTS].length || 1;
      return g[G.SHOTS].reduce((a, s) => a + s[SH.DIST], 0) / n;
    } },
    pts: { label: "Points", fmt: (v) => Math.round(v), get: (g) => g[G.PTS] },
  };

  function rolling(vals, w) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (i >= w) sum -= vals[i - w];
      out.push(sum / Math.min(i + 1, w));
    }
    return out;
  }

  function renderTrend() {
    const svg = document.getElementById("trend");
    svg.innerHTML = "";
    const W = 900, H = 260, L = 46, R = 18, T = 14, B = 30;
    const m = METRICS[state.metric];

    const series = seasonsOf()
      .map((s) => ({ meta: s, data: seasonData(s.season) }))
      .filter((s) => s.data && s.data.games.length >= 2);
    if (!series.length) {
      document.getElementById("trendHint").textContent = "Needs at least two games in a season.";
      return;
    }

    const lines = series.map((s) => ({
      season: s.meta.season,
      color: seasonColor(s.meta.season),
      selected: s.meta.season === state.season,
      values: rolling(s.data.games.map(m.get), 5),
    }));
    const maxN = Math.max(...lines.map((l) => l.values.length));
    const all = lines.flatMap((l) => l.values);
    const lo = Math.min(...all), hi = Math.max(...all);
    const pad = (hi - lo) * 0.15 || 0.1;
    const yMin = state.metric === "pts" || state.metric === "avgDist" ? 0 : Math.max(0, lo - pad);
    const yMax = hi + pad;

    const X = (i) => L + (maxN <= 1 ? 0 : (i / (maxN - 1)) * (W - L - R));
    const Y = (v) => T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - T - B);

    for (let k = 0; k <= 3; k++) {
      const v = yMin + ((yMax - yMin) * k) / 3;
      svg.appendChild(el("line", { x1: L, y1: Y(v), x2: W - R, y2: Y(v), stroke: "#1b2637", "stroke-width": 1 }));
      const t = el("text", { x: L - 8, y: Y(v) + 3, "text-anchor": "end", class: "radar-tick" });
      t.appendChild(txt(m.fmt(v)));
      svg.appendChild(t);
    }
    [1, Math.round(maxN / 2), maxN].forEach((n) => {
      const t = el("text", { x: X(n - 1), y: H - 8, "text-anchor": "middle", class: "radar-tick" });
      t.appendChild(txt("G" + n));
      svg.appendChild(t);
    });

    lines.forEach((l) => {
      const d = l.values.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join(" ");
      svg.appendChild(el("path", {
        d, fill: "none", stroke: l.color, "stroke-width": l.selected ? 2.6 : 1.3,
        "stroke-opacity": l.selected ? 1 : 0.75, "stroke-linejoin": "round", "data-season": l.season,
      }));
      const last = l.values[l.values.length - 1];
      svg.appendChild(el("circle", { cx: X(l.values.length - 1), cy: Y(last), r: l.selected ? 3.6 : 2.4, fill: l.color }, [
        el("title", {}, [txt(l.season + " · final rolling average " + m.fmt(last))]),
      ]));
    });

    document.getElementById("trendHint").textContent =
      "5-game rolling average · " + m.label.toLowerCase() + " · selected season bold";
    document.getElementById("trendLegend").innerHTML = lines
      .map((l) => '<span class="' + (l.selected ? "" : "") + '"><i class="dot" style="background:' + l.color + '"></i>' + l.season + "</span>")
      .join("");
  }

  /* ---------- findings ---------- */

  function renderFindings() {
    const host = document.getElementById("findings");
    const series = seasonsOf().map((s) => ({ s, agg: aggOf(s.season) })).filter((x) => x.agg && x.agg.chartedFga);
    if (series.length < 2) {
      host.innerHTML = "<li>Not enough seasons to compare.</li>";
      return;
    }
    const first = series[0], last = series[series.length - 1];
    const seq = (get, fmt) => series.map((x) => fmt(get(x.agg))).join(" → ");
    const at = (x) => (x.agg.chartedFga || 1);
    const diff = (get, unit) => {
      const d = get(last.agg) - get(first.agg);
      const shown = Math.abs(unit === "pts" ? d * 100 : d);
      return '<span class="' + numCls(d) + '">' + (d > 0 ? "+" : "−") +
        (unit === "pts" ? shown.toFixed(1) + " pts" : unit === "ft" ? shown.toFixed(1) + " ft" : shown.toFixed(2)) +
        "</span>";
    };
    const mid = (agg) => (agg.zones["Short mid"][0] + agg.zones["Long mid"][0]) / at({ agg });

    const bullets = [
      "<b>Three-point rate:</b> " + seq((a) => a.threeRate, pct0) + " of attempts (" +
        diff((a) => a.threeRate, "pts") + " from " + first.s.season + " to " + last.s.season + ").",
      "<b>Paint rate:</b> " + seq((a) => a.paintRate, pct0) + ", " + diff((a) => a.paintRate, "pts") + ".",
      "<b>Mid-range rate:</b> " + seq(mid, pct0) + ", " + diff(mid, "pts") + ".",
      "<b>Efficiency:</b> " + seq((a) => a.efg, pct) + " eFG, " + diff((a) => a.efg, "pts") + ".",
      "<b>Shot distance:</b> " + seq((a) => a.avgDist, (v) => v.toFixed(1) + " ft") + ", " + diff((a) => a.avgDist, "ft") + ".",
      "<b>Volume:</b> " + seq((a) => a.chartedFga, (v) => v.toLocaleString()) + " charted attempts across " +
        seq((a) => a.gp, (v) => v + " GP") + " (" + seq((a) => a.chartedFga / (a.gp || 1), (v) => v.toFixed(1)) + " per game).",
      "<b>Scoring:</b> " + seq((a) => a.pts / (a.gp || 1), (v) => v.toFixed(1)) + " points per game.",
    ];
    host.innerHTML = bullets.map((b) => "<li>" + b + "</li>").join("");
  }

  /* ---------- header / picker / footer ---------- */

  function renderHeader() {
    const p = player();
    const seasons = seasonsOf();
    const total = seasons.reduce((n, s) => n + s.chartedFga, 0);
    const games = seasons.reduce((n, s) => n + s.gp, 0);

    document.getElementById("heroName").textContent = p.name;
    document.getElementById("heroBadge").textContent = p.allNba + "× All-NBA";
    document.getElementById("heroYears").textContent =
      "· " + seasons[0].season + " to " + seasons[seasons.length - 1].season;
    document.getElementById("subline").innerHTML =
      "<b>" + total.toLocaleString() + "</b> charted field-goal attempts across <b>" +
      games + "</b> regular-season games in " + seasons.length + " seasons — every shot ESPN recorded, plotted on the same half-court.";

    [...document.querySelectorAll("#playerTabs button")].forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.key === p.key))
    );
    [...document.querySelectorAll("#playerResults button")].forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.key === p.key))
    );

    const pills = document.getElementById("seasonPills");
    pills.innerHTML = '<span class="lab">Season</span>' + seasons
      .map((s) => {
        const live = s.season === SEASONS[SEASONS.length - 1] && s.gp <= 15;
        return '<button type="button" data-season="' + s.season + '" aria-pressed="' + (s.season === state.season) + '">' +
          s.season + '<span class="n">' + (live ? s.gp + " GP so far" : s.gp + " GP") + "</span></button>";
      })
      .join("");
  }

  function renderFooter() {
    const p = player();
    const series = seasonsOf().map((s) => ({ s, agg: aggOf(s.season) })).filter((x) => x.agg && x.agg.chartedFga);
    const caveats = series
      .filter((x) => x.agg.chartedFga !== x.agg.fga)
      .map((x) => {
        const d = x.agg.chartedFga - x.agg.fga;
        return x.s.season + ": " + x.agg.chartedFga.toLocaleString() + " charted vs " +
          x.agg.fga.toLocaleString() + " official (" + (d > 0 ? "+" : "") + d + ").";
      });
    const dropped = series.filter((x) => x.agg.skipped).map((x) => x.s.season + ": " + x.agg.skipped);
    document.getElementById("srcLine").textContent =
      p.name + " (" + p.allNba + "× All-NBA) — " +
      series.map((x) => x.s.season + ": " + x.agg.gp + " GP, " + x.agg.chartedFga.toLocaleString()).join(" · ");
    document.getElementById("srcNote").textContent =
      "Source: " + INDEX.source + " Built " + INDEX.generated.slice(0, 10) + ". All-NBA count is " +
      INDEX.allNbaWindow + " first/second/third team selections.";
    document.getElementById("srcCaveats").textContent =
      (caveats.length ? "Play-by-play vs official box score: " + caveats.join(" ") + " " : "") +
      (dropped.length ? "Attempts with no usable coordinate (excluded): " + dropped.join(", ") + "." : "");
  }

  function renderPlayerList(filter) {
    const host = document.getElementById("playerResults");
    const q = (filter || "").trim().toLowerCase();
    const matches = INDEX.players.filter((p) => !q || p.name.toLowerCase().includes(q));
    host.hidden = false;
    host.innerHTML = matches.length
      ? matches
          .slice(0, 10)
          .map((p) => {
            const seas = p.seasons.length;
            return '<button type="button" data-key="' + p.key + '" aria-pressed="' + (p.key === state.player) + '">' +
              "<span>" + p.name + "</span>" +
              '<span class="meta">' + p.allNba + "× All-NBA · " + seas + " seasons</span></button>";
          })
          .join("")
      : '<div class="empty">No player matches “' + (filter || "") + '”.</div>';
  }

  Object.assign(S, { renderDiet, renderRadar, renderTrend, renderFindings, renderHeader, renderFooter, renderPlayerList });
})(window.SHOTAPP);
