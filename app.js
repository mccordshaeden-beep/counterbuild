import { TAGS } from './rules.js';
import { loadAssets as loadShared } from './assets.js';
import { initItemTips } from './itemtip.js';
import { brokerLive } from './events.js';
import { buildsFor, walkBuild, missingCounters } from './mybuilds.js';
import { initTimer, clock, fmt as fmtClock } from './timer.js';
import { computeBuild, threatProfile, defaultTags, parseSteam, teamKey } from './engine.js';

const API = 'https://api.deadlock-api.com';
const ASSETS = 'https://assets.deadlock-api.com';
const DAY = 86400;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- storage ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('cb.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cb.' + k, JSON.stringify(v)); } catch {} },
};

// ---------- state ----------
const state = {
  heroes: [],                 // [{ id, name, img, type }]
  heroById: new Map(),
  items: new Map(),           // id -> { id, name, tier, slot, cost, img }
  me: store.get('me', null),
  enemies: [],
  tagOverrides: store.get('tags', {}), // heroId -> [tags]
  mode: 'me',
  rank: store.get('rank', 'all'),
  matchMode: store.get('matchMode', 'Ranked,Unranked'),
  style: store.get('style', 'stats'),
  stats: new Map(),           // cache key -> item stats array
  counters: new Map(),        // rank -> counter rows
  filter: '',
};

// ---------- network ----------
async function getJSON(url, ms = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} from ${new URL(url).pathname}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function firstOk(urls) {
  let last;
  for (const u of urls) {
    try { return await getJSON(u); } catch (e) { last = e; }
  }
  throw last;
}

async function cached(key, hours, loader) {
  const hit = store.get('c.' + key, null);
  if (hit && Date.now() - hit.t < hours * 3600e3) return hit.v;
  try {
    const v = await loader();
    store.set('c.' + key, { t: Date.now(), v });
    return v;
  } catch (e) {
    if (hit) return hit.v; // stale is better than nothing
    throw e;
  }
}

async function loadAssets() {
  const { heroes, heroById, items, eventItems } = await loadShared();
  state.heroes = heroes; state.heroById = heroById; state.items = items; state.eventItems = eventItems || new Map();
  renderBroker();
}

// Holiday Broker panel: shows only while the event runs
function renderBroker() {
  const ev = brokerLive();
  const el = $('broker');
  if (!el) return;
  el.hidden = !ev;
  if (!ev) return;
  const byName = new Map([...(state.eventItems || new Map()).values()].map((it) => [it.name.toLowerCase(), it]));
  const until = new Date(Date.parse(ev.to) - 1).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  $('broker-body').innerHTML = `
    <p class="broker-when">Live now until ${esc(until)}. Items unlock at <b>7:00</b>, <b>14:00</b>, <b>21:00</b> and <b>28:00</b>; the match timer tells you when.</p>
    <ul class="broker-rules">${ev.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <h3 class="me-sub">Broker items <small>early info, check the booth in game</small></h3>
    <ul class="broker-items">${ev.items.map((i) => { const it = byName.get(i.name.toLowerCase()); return `<li ${it ? `data-item="${it.id}" tabindex="0"` : ''}>
      ${it?.img ? `<img src="${esc(it.img)}" alt="" loading="lazy">` : '<span class="noimg" aria-hidden="true"></span>'}
      <span><b>${esc(i.name)}</b>${i.what ? `<small>${esc(i.what)}</small>` : (it?.info?.desc ? `<small>${esc(it.info.desc)}</small>` : '')}</span></li>`; }).join('')}</ul>
    <h3 class="me-sub">Tips</h3>
    <ul class="broker-rules">${ev.tips.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <p class="hint">Broker items aren't in your build or the suggestions, since they're free and use their own slots. Source: <a href="${esc(ev.source)}" target="_blank" rel="noopener">unDeadlock</a>.</p>`;
}

