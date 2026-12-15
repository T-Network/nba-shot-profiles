// Data access. Everything the page reads goes through here.
//
// Static today: player-seasons arrive as <script> files, the per-season shard
// is one more, and each player's career aggregate is a third. When the dataset
// outgrows static hosting, only these functions change (to fetch calls against a
// query API) — the views keep calling them and never touch URLs.
window.SHOTAPP = window.SHOTAPP || {};
(function (S) {
  "use strict";

  const INDEX = window.SHOT_INDEX;
  const tag = (key, season) => key + "|" + season;

  const cache = new Map(); // "key|season" -> payload
  const pending = new Map(); // "key|season" -> Promise
  window.SHOTS = window.SHOTS || {};

  function loadSeason(playerKey, season) {
    const key = tag(playerKey, season);
    if (window.SHOTS[key]) {
      cache.set(key, window.SHOTS[key]);
      return Promise.resolve(window.SHOTS[key]);
    }
    if (pending.has(key)) return pending.get(key);

    const p = new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = "data/" + playerKey + "-" + season + ".js";
      node.onload = () => {
        const payload = window.SHOTS[key];
        if (!payload) return reject(new Error("empty " + key));
        cache.set(key, payload);
        resolve(payload);
      };
      node.onerror = () => reject(new Error("missing " + node.src));
      document.head.appendChild(node);
    });
    pending.set(key, p);
    return p;
  }

  // Synchronous read for views that have already loaded what they need.
  function seasonData(playerKey, season) {
    const key = tag(playerKey, season);
    if (cache.has(key)) return cache.get(key);
    const payload = window.SHOTS[key];
    if (payload) cache.set(key, payload);
    return payload || null;
  }

  // Career aggregates are one file per player, so the career view costs one
  // request rather than one per season.
  const careerCache = new Map();
  const careerPending = new Map();
  window.SHOT_CAREER = window.SHOT_CAREER || {};

  function loadCareer(playerKey) {
    if (window.SHOT_CAREER[playerKey]) {
      careerCache.set(playerKey, window.SHOT_CAREER[playerKey]);
      return Promise.resolve(window.SHOT_CAREER[playerKey]);
    }
    if (careerPending.has(playerKey)) return careerPending.get(playerKey);

    const p = new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = "data/career/" + playerKey + ".js";
      node.onload = () => {
        const payload = window.SHOT_CAREER[playerKey];
        if (!payload) return reject(new Error("empty career " + playerKey));
        careerCache.set(playerKey, payload);
        resolve(payload);
      };
      node.onerror = () => reject(new Error("missing data/career/" + playerKey + ".js"));
      document.head.appendChild(node);
    });
    careerPending.set(playerKey, p);
    return p;
  }

  const career = (playerKey) =>
    window.SHOT_CAREER[playerKey] || careerCache.get(playerKey) || null;

  let shardPromise = null;
  function loadShard() {
    if (window.SHOT_SEASONS) return Promise.resolve(window.SHOT_SEASONS);
    if (shardPromise) return shardPromise;
    shardPromise = new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = "data/seasons.js";
      node.onload = () =>
        window.SHOT_SEASONS ? resolve(window.SHOT_SEASONS) : reject(new Error("empty data/seasons.js"));
      node.onerror = () => reject(new Error("missing data/seasons.js"));
      document.head.appendChild(node);
    });
    return shardPromise;
  }

  const shard = () => window.SHOT_SEASONS || null;

  S.DATA = { index: INDEX, loadSeason, seasonData, loadShard, shard, loadCareer, career };
})(window.SHOTAPP);
