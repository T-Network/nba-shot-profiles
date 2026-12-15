// Boot: composes the views, wires the controls, picks the opening season.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";
  const { INDEX, ZONES, STYLES, SEASONS, PINNED, RAMP, ZONE_COLORS, seasonColor, G, SH, state, el, txt, pct, pct0, numCls, player, seasonsOf, seasonMeta, seasonData, aggOf, nameOf, loadSeason, drawChart, renderKpis, renderChart, renderLog, renderDiet, renderRadar, renderTrend, renderFindings, renderHeader, renderFooter, renderPlayerList } = S;

  /* ---------- orchestration ---------- */

  function renderAll() {
    renderHeader();
    renderKpis();
    renderChart();
    renderLog();
    renderDiet();
    renderRadar();
    renderTrend();
    renderFindings();
    renderFooter();
    syncBackButton();
  }

  // A selected game turns the game-log button into a back button; without a
  // selected game, or in career mode, the button stays hidden.
  function syncBackButton() {
    const b = document.getElementById("clearGame");
    if (!b) return;
    const on = !state.career && state.game != null;
    b.hidden = !on;
    b.disabled = !on;
    b.textContent = "← Back to game log";
  }

  async function selectPlayer(key) {
    state.player = key;
    state.game = null;
    state.career = false;
    const seasons = seasonsOf();
    if (!seasons.some((s) => s.season === state.season)) {
      // Default to the newest season with a real sample rather than a 4-game snapshot.
      const solid = seasons.filter((s) => s.gp >= 20);
      state.season = (solid.length ? solid[solid.length - 1] : seasons[seasons.length - 1]).season;
    }

    const token = ++state.token;
    renderHeader();
    renderPlayerList("");
    document.getElementById("loadState").textContent = "Loading " + seasons.map((s) => s.season).join(", ") + "…";

    const key2 = player().key;
    const results = await Promise.all(
      seasons.map((s) => loadSeason(key2, s.season).catch(() => null))
    );
    await S.DATA.loadCareer(key2).catch(() => null);
    if (token !== state.token) return;
    const failed = results.filter((r) => !r).length;
    document.getElementById("loadState").textContent = failed
      ? failed + " season file(s) failed to load"
      : seasons.length + " seasons loaded · " +
        seasons.reduce((n, s) => n + s.chartedFga, 0).toLocaleString() + " shots";
    renderAll();
  }

  /* ---------- events ---------- */

  document.getElementById("playerTabs").innerHTML = PINNED
    .map((k) => INDEX.players.find((p) => p.key === k))
    .filter(Boolean)
    .map((p) => '<button type="button" role="tab" data-key="' + p.key + '" aria-pressed="false">' + p.short + "</button>")
    .join("");

  document.getElementById("playerTabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) selectPlayer(b.dataset.key);
  });

  const search = document.getElementById("playerSearch");
  const resultsBox = document.getElementById("playerResults");

  search.addEventListener("input", () => renderPlayerList(search.value));
  search.addEventListener("focus", () => renderPlayerList(search.value));
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const firstBtn = resultsBox.querySelector("button[data-key]");
      if (firstBtn) {
        selectPlayer(firstBtn.dataset.key);
        search.value = "";
        resultsBox.hidden = true;
        search.blur();
      }
    }
    if (e.key === "Escape") resultsBox.hidden = true;
  });

  resultsBox.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-key]");
    if (!b) return;
    selectPlayer(b.dataset.key);
    search.value = "";
    resultsBox.hidden = true;
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search")) resultsBox.hidden = true;
  });

  function renderSeasonViews() {
    renderHeader();
    renderKpis();
    renderChart();
    renderLog();
    renderDiet();
    renderRadar();
    renderTrend();
    renderFooter();
    syncBackButton();
  }

  // Career needs one extra file, so entering the mode waits for it instead of
  // painting a half-empty page.
  async function enterCareer() {
    state.career = true;
    state.game = null;
    renderHeader();
    document.getElementById("loadState").textContent = "Loading career…";
    await S.DATA.loadCareer(player().key).catch(() => null);
    const c = S.careerOf();
    document.getElementById("loadState").textContent = c
      ? c.seasons.length + " seasons · " + c.chartedFga.toLocaleString() + " shots"
      : "career data failed to load";
    renderSeasonViews();
  }

  document.getElementById("seasonPills").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.season === "career") return enterCareer();
    state.career = false;
    state.season = b.dataset.season;
    state.game = null;
    renderSeasonViews();
  });

  document.getElementById("gameLog").addEventListener("click", (e) => {
    const tr = e.target.closest("tr.g");
    if (!tr) return;
    if (tr.dataset.season) {
      state.career = false;
      state.season = tr.dataset.season;
      state.game = null;
      renderSeasonViews();
      return;
    }
    const i = Number(tr.dataset.i);
    state.game = state.game === i ? null : i;
    renderKpis();
    renderChart();
    syncBackButton();
    [...document.querySelectorAll("#gameLog tr.g")].forEach((r) =>
      r.setAttribute("aria-selected", String(Number(r.dataset.i) === state.game))
    );
  });

  document.getElementById("clearGame").addEventListener("click", () => {
    state.game = null;
    renderKpis();
    renderChart();
    syncBackButton();
    [...document.querySelectorAll("#gameLog tr.g")].forEach((r) => r.setAttribute("aria-selected", "false"));
  });

  document.getElementById("colorToggle").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.colorMode = b.dataset.color;
    [...document.querySelectorAll("#colorToggle button")].forEach((x) =>
      x.setAttribute("aria-pressed", String(x === b))
    );
    renderChart();
  });

  document.getElementById("dimToggle").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.dim = b.dataset.dim;
    [...document.querySelectorAll("#dimToggle button")].forEach((x) =>
      x.setAttribute("aria-pressed", String(x === b))
    );
    renderRadar();
  });

  document.getElementById("metricToggle").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.metric = b.dataset.metric;
    [...document.querySelectorAll("#metricToggle button")].forEach((x) =>
      x.setAttribute("aria-pressed", String(x === b))
    );
    renderTrend();
  });

  // First season defaults to the newest with a real sample for the opening player.
  const opening = seasonsOf(INDEX.players.find((p) => p.key === state.player) || INDEX.players[0]);
  const solidOpening = opening.filter((s) => s.gp >= 20);
  state.season = (solidOpening.length ? solidOpening[solidOpening.length - 1] : opening[opening.length - 1]).season;
  selectPlayer(state.player);
  if (S.initCompare) S.initCompare();

})(window.SHOTAPP);