// Unranked games have no rank badge, so a rank filter would silently drop all of them.
// The rank filter only applies when looking at ranked games.
const rankApplies = () => state.matchMode === 'Ranked' && state.rank !== 'all';
const filterKey = () => `${state.matchMode}|${rankApplies() ? state.rank : 'all'}`;

function rankQuery() {
  const since = Math.floor(Date.now() / 1000) - 30 * DAY;
  let q = `game_mode=normal&match_mode=${encodeURIComponent(state.matchMode)}&min_unix_timestamp=${since}`;
  if (rankApplies()) q += `&min_average_badge=${state.rank}`;
  return q;
}

async function loadItemStats(heroId) {
  const key = `${heroId}|${filterKey()}`;
  if (state.stats.has(key)) return state.stats.get(key);
  const v = await cached('is.' + key, 6, () => getJSON(`${API}/v1/analytics/item-stats?hero_id=${heroId}&${rankQuery()}`));
  state.stats.set(key, v);
  return v;
}

async function loadCounters() {
  const key = filterKey();
  if (state.counters.has(key)) return state.counters.get(key);
  const v = await cached('hc.' + key, 12, () => getJSON(`${API}/v1/analytics/hero-counter-stats?${rankQuery()}`));
  state.counters.set(key, v);
  return v;
}

// ---------- tags ----------
const tagsFor = (id) => state.tagOverrides[id] ?? defaultTags(state.heroById.get(id));

function toggleTag(id, tag) {
  const cur = new Set(tagsFor(id));
  cur.has(tag) ? cur.delete(tag) : cur.add(tag);
  state.tagOverrides[id] = [...cur];
  store.set('tags', state.tagOverrides);
  renderThreats();
  renderBuild();
}

// ---------- rendering ----------
function heroFace(h, cls = '') {
  if (!h) return `<span class="face empty ${cls}" aria-hidden="true"></span>`;
  return h.img
    ? `<img class="face ${cls}" src="${esc(h.img)}" alt="" loading="lazy">`
    : `<span class="face ${cls}" aria-hidden="true">${esc(h.name.slice(0, 2))}</span>`;
}

function renderLineup() {
  const me = state.heroById.get(state.me);
  $('me-slot').innerHTML = `${heroFace(me, 'big')}<span>${me ? esc(me.name) : 'Pick your hero'}</span>`;
  const slots = [];
  for (let i = 0; i < 6; i++) {
    const h = state.heroById.get(state.enemies[i]);
    slots.push(h
      ? `<button class="enemy" data-remove="${h.id}" title="Remove ${esc(h.name)}">${heroFace(h)}<span class="x" aria-hidden="true">×</span><span class="sr">Remove ${esc(h.name)}</span></button>`
      : `<span class="enemy open" aria-hidden="true"></span>`);
  }
  $('enemy-slots').innerHTML = slots.join('');
  $('enemy-count').textContent = `${state.enemies.length}/6`;
}

function renderGrid() {
  const f = state.filter.toLowerCase();
  $('hero-grid').innerHTML = state.heroes
    .filter((h) => !f || h.name.toLowerCase().includes(f))
    .map((h) => {
      const isMe = h.id === state.me;
      const isEnemy = state.enemies.includes(h.id);
      return `<button class="hero ${isMe ? 'is-me' : ''} ${isEnemy ? 'is-enemy' : ''}" data-hero="${h.id}" aria-pressed="${state.mode === 'me' ? isMe : isEnemy}">
        ${heroFace(h)}<span>${esc(h.name)}</span></button>`;
    }).join('') || '<p class="hint">No hero matches that name.</p>';
}

