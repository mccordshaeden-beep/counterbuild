import { loadPatches, safeHtml, seenPatch, markSeen, gameVersion } from './updates.js';
import { store } from './assets.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const ago = (t) => { const d = Math.round((Date.now() - t) / 86400e3); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };

let patches = [];
let current = null;
let query = '';
const seenBefore = seenPatch(); // what you had seen when you opened this page

const plain = (html) => { const d = document.createElement('div'); d.innerHTML = safeHtml(html); return d.textContent || ''; };

function renderList() {
  const q = query.trim().toLowerCase();
  const list = q ? patches.filter((p) => p.title.toLowerCase().includes(q) || plain(p.html).toLowerCase().includes(q)) : patches;
  $('pl-list').innerHTML = list.map((p) => `<li>
      <button class="pl-item ${p.id === current?.id ? 'on' : ''}" data-id="${esc(p.id)}" aria-pressed="${p.id === current?.id}">
        <b>${esc(p.title)}</b>
        <span>${esc(day(p.time))} · ${esc(ago(p.time))}${p.time > seenBefore && seenBefore ? ' <em class="new">New</em>' : ''}</span>
      </button></li>`).join('') || `<li class="empty-note">${q ? `No update mentions “${esc(query)}”.` : 'No patch notes found.'}</li>`;
}

function highlight(html, q) {
  if (!q) return html;
  const d = document.createElement('div'); d.innerHTML = html;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const walk = (n) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3 && re.test(c.textContent)) {
        re.lastIndex = 0;
        const span = document.createElement('span');
        span.innerHTML = esc(c.textContent).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
        c.replaceWith(...span.childNodes);
      } else if (c.nodeType === 1) walk(c);
    }
  };
  walk(d);
  return d.innerHTML;
}

function show(p) {
  current = p;
  if (!p) return;
  if (p === patches[0]) markSeen(p.time);
  const body = p.html ? highlight(safeHtml(p.html), query.trim()) : '';
  $('pv').innerHTML = `<header class="pv-head">
      <h2>${esc(p.title)}</h2>
      <p class="meta">${esc(day(p.time))} · ${esc(ago(p.time))}</p>
      ${p.link ? `<a class="btn" href="${esc(p.link)}" target="_blank" rel="noopener">Open on the Deadlock forums</a>` : ''}
    </header>
    <div class="pv-body">${body || `<p class="empty-note">The full notes for this update aren't included here.${p.link ? ' Use the button above to read them on the Deadlock forums.' : ''}</p>`}</div>`;
  renderList();
  const first = $('pv').querySelector('mark'); if (first) first.scrollIntoView({ block: 'center' });
  try { if (location.hash !== '#' + p.time) history.replaceState(null, '', '#' + p.time); } catch {}
}

async function load(fresh = false) {
  $('pl-status').textContent = fresh ? 'Checking for new updates…' : '';
  $('pl-status').className = 'status';
  try {
    const before = patches[0]?.id;
    patches = await loadPatches({ fresh });
    const ver = await gameVersion();
    if (ver) store.set('gameVersion', ver);
    if (fresh) {
      $('pl-status').textContent = patches[0] && patches[0].id !== before ? `New: ${patches[0].title}` : `Up to date. Checked ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`;
      $('pl-status').className = 'status good';
    }
  } catch (e) {
    $('pl-status').textContent = `Couldn't load patch notes (${e.message}). Try again in a minute.`;
    $('pl-status').className = 'status bad';
  }
  const fromHash = Number(location.hash.slice(1));
  show(patches.find((p) => p.time === fromHash) || current && patches.find((p) => p.id === current.id) || patches[0]);
  renderList();
}

$('pl-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]'); if (!b) return;
  show(patches.find((p) => p.id === b.dataset.id));
  if (window.matchMedia('(max-width: 639px)').matches) $('pv').scrollIntoView({ behavior: 'smooth' });
});
$('pl-search').addEventListener('input', (e) => { query = e.target.value; renderList(); if (current) show(current); });
$('pl-refresh').addEventListener('click', async (e) => { e.currentTarget.disabled = true; await load(true); e.currentTarget.disabled = false; });
load();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
