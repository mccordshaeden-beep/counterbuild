// Patch notes and "Deadlock just updated" alerts, shared by every page.
// Patch notes come from deadlock-api.com, which mirrors Valve's posts on the Deadlock forums.
import { API, store, getJSON } from './assets.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CHECK_EVERY = 20 * 60e3; // look for a new patch at most every 20 minutes

// "Minor Update - 11-26-2026", "12-19-2026 Update" or a date field -> ms
export function patchTime(p) {
  const title = String(p.title || '');
  const m = title.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 20);
  const raw = p.start_date ?? p.startDate ?? p.pub_date ?? p.pubDate ?? p.date ?? p.published_at ?? p.published;
  const d = typeof raw === 'number' ? (raw > 1e12 ? raw : raw * 1000) : Date.parse(raw);
  return Number.isFinite(d) ? d : 0;
}

const textOf = (v) => (v == null ? '' : typeof v === 'string' ? v : v['#text'] ?? v.text ?? v.value ?? v.content ?? '');

// Raw API answer -> [{ id, title, time, link, html }] newest first
export function normalizePatches(raw) {
  const arr = Array.isArray(raw) ? raw : raw?.items || raw?.patches || raw?.data || [];
  return arr.map((p) => {
    const title = textOf(p.title || p.name) || 'Deadlock update';
    const link = textOf(p.link || p.url || p.guid);
    const html = textOf(p.content_encoded ?? p['content:encoded'] ?? p.content ?? p.body ?? p.description ?? p.summary);
    const time = patchTime({ ...p, title });
    return { id: `${time}|${title}`, title, time, link: /^https?:\/\//.test(link) ? link : '', html };
  }).filter((p) => p.time).sort((a, b) => b.time - a.time);
}

export async function loadPatches({ fresh = false } = {}) {
  const hit = store.get('c.patchlist', null);
  if (!fresh && hit && Date.now() - hit.t < CHECK_EVERY) return hit.v;
  try {
    const raw = await getJSON(`${API}/v1/patches`, 20000).catch(() => getJSON(`${API}/v2/patches`, 20000));
    const v = normalizePatches(raw);
    if (v.length) store.set('c.patchlist', { t: Date.now(), v });
    return v.length ? v : hit?.v || [];
  } catch (e) {
    if (hit) return hit.v;
    throw e;
  }
}

// The game's own build time, which changes the moment Valve ships an update (even before notes are posted)
export async function gameVersion() {
  try {
    const info = await getJSON(`${API}/v1/assets/steam-info/all`, 15000);
    const one = Array.isArray(info) ? info[0] : info;
    return String(one?.version_datetime ?? one?.client_version ?? one?.version ?? '') || null;
  } catch { return null; }
}

// ---------- safe HTML: patch notes are shown with only harmless tags ----------
const ALLOWED = new Set(['P', 'BR', 'UL', 'OL', 'LI', 'B', 'STRONG', 'I', 'EM', 'U', 'H1', 'H2', 'H3', 'H4', 'H5', 'BLOCKQUOTE', 'CODE', 'PRE', 'HR', 'A', 'IMG', 'DIV', 'SPAN', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH']);
export function safeHtml(html) {
  const raw = String(html || '');
  if (!/<[a-z]/i.test(raw)) { // plain text: keep the line breaks
    return raw.split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/\n/g, '<br>')}</p>`).join('');
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 8) { child.remove(); continue; }
      if (child.nodeType !== 1) continue;
      if (!ALLOWED.has(child.tagName)) {
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SVG', 'MATH', 'TEMPLATE'].includes(child.tagName)) { child.remove(); continue; }
        walk(child); child.replaceWith(...child.childNodes); continue;
      }
      const keep = {};
      if (child.tagName === 'A') { const h = child.getAttribute('href') || ''; if (/^https?:\/\//i.test(h)) keep.href = h; }
      if (child.tagName === 'IMG') { const s = child.getAttribute('src') || ''; if (/^https:\/\//i.test(s)) keep.src = s; else { child.remove(); continue; } keep.alt = child.getAttribute('alt') || ''; keep.loading = 'lazy'; }
      for (const at of [...child.attributes]) child.removeAttribute(at.name);
      for (const [k, v] of Object.entries(keep)) child.setAttribute(k, v);
      if (child.tagName === 'A') { child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener noreferrer'); }
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

// ---------- update banner on every page ----------
export const seenPatch = () => store.get('seenPatch', 0);
export const markSeen = (time) => store.set('seenPatch', Math.max(seenPatch(), time || 0));

function clearStatCaches() { // new patch: drop saved win rates so every page reloads fresh numbers
  try {
    for (const k of Object.keys(localStorage)) if (/^cb\.c\.(m\.|is\.|hc\.)/.test(k)) localStorage.removeItem(k);
  } catch {}
}

async function checkForUpdate() {
  if (document.body.classList.contains('page-patches')) return;
  let patches = [];
  try { patches = await loadPatches(); } catch {}
  const newest = patches[0];
  const ver = await gameVersion();
  const lastVer = store.get('gameVersion', null);
  if (ver && !lastVer) store.set('gameVersion', ver);
  if (newest && !seenPatch()) markSeen(newest.time); // first visit: start from today, no banner for old patches

  const newNotes = newest && newest.time > seenPatch();
  const newBuild = ver && lastVer && ver !== lastVer;
  if (!newNotes && !newBuild) return;
  if (newBuild) { store.set('gameVersion', ver); clearStatCaches(); }
  if (newNotes) clearStatCaches();

  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span class="ub-dot" aria-hidden="true"></span>
    <span>${newNotes ? `<b>Deadlock updated:</b> ${esc(newest.title)}` : '<b>Deadlock just updated.</b> Patch notes usually follow within a few hours.'}</span>
    <a class="btn" href="patches.html">Read the patch notes</a>
    <button class="ub-x" type="button" aria-label="Dismiss">×</button>`;
  bar.querySelector('.ub-x').addEventListener('click', () => { if (newest) markSeen(newest.time); bar.remove(); });
  document.querySelector('header.top')?.after(bar);
  document.querySelector('.pages a[href="patches.html"]')?.classList.add('has-new');
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', checkForUpdate);
  else checkForUpdate();
  // Keep checking while the app stays open (for example during a session of games)
  setInterval(() => { if (!document.hidden) checkForUpdate().catch(() => {}); }, CHECK_EVERY);
}