function renderThreats() {
  const enemies = state.enemies.map((id) => state.heroById.get(id)).filter(Boolean);
  $('threat-panel').hidden = enemies.length === 0;
  $('threat-list').innerHTML = enemies.map((h) => {
    const on = new Set(tagsFor(h.id));
    return `<div class="threat-row">${heroFace(h)}<b>${esc(h.name)}</b>
      <div class="tags">${Object.entries(TAGS).map(([k, t]) =>
        `<button class="tag t-${k} ${on.has(k) ? 'on' : ''}" data-hero="${h.id}" data-tag="${k}" aria-pressed="${on.has(k)}">${t.short}</button>`).join('')}</div></div>`;
  }).join('');
  const prof = threatProfile(enemies.map((h) => ({ name: h.name, tags: tagsFor(h.id) })));
  const sorted = Object.entries(prof).sort((a, b) => b[1].count - a[1].count);
  $('threat-sum').innerHTML = sorted.length
    ? sorted.map(([k, v]) => `<span class="sum t-${k}"><b>${v.count}</b> ${TAGS[k].label}</span>`).join('')
    : '';
}

const pct = (x) => (x == null ? '—' : (x * 100).toFixed(1) + '%');
const slotName = { weapon: 'Weapon', vitality: 'Vitality', spirit: 'Spirit' };

function itemCard(s) {
  const it = s.item;
  const why = s.reasons.length
    ? `<span class="why">vs ${esc([...new Set(s.reasons.flatMap((r) => r.names))].join(', '))}</span>` : '';
  return `<li class="item s-${esc(it.slot)}" data-item="${it.id}" tabindex="0">
    ${it.img ? `<img src="${esc(it.img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
    <div class="it-body">
      <span class="it-name">${esc(it.name)}</span>
      <span class="it-sub">${slotName[it.slot] || ''} · T${it.tier} · ${it.cost ? it.cost.toLocaleString() + ' souls' : ''}</span>
      ${why}
    </div>
    <div class="it-num" title="${s.matches ? s.matches.toLocaleString() + ' games with this item' : 'Not enough games on this hero yet'}">
      <b>${pct(s.wr)}</b><span>${s.matches ? 'win rate' : 'counter pick'}</span>
    </div>
  </li>`;
}

let buildToken = 0;
async function renderBuild() {
  const me = state.heroById.get(state.me);
  const el = $('build');
  if (!me) {
    el.innerHTML = '<p class="empty-note">Pick your hero above, or find your live match, and your build shows up here.</p>';
    $('build-meta').textContent = '';
    return;
  }
  const token = ++buildToken;
  el.classList.add('loading');
  $('build-meta').textContent = `Loading ${me.name} item stats…`;

  let stats = [], statsError = null;
  try { stats = await loadItemStats(me.id); } catch (e) { statsError = e; }
  if (token !== buildToken) return;
  el.classList.remove('loading');

  const enemies = state.enemies.map((id) => state.heroById.get(id)).filter(Boolean)
    .map((h) => ({ name: h.name, tags: tagsFor(h.id) }));
  const build = computeBuild({ stats, items: state.items, threats: threatProfile(enemies), style: state.style });

  $('build-meta').textContent = build.hasStats
    ? `${build.sample.toLocaleString()} recent ${me.name} games · leans ${build.heroLean === 'spirit' ? 'spirit' : 'gun'} · ${build.cost.toLocaleString()} souls total`
    : '';

  const stage = (title, sub, list) => list.length ? `
    <div class="stage"><h3>${title}<small>${sub}</small></h3><ol class="items">${list.map(itemCard).join('')}</ol></div>` : '';

  const pathRow = (s, i) => {
    const it = s.item;
    const notes = [];
    if (s.into) notes.push(`<span class="up">upgrades into ${esc(s.into.name)}</span>`);
    if (s.upgradesFrom?.length) notes.push(`<span class="up">from ${esc(s.upgradesFrom.map((c) => c.name).join(' + '))}</span>`);
    if (s.reasons?.length) notes.push(`<span class="why">vs ${esc([...new Set(s.reasons.flatMap((r) => r.names))].join(', '))}</span>`);
    return `<li class="step s-${esc(it.slot)}" data-at="${s.at ?? ''}" data-item="${it.id}" tabindex="0">
      <span class="n">${i + 1}</span>
      ${it.img ? `<img src="${esc(it.img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}
      <span class="st-body"><span class="it-name">${esc(it.name)}</span>${notes.join('')}</span>
      <span class="st-num"><b>${s.pay.toLocaleString()}</b><small>${s.running.toLocaleString()} total${s.at != null ? ` · ~${fmtClock(s.at)}` : ''}</small></span>
    </li>`;
  };
  const pathHtml = build.path.length ? `
    <div class="stage path"><h3>Build order<small>${state.style === 'balanced' ? 'Tank + damage · ' : ''}Buy top to bottom · ${build.final.length} slots when done</small></h3>
    <ol class="steps">${build.path.map(pathRow).join('')}</ol>
    <p class="hint">Times are when players usually buy each item. With the match timer running, your next buy is highlighted.</p></div>` : '';

  // Your own saved builds for this hero
  const mine = buildsFor(me.id);
  const pick = store.get('useBuild', {})[me.id] || 'suggested';
  const chosen = mine.find((b) => b.id === pick);
  const picker = `<div class="mybuild-pick">
      <label for="use-build">Build</label>
      <select id="use-build">
        <option value="suggested" ${chosen ? '' : 'selected'}>Suggested for this match</option>
        ${mine.map((b) => `<option value="${esc(b.id)}" ${chosen?.id === b.id ? 'selected' : ''}>My build: ${esc(b.name)}</option>`).join('')}
      </select>
      <a class="btn" href="builds.html">${mine.length ? 'Edit my builds' : 'Make your own build'}</a>
    </div>`;

  if (chosen) {
    const w = walkBuild(chosen.items, state.items);
    const threats = threatProfile(enemies);
    const missing = missingCounters(chosen.items, threats, state.items);
    const rows = w.steps.map((s, i) => pathRow({ ...s, at: null, reasons: [] }, i)).join('');
    el.innerHTML = picker
      + (missing.length ? `<div class="warn"><b>Against this lineup your build has no answer to:</b><ul class="miss">${missing.map((m) =>
        `<li>${esc(m.label)} from ${esc(m.names.join(', '))}. Try ${esc(m.suggest.join(', '))}.</li>`).join('')}</ul></div>`
        : enemies.length ? '<p class="status good">Your build has an answer to everything 2 or more enemies bring.</p>' : '')
      + `<div class="stage path"><h3>${esc(chosen.name)}<small>${w.slots} of 12 slots · ${w.total.toLocaleString()} souls</small></h3>
         ${rows ? `<ol class="steps">${rows}</ol>` : '<p class="empty-note">This build has no items yet. Add some on the My builds page.</p>'}</div>`
      + '<h3 class="more-h">Suggested items for this match</h3>'
      + stage('Early', 'Tier 1 and 2 · lane', build.stages.early)
      + stage('Core', 'Tier 3 · mid game', build.stages.core)
      + stage('Late', 'Tier 4 · when you have the souls', build.stages.late)
      + (build.situational.length ? stage('Swap in if needed', 'Other answers to this lineup', build.situational) : '');
    $('build-meta').textContent = `Your build · ${w.total.toLocaleString()} souls`;
    renderMatchups();
    return;
  }

  el.innerHTML = picker + (statsError ? `<p class="warn">Couldn't load item stats (${esc(statsError.message)}). Showing counter items only. Try again in a minute.</p>` : '')
    + (!statsError && !build.hasStats ? `<p class="warn">No recent games for ${esc(me.name)} with these filters. Try Ranked + unranked.</p>` : '')
    + pathHtml
    + (build.path.length ? '<h3 class="more-h">Other strong items</h3>' : '')
    + stage('Early', 'Tier 1 and 2 · lane', build.stages.early)
    + stage('Core', 'Tier 3 · mid game', build.stages.core)
    + stage('Late', 'Tier 4 · when you have the souls', build.stages.late)
    + (build.situational.length ? stage('Swap in if needed', 'Other answers to this lineup', build.situational) : '');

  renderMatchups();
}

async function renderMatchups() {
  const panel = $('mu-panel');
  if (!state.me || !state.enemies.length) { panel.hidden = true; return; }
  let rows;
  try { rows = await loadCounters(); } catch { panel.hidden = true; return; }
  const list = state.enemies.map((eid) => {
    const r = (rows || []).find((x) => x.hero_id === state.me && x.enemy_hero_id === eid);
    const m = r ? Number(r.matches_played ?? r.matches) || 0 : 0;
    return { h: state.heroById.get(eid), wr: m ? r.wins / m : null, m };
  }).filter((x) => x.h);
  if (!list.some((x) => x.m)) { panel.hidden = true; return; }
  panel.hidden = false;
  $('matchups').innerHTML = `<ul class="mu">${list.map((x) => {
    const cls = x.wr == null ? '' : x.wr >= 0.52 ? 'good' : x.wr <= 0.48 ? 'bad' : 'even';
    const w = x.wr == null ? 0 : Math.round(x.wr * 100);
    return `<li class="${cls}">${heroFace(x.h)}<span class="mu-name">${esc(x.h.name)}</span>
      <span class="bar" aria-hidden="true"><i style="width:${w}%"></i><em></em></span>
      <b>${x.wr == null ? '—' : pct(x.wr)}</b></li>`;
  }).join('')}</ul><p class="hint">Your hero's win rate in games against each enemy hero. The tick marks 50%.</p>`;
}

function renderAll() { renderLineup(); renderGrid(); renderThreats(); renderBuild(); }

// ---------- actions ----------
function setMode(m) {
  state.mode = m;
  $('mode-me').setAttribute('aria-selected', m === 'me');
  $('mode-enemy').setAttribute('aria-selected', m === 'enemy');
  renderGrid();
}

function pickHero(id) {
  if (state.mode === 'me') {
    state.me = id;
    state.enemies = state.enemies.filter((e) => e !== id);
    store.set('me', id);
    setMode('enemy');
  } else {
    if (id === state.me) return;
    if (state.enemies.includes(id)) state.enemies = state.enemies.filter((e) => e !== id);
    else if (state.enemies.length < 6) state.enemies.push(id);
  }
  renderAll();
}

async function findLiveMatch(ev) {
  ev.preventDefault();
  const raw = $('steam').value;
  const acc = parseSteam(raw);
  const status = $('live-status');
  if (!acc) { status.textContent = 'Paste your Steam profile link (steamcommunity.com/profiles/7656…) or the long number in it.'; status.className = 'status bad'; return; }
  store.set('steam', raw.trim());
  status.textContent = 'Looking for your match…'; status.className = 'status';
  $('live-btn').disabled = true;
  try {
    const data = await getJSON(`${API}/v1/matches/active?account_id=${acc}`);
    const matches = Array.isArray(data) ? data : data?.matches || [];
    let me = null, match = null;
    for (const m of matches) {
      const p = (m.players || []).find((x) => Number(x.account_id) === acc);
      if (p) { me = p; match = m; break; }
    }
    if (!me) {
      status.textContent = "No live match found. The live feed only covers some games, so pick the enemy heroes below instead.";
      status.className = 'status bad';
      setMode(state.me ? 'enemy' : 'me');
      return;
    }
    const myTeam = teamKey(me.team);
    state.me = Number(me.hero_id); store.set('me', state.me);
    state.enemies = match.players.filter((p) => teamKey(p.team) !== myTeam).map((p) => Number(p.hero_id)).filter((id) => state.heroById.has(id)).slice(0, 6);
    status.textContent = `Found it. You're on ${state.heroById.get(state.me)?.name || 'your hero'} against ${state.enemies.length} enemies.`;
    status.className = 'status good';
    setMode('enemy');
    renderAll();
  } catch (e) {
    status.textContent = `Couldn't reach the match service (${e.message}). Pick the enemy heroes below instead.`;
    status.className = 'status bad';
  } finally {
    $('live-btn').disabled = false;
  }
}

function syncFilters() {
  const ranked = state.matchMode === 'Ranked';
  $('rank').disabled = !ranked;
  const note = $('filter-note');
  if (!ranked) {
    note.hidden = false;
    note.textContent = 'Unranked games have no rank, so all ranks are included. Pick Ranked to filter by rank.';
  } else note.hidden = true;
}

// ---------- wiring ----------
function wire() {
  $('steam').value = store.get('steam', '');
  const steamSaved = () => {
    const v = store.get('steam', '');
    if (v && parseSteam(v)) { $('live-status').textContent = 'Steam ID saved on this device. Tap Find my match once the game starts.'; $('live-status').className = 'status good'; }
  };
  $('steam').addEventListener('change', () => {
    const v = $('steam').value.trim();
    if (!v) { store.set('steam', ''); return; }
    if (parseSteam(v)) { store.set('steam', v); steamSaved(); }
  });
  steamSaved();
  $('rank').value = state.rank;
  $('mode').value = state.matchMode;
  $('style').value = state.style;
  $('build').addEventListener('change', (e) => {
    if (e.target.id !== 'use-build') return;
    const use = store.get('useBuild', {}); use[state.me] = e.target.value; store.set('useBuild', use);
    renderBuild();
  });
  $('style').addEventListener('change', (e) => { state.style = e.target.value; store.set('style', state.style); renderBuild(); });
  $('rank').addEventListener('change', (e) => { state.rank = e.target.value; store.set('rank', state.rank); syncFilters(); renderBuild(); });
  $('mode').addEventListener('change', (e) => { state.matchMode = e.target.value; store.set('matchMode', state.matchMode); syncFilters(); renderBuild(); });
  syncFilters();
  $('live-form').addEventListener('submit', findLiveMatch);
  $('mode-me').addEventListener('click', () => setMode('me'));
  $('mode-enemy').addEventListener('click', () => setMode('enemy'));
  $('hero-search').addEventListener('input', (e) => { state.filter = e.target.value; renderGrid(); });
  $('hero-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-hero]'); if (b) pickHero(Number(b.dataset.hero)); });
  $('enemy-slots').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (b) { state.enemies = state.enemies.filter((x) => x !== Number(b.dataset.remove)); renderAll(); }
  });
  $('threat-list').addEventListener('click', (e) => { const b = e.target.closest('[data-tag]'); if (b) toggleTag(Number(b.dataset.hero), b.dataset.tag); });
}

async function boot() {
  initTimer();
  wire();
  $('build').innerHTML = '<p class="empty-note">Loading heroes and items…</p>';
  try {
    await loadAssets();
  } catch (e) {
    $('build').innerHTML = `<p class="warn">Couldn't load the hero and item list (${esc(e.message)}). Check your connection and reload.</p>`;
    return;
  }
  if (state.me && !state.heroById.has(state.me)) state.me = null;
  setMode(state.me ? 'enemy' : 'me');
  renderAll();
}

// ---------- hover card ----------
initItemTips({
  getItem: (id) => state.items.get(id) || state.eventItems?.get(id),
  extra: (it) => {
    const s = state.stats.get(`${state.me}|${filterKey()}`)?.find?.((r) => Number(r.item_id) === it.id);
    const m = s ? Number(s.matches ?? (Number(s.wins) + Number(s.losses))) : 0;
    return m ? `<span>${(s.wins / m * 100).toFixed(1)}% win rate · ${m.toLocaleString()} games</span>` : '';
  },
});

// Highlight the next thing to buy, following the match timer.
setInterval(() => {
  const now = clock();
  const rows = [...document.querySelectorAll('.step[data-at]')].filter((r) => r.dataset.at !== '');
  let marked = false;
  for (const r of rows) {
    const at = Number(r.dataset.at);
    const done = now > 0 && at < now - 90;
    r.classList.toggle('past', done);
    const next = now > 0 && !done && !marked;
    r.classList.toggle('next', next);
    if (next) marked = true;
  }
}, 1000);

boot();

if ('serviceWorker' in navigator) {
  // When a new version installs, reload once so you see it right away.
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => { reg.update(); document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update(); }); })
    .catch(() => {}));
}
