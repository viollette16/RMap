import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.22.0/dist/maplibre-gl.mjs';
import { applyTheme } from './festif.js';

/* ================= Configuration ================= */

const API = 'https://data.rennesmetropole.fr/api/explore/v2.1/catalog/datasets';
const DATASETS = {
  S: `${API}/stations-du-canevas-geodesique-de-rennes-metropole/exports/json?select=indice,coord_x_cc48,coord_y_cc48,altitude,fichier,geo_point_2d`,
  R: `${API}/reperes-de-nivellement-du-canevas-geodesique-de-rennes-metropole/exports/json?select=indice,coord_x_cc48,coord_y_cc48,altitude,adresse,support,geo_point_2d`,
};
const FICHE_BASE = 'https://public.sig.rennesmetropole.fr/ressources/donnees/referentiels/geodesie/canevas/station/';
const IGN_FICHES = 'https://geodesie.ign.fr/fiches/';
const TMS = 'https://public.sig.rennesmetropole.fr/geowebcache/service/tms/1.0.0/';
const MAX_AGE = 24 * 3600 * 1000;           // actualisation des données au plus une fois par jour
const PDFJS = 'https://unpkg.com/pdfjs-dist@6.5.438/build/';
const MIN_POINTS_ZOOM = 14;              // en dessous, les points ne sont pas affichés (carte illisible)
const DB_NAME = 'sigmap', DB_STORE = 'data', DB_KEY = 'points-v1';

const LABEL = { S: 'Station du canevas', R: 'Repère de nivellement' };

/* ================= Utilitaires ================= */

const $ = (s) => document.querySelector(s);
const nf3 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const nfInt = new Intl.NumberFormat('fr-FR');
const fmtCoord = (v) => (v == null ? '—' : nf3.format(v));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ficheName = (p) => `S${String(p.n).padStart(5, '0')}`;

function fmtDist(m) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`;
}
function distance(a, b) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copié : ${text}`); navigator.vibrate?.(15); }
  catch { toast('Copie impossible'); }
}

/* ================= Cache local (IndexedDB) ================= */

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(DB_STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(DB_STORE, mode);
      const req = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const cacheGet = () => idb('readonly', (s) => s.get(DB_KEY)).catch(() => null);
const cacheSet = (v) => idb('readwrite', (s) => s.put(v, DB_KEY)).catch(() => {});

/* ================= Données ================= */

function compact(t, rows) {
  const out = [];
  for (const r of rows) {
    const g = r.geo_point_2d;
    if (!g || r.indice == null) continue;
    out.push({
      t, n: Math.round(r.indice), lon: g.lon, lat: g.lat,
      x: r.coord_x_cc48, y: r.coord_y_cc48, z: r.altitude,
      f: t === 'S' ? (r.fichier || null) : null,
      adr: r.adresse || null, sup: r.support || null,
    });
  }
  return out;
}

async function download() {
  const [s, r] = await Promise.all(Object.values(DATASETS).map(async (url) => {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }));
  const data = { ts: Date.now(), S: compact('S', s), R: compact('R', r) };
  await cacheSet(data);
  return data;
}

/* ================= État ================= */

const state = {
  points: [],          // tous les points, index = id de l'entité sur la carte
  visible: { S: true, R: true },
  selected: null,
  userPos: null,
  view: 'home',
  lastList: null,      // pour le bouton « retour » depuis une fiche
};
const ficheCache = new Map(); // url -> 'ok' | 'ko' | 'unknown'

/* ================= Carte ================= */

const tms = (layer, ext) => ({
  type: 'raster', scheme: 'tms', tileSize: 256, maxzoom: 20,
  tiles: [`${TMS}${encodeURIComponent(layer)}@EPSG%3A3857@${ext}/{z}/{x}/{y}.${ext}`],
  attribution: '© <a href="https://data.rennesmetropole.fr" target="_blank" rel="noopener">Rennes Métropole</a> (ODbL)',
});

const map = new maplibregl.Map({
  container: 'map',
  center: [-1.68, 48.112],
  zoom: 12,
  minZoom: 9,
  maxZoom: 21,
  maxPitch: 0,
  dragRotate: false,
  attributionControl: { compact: true },
  style: {
    version: 8,
    sources: {
      plan: tms('ref_fonds:pvci', 'png'),
      ortho: tms('raster:ortho', 'jpeg'),
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#f1f5f9' } },
      { id: 'plan', type: 'raster', source: 'plan' },
      { id: 'ortho', type: 'raster', source: 'ortho', layout: { visibility: 'none' } },
    ],
  },
});
map.touchZoomRotate.disableRotation();

const canHover = window.matchMedia('(hover: hover)').matches;
const hoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12 });

map.on('load', () => {
  map.addSource('pts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('sel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('me', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

  const radius = (base) => ['interpolate', ['linear'], ['zoom'], MIN_POINTS_ZOOM, base * 0.45, 16, base * 0.7, 19, base * 0.9];

  map.addLayer({ id: 'me-halo', type: 'circle', source: 'me', paint: { 'circle-radius': 22, 'circle-color': '#052e2e', 'circle-opacity': 0.12 } });
  map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': '#1a73e8', 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' } });

  map.addLayer({
    id: 'stations', type: 'circle', source: 'pts', minzoom: MIN_POINTS_ZOOM, filter: ['==', ['get', 't'], 'S'],
    paint: {
      'circle-radius': radius(8), 'circle-color': '#052e2e',
      'circle-stroke-color': '#fff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], MIN_POINTS_ZOOM, 1, 16, 1.5],
      'circle-opacity': 0.9,
    },
  });
  // Les repères sont dessinés en triangle pour les distinguer des stations d'un coup d'œil.
  map.addImage('tri', triangle('#ffffff'), { pixelRatio: 2 });
  map.addLayer({
    id: 'reperes', type: 'symbol', source: 'pts', minzoom: MIN_POINTS_ZOOM, filter: ['==', ['get', 't'], 'R'],
    layout: {
      'icon-image': 'tri', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], MIN_POINTS_ZOOM, 0.4, 16, 0.6, 19, 0.75],
    },
  });
  map.addLayer({ id: 'sel-halo', type: 'circle', source: 'sel', paint: { 'circle-radius': 22, 'circle-color': '#052e2e', 'circle-opacity': 0.18 } });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 't'], 'R', '#ffffff', '#052e2e'], 'circle-stroke-width': 3.5, 'circle-stroke-color': ['match', ['get', 't'], 'R', '#1a1a1d', '#ffffff'] } });

  for (const id of ['stations', 'reperes']) {
    map.on('mouseenter', id, (e) => {
      map.getCanvas().style.cursor = 'pointer';
      if (!canHover) return;
      const p = state.points[e.features[0].properties.i];
      hoverPopup.setLngLat([p.lon, p.lat]).setHTML(`${p.t === 'S' ? 'Station' : 'Repère'} ${p.n}`).addTo(map);
    });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; hoverPopup.remove(); });
  }

  // Zone de clic élargie autour de chaque point (plus large au doigt qu'à la souris) ;
  // si plusieurs points sont dans la zone, on prend le plus proche du doigt.
  map.on('click', (e) => {
    const tol = canHover ? 10 : 22;
    const { x, y } = e.point;
    const layers = ['stations', 'reperes'].filter((l) => map.getLayoutProperty(l, 'visibility') !== 'none');
    const hits = map.queryRenderedFeatures([[x - tol, y - tol], [x + tol, y + tol]], { layers });
    if (!hits.length) return;
    let best = null, bestD = Infinity;
    for (const f of hits) {
      const p = map.project(f.geometry.coordinates);
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = f; }
    }
    select(best.properties.i, { fly: false });
  });

  try { applyTheme(map, { minzoom: MIN_POINTS_ZOOM, toast }); } catch (err) { console.warn('Thème du jour ignoré', err); }

  map.on('zoom', zoomHint);
  zoomHint();
  init();
});

function zoomHint() {
  $('#zoom-hint').hidden = map.getZoom() >= MIN_POINTS_ZOOM;
}

function triangle(color) {
  const size = 44, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.beginPath(); g.moveTo(size / 2, 4); g.lineTo(size - 4, size - 6); g.lineTo(4, size - 6); g.closePath();
  g.fillStyle = color; g.strokeStyle = '#1a1a1d'; g.lineWidth = 4.5; g.lineJoin = 'round';
  g.fill(); g.stroke();
  return g.getImageData(0, 0, size, size);
}

function pushPoints() {
  const src = map.getSource('pts');
  if (!src) return;
  src.setData({
    type: 'FeatureCollection',
    features: state.points.map((p, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { i, t: p.t } })),
  });
}

function applyFilters() {
  for (const id of ['stations', 'stations-fx']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', state.visible.S ? 'visible' : 'none');
  map.setLayoutProperty('reperes', 'visibility', state.visible.R ? 'visible' : 'none');
}

/* ================= Chargement ================= */

function setData(data) {
  state.points = [...data.S, ...data.R];
  $('#c-s').textContent = nfInt.format(data.S.length);
  $('#c-r').textContent = nfInt.format(data.R.length);
  const d = new Date(data.ts);
  $('#status').textContent = `Données du ${d.toLocaleDateString('fr-FR')} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · ODbL Rennes Métropole`;
  $('#refresh').hidden = false;
  applySheet();
  pushPoints();
  if (state.selected != null) {
    // l'ordre a pu changer après une actualisation : on retrouve le point par son type et son numéro
    const old = state.selected;
    state.selected = null;
    const idx = state.points.findIndex((p) => p.t === old.t && p.n === old.n);
    if (idx >= 0) select(idx, { fly: false });
  }
  if (state.view === 'results' && state.lastList) state.lastList();
}

async function refresh(manual = false) {
  $('#status').textContent = 'Actualisation des données…';
  try {
    setData(await download());
    if (manual) toast('Données à jour');
  } catch (e) {
    console.warn(e);
    $('#status').textContent = state.points.length ? 'Hors connexion · données en cache' : 'Impossible de charger les données';
    if (!state.points.length) toast('Connexion impossible à l’open data de Rennes Métropole');
  }
}

async function init() {
  const cached = await cacheGet();
  if (cached?.S?.length) {
    setData(cached);
    if (Date.now() - cached.ts > MAX_AGE) refresh();
  } else {
    await refresh();
  }
  openFromHash();
}

/* ================= Sélection & fiche ================= */

function select(idx, { fly = true } = {}) {
  const p = state.points[idx];
  if (!p) return;
  if (!state.visible[p.t]) { state.visible[p.t] = true; $(p.t === 'S' ? '#f-s' : '#f-r').checked = true; applyFilters(); }
  state.selected = p;
  map.getSource('sel').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { t: p.t } });
  history.replaceState(null, '', `#${p.t}${p.n}`);
  renderDetail(p);
  // Le panneau a pris sa hauteur : on centre le point dans la partie de carte restée visible.
  if (fly) map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 18), speed: 1.6, padding: mapPadding() });
  else if (isMobile()) {
    const y = map.project([p.lon, p.lat]).y, pad = mapPadding();
    if (y > window.innerHeight - pad.bottom - 24) map.easeTo({ center: [p.lon, p.lat], padding: pad, duration: 350 });
  }
}

function deselect() {
  state.selected = null;
  map.getSource('sel')?.setData({ type: 'FeatureCollection', features: [] });
  history.replaceState(null, '', location.pathname + location.search);
}

function mapPadding() {
  if (window.matchMedia('(max-width: 760px)').matches) {
    // Hauteur visible du panneau dans son état cible (pas celle, transitoire, de l'animation).
    const panel = $('#panel');
    const visible = panel.offsetHeight - (sheetOffsets()[panel.dataset.state] ?? 0);
    return { bottom: Math.min(Math.max(visible, 120), window.innerHeight - 160), top: 60, left: 20, right: 60 };
  }
  return { left: 420, top: 40, right: 70, bottom: 40 };
}

const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

function field(label, value, { raw, unit, full, text, cls } = {}) {
  const tag = raw != null ? 'button' : 'div';
  const attrs = raw != null ? ` data-copy="${esc(raw)}" data-what="${esc(label)}" aria-label="${esc(label)} ${esc(value)} : appuyer pour copier"` : '';
  return `<${tag} class="field${cls ? ' ' + cls : ''}${full ? ' full' : ''}${raw != null ? ' copyable' : ''}"${attrs}><span class="lbl">${esc(label)}</span><span class="val${text ? ' text' : ''}">${esc(value)}${unit ? `<small>${unit}</small>` : ''}</span>${raw != null ? `<span class="cp">${ICON_COPY}</span>` : ''}</${tag}>`;
}

function renderDetail(p) {
  const kind = p.t === 'S' ? 's' : 'r';
  const raw = (v) => (v == null ? null : v.toFixed(3));

  let html = `
        <div class="card-head">
      <div class="card-title"><div class="kind"><span class="mk mk-${kind}"></span>${LABEL[p.t]}</div><h2>${p.n}</h2></div>
      <button class="close" data-act="close" aria-label="Fermer la fiche"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>
    <div class="rows">
      ${p.t === 'R' ? `
      ${field('Altitude', fmtCoord(p.z), { raw: raw(p.z), unit: ' m', cls: 'hero' })}
      ${field('X CC48', fmtCoord(p.x), { raw: raw(p.x), unit: ' m', cls: 'minor' })}
      ${field('Y CC48', fmtCoord(p.y), { raw: raw(p.y), unit: ' m', cls: 'minor' })}` : `
      ${field('X CC48', fmtCoord(p.x), { raw: raw(p.x), unit: ' m' })}
      ${field('Y CC48', fmtCoord(p.y), { raw: raw(p.y), unit: ' m' })}
      ${field('Altitude', fmtCoord(p.z), { raw: raw(p.z), unit: ' m' })}`}
      ${p.adr ? field('Adresse', p.adr, { full: true, text: true }) : ''}
      ${p.sup ? field('Support / complément', p.sup, { full: true, text: true }) : ''}
    </div>
`;

  if (p.t === 'S') {
    html += `<div class="fiche" id="fiche"><div class="fiche-status checking"><span class="pill"></span>Vérification de la fiche ${ficheName(p)}…</div></div>`;
  } else {
    html += `<div class="fiche"><div class="fiche-status unknown"><span class="pill"></span>Pas de fiche Rennes Métropole</div>
      <p>Les repères de nivellement n'ont pas de fiche individuelle dans l'open data. Le jeu de données renvoie vers le portail géodésie de l'IGN.</p>
      <div class="actions"><a class="btn" href="${IGN_FICHES}" target="_blank" rel="noopener">Portail géodésie IGN</a></div></div>`;
  }

  show('detail', html);
  if (p.t === 'S') checkFiche(p);
}

async function checkFiche(p) {
  const url = p.f || `${FICHE_BASE}${ficheName(p)}.pdf`;
  let status = ficheCache.get(url);
  if (!status) {
    try {
      const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      status = res.ok ? 'ok' : 'ko';
    } catch {
      status = 'unknown';
    }
    if (status !== 'unknown') ficheCache.set(url, status);
  }
  const box = $('#fiche');
  if (!box || state.selected !== p) return; // l'utilisateur est passé à un autre point
  const name = ficheName(p);
  if (status === 'ok') {
    box.innerHTML = `<div class="fiche-status ok"><span class="pill"></span>Fiche signalétique ${name}</div>
      <div class="actions">
        <button class="btn primary" data-act="view" data-url="${esc(url)}" data-name="${name}"><svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg> Voir la fiche</button>
        <button class="btn" data-act="download" data-url="${esc(url)}" data-name="${name}"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16"/></svg> Télécharger</button>
      </div>`;
  } else if (status === 'ko') {
    box.innerHTML = `<div class="fiche-status ko"><span class="pill"></span>Pas de fiche signalétique</div>
      <p>Aucune fiche PDF n'est disponible pour cette station.</p>`;
  } else {
    box.innerHTML = `<div class="fiche-status unknown"><span class="pill"></span>Fiche ${name} non vérifiée</div>
      <p>Pas de connexion pour vérifier que la fiche existe.</p>
      <div class="actions"><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Essayer d'ouvrir</a></div>`;
  }
}

let pdfjs = null;
let viewerDoc = null, viewerTask = null, viewerZoom = 1, viewerToken = 0;

async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(`${PDFJS}pdf.min.mjs`);
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`;
  }
  return pdfjs;
}

// Les navigateurs mobiles n'affichent pas les PDF dans une page : la fiche est dessinée avec PDF.js.
async function openViewer(url, name) {
  const token = ++viewerToken;
  $('#viewer-title').textContent = `Fiche ${name}`;
  $('#viewer').dataset.url = url;
  $('#viewer').dataset.name = name;
  $('#viewer-pages').innerHTML = '<div class="viewer-msg">Chargement de la fiche…</div>';
  $('#viewer').hidden = false;
  history.pushState({ viewer: true }, '');
  viewerZoom = 1;
  try {
    const lib = await loadPdfjs();
    viewerTask = lib.getDocument({ url });
    const doc = await viewerTask.promise;
    if (token !== viewerToken) return;
    viewerDoc = doc;
    await renderPages(token);
  } catch (e) {
    console.warn(e);
    if (token !== viewerToken) return;
    $('#viewer-pages').innerHTML = `<div class="viewer-msg">Affichage impossible.<br><a href="${esc(url)}" target="_blank" rel="noopener">Ouvrir la fiche dans le navigateur</a></div>`;
  }
}

async function renderPages(token) {
  const box = $('#viewer-pages');
  const width = (box.clientWidth - 16) * viewerZoom;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const frag = document.createDocumentFragment();
  for (let n = 1; n <= viewerDoc.numPages; n++) {
    const page = await viewerDoc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    // résolution doublée pour rester net quand on zoome avec les doigts
    const viewport = page.getViewport({ scale: (width / base.width) * dpr * 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(width)}px`;
    await page.render({ canvas, viewport }).promise;
    if (token !== viewerToken) return;
    frag.append(canvas);
  }
  box.replaceChildren(frag);
  $('#viewer-zoom').textContent = `${Math.round(viewerZoom * 100)} %`;
}

function zoomViewer(f) {
  if (!viewerDoc) return;
  viewerZoom = Math.min(4, Math.max(1, viewerZoom * f));
  renderPages(viewerToken);
}

function closeViewer(fromHistory = false) {
  if ($('#viewer').hidden) return;
  viewerToken++;
  try { viewerTask?.destroy(); } catch { /* rien à libérer */ }
  viewerTask = null;
  viewerDoc = null;
  $('#viewer').hidden = true;
  $('#viewer-pages').replaceChildren();
  if (!fromHistory && history.state?.viewer) history.back();
}

async function downloadFiche(url, name) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.pdf`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

/* ================= Listes : recherche & proximité ================= */

function itemHtml(p, dist) {
  const kind = p.t === 'S' ? 's' : 'r';
  const sub = p.t === 'S' ? `Station · Z ${fmtCoord(p.z)} m` : `Repère · ${p.adr || `Z ${fmtCoord(p.z)} m`}`;
  return `<button class="item" data-i="${state.points.indexOf(p)}">
    <span class="mk mk-${kind}"></span>
    <span class="main"><span class="num">${p.n}</span><span class="sub"> ${esc(sub)}</span></span>
    ${dist != null ? `<span class="dist">${fmtDist(dist)}</span>` : ''}
  </button>`;
}

function search(q) {
  q = q.trim();
  $('#q-clear').dataset.mode = q ? 'clear' : 'search';
  $('#q-clear').setAttribute('aria-label', q ? 'Effacer la recherche' : 'Rechercher');
  if (!q) { state.lastList = null; show('home'); return; }
  const digits = q.replace(/^[sr]\s*/i, '').replace(/[\s.]/g, '');
  let hits;
  if (/^\d+$/.test(digits)) {
    const n = String(parseInt(digits, 10));
    hits = state.points.filter((p) => state.visible[p.t] && String(p.n).startsWith(n));
    hits.sort((a, b) => (String(a.n) === n ? -1 : 0) - (String(b.n) === n ? -1 : 0) || a.n - b.n);
  } else {
    const k = norm(q);
    hits = state.points.filter((p) => state.visible[p.t] && p.t === 'R' && (norm(p.adr).includes(k) || norm(p.sup).includes(k)));
  }
  const total = hits.length;
  hits = hits.slice(0, 50);
  state.lastList = () => search($('#q').value);
  show('results', total
    ? `<div class="list-title"><span>${nfInt.format(total)} résultat${total > 1 ? 's' : ''}${total > 50 ? ' · 50 premiers' : ''}</span></div>${hits.map((p) => itemHtml(p)).join('')}`
    : `<div class="empty">Aucun point visible ne correspond à « ${esc(q)} ».</div>`);
}

function nearby() {
  if (!state.userPos) return;
  const list = state.points
    .filter((p) => state.visible[p.t])
    .map((p) => [p, distance(state.userPos, p)])
    .sort((a, b) => a[1] - b[1])
    .slice(0, 15);
  state.lastList = nearby;
  show('results', `<div class="list-title"><span>Autour de moi</span><button data-act="home">Fermer</button></div>${list.map(([p, d]) => itemHtml(p, d)).join('')}`);
}

function showGeoHelp() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  show('results', `<div class="list-title"><span>Localisation refusée</span><button data-act="home">Fermer</button></div>
    <div class="help">
      <p>Le navigateur a bloqué l'accès à la position pour ce site. Il ne redemande pas tant que l'autorisation n'est pas remise :</p>
      <ol>
        <li><b>Android (Chrome)</b> : touchez l'icône à gauche de l'adresse (ou ⋮ › Infos sur le site${standalone ? ', depuis Chrome' : ''}) › Autorisations › <b>Position › Autoriser</b>.</li>
        <li><b>iPhone (Safari)</b> : Réglages › Confidentialité et sécurité › Service de localisation › <b>Sites web Safari › Lorsque l'app est active</b>, puis « aA » › Réglages du site web › Position › Autoriser.</li>
        <li>Vérifiez aussi que la localisation du téléphone est activée et autorisée pour le navigateur.</li>
      </ol>
      <p>Puis rechargez la page.</p>
    </div>`);
  setSheet('full');
}

function locate(thenList) {
  if (!navigator.geolocation) { toast('Géolocalisation indisponible'); return; }
  $('#locate').classList.add('active');
  toast('Localisation…');
  navigator.geolocation.getCurrentPosition((pos) => {
    state.userPos = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    map.getSource('me').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [state.userPos.lon, state.userPos.lat] }, properties: {} });
    map.flyTo({ center: [state.userPos.lon, state.userPos.lat], zoom: 17, padding: mapPadding() });
    if (thenList) { nearby(); setSheet('half'); }
  }, (err) => {
    $('#locate').classList.remove('active');
    if (err.code === 1) showGeoHelp();
    else toast(err.code === 3 ? 'Position trop longue à obtenir, réessayez' : 'Position introuvable : le GPS du téléphone est-il activé ?');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
}

/* ================= Panneau ================= */

function show(view, html) {
  state.view = view;
  for (const v of ['home', 'results', 'detail']) $(`#${v}`).hidden = v !== view;
  if (html != null) $(`#${view}`).innerHTML = html;
  $('#content').scrollTop = 0;
  $('#panel').dataset.view = view;
  if (view === 'detail') setSheet('fit');
  else if (view === 'home') setSheet('peek');
  else applySheet();
  if (view !== 'detail') deselect();
}

const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
// Positions de la feuille du bas, en px depuis son état déplié. Elles dépendent de la vue :
// recherche → réduite ou ouverte jusqu'aux crédits ; résultats et fiche → réduite, moitié, plein écran.
const SHEET_STATES = { home: ['min', 'peek'], results: ['min', 'half', 'full'], detail: ['min', 'fit', 'full'] };
function sheetOffsets() {
  const panel = $('#panel'), top = panel.getBoundingClientRect().top, h = panel.offsetHeight;
  const below = (sel, pad) => { const e = $(sel); return e ? e.getBoundingClientRect().bottom - top + pad : h; };
  const safe = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
  // Niveau le plus bas : la barre de recherche (ou l'en-tête de la fiche), jamais rien.
  const minH = below(state.view === 'detail' ? '#detail .card-head' : '.search', 12) + safe;
  const peekH = Math.min(h, below('#home', 18) + safe);
  // « fit » : la fiche entière, boutons compris, en laissant toujours le haut de la carte visible.
  const fitH = below('#detail', 8) + safe;
  const maxH = window.innerHeight * 0.72;
  const fit = Math.max(0, h - Math.min(fitH, maxH, h));
  return { min: Math.max(0, h - minH), peek: Math.max(0, h - peekH), half: Math.round(window.innerHeight * 0.40), fit, full: 0 };
}
function allowedSheet() { return SHEET_STATES[state.view] || SHEET_STATES.home; }
function applySheet() {
  const panel = $('#panel');
  if (!isMobile()) { panel.style.transform = ''; return; }
  const allowed = allowedSheet();
  if (!allowed.includes(panel.dataset.state)) panel.dataset.state = allowed[allowed.length - 1 > 0 ? 1 : 0];
  panel.style.transform = `translateY(${sheetOffsets()[panel.dataset.state]}px)`;
}
function setSheet(s) {
  if (!isMobile()) return;
  const allowed = allowedSheet();
  $('#panel').dataset.state = allowed.includes(s) ? s : allowed[allowed.length - 1];
  applySheet();
}
window.addEventListener('resize', applySheet);

function openFromHash() {
  const m = /^#([SR])(\d+)$/i.exec(location.hash);
  if (!m) return;
  const t = m[1].toUpperCase(), n = parseInt(m[2], 10);
  const idx = state.points.findIndex((p) => p.t === t && p.n === n);
  if (idx >= 0) select(idx);
}

/* ================= Événements ================= */

let searchTimer;
$('#q').addEventListener('input', (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search(e.target.value), 120); });
$('#q').addEventListener('focus', () => { if (state.view !== 'home') setSheet('full'); else if ($('#panel').dataset.state === 'min') setSheet('peek'); });
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const first = $('#results .item'); if (first) first.click(); }
  if (e.key === 'Escape') { e.target.value = ''; search(''); }
});
$('#q-clear').addEventListener('click', () => {
  if ($('#q-clear').dataset.mode === 'clear') { $('#q').value = ''; search(''); }
  $('#q').focus();
});

for (const [id, t] of [['#f-s', 'S'], ['#f-r', 'R']]) {
  $(id).addEventListener('change', (e) => {
    state.visible[t] = e.target.checked;
    applyFilters();
    if (state.view === 'results' && state.lastList) state.lastList();
  });
}

$('#content').addEventListener('click', (e) => {
  const item = e.target.closest('.item');
  if (item) { $('#q').blur(); select(+item.dataset.i); return; }
  const c = e.target.closest('[data-copy]');
  if (c) {
    copy(c.dataset.copy, c.dataset.what);
    c.classList.add('copied');
    setTimeout(() => c.classList.remove('copied'), 900);
    return;
  }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  if (act.dataset.act === 'view') openViewer(act.dataset.url, act.dataset.name);
  if (act.dataset.act === 'download') downloadFiche(act.dataset.url, act.dataset.name);
  if (act.dataset.act === 'close') { if (state.lastList) state.lastList(); else show('home'); }
  if (act.dataset.act === 'home') { state.lastList = null; $('#q').value = ''; search(''); }
});

$('#locate').addEventListener('click', () => locate(false));
$('#locate-list').addEventListener('click', () => locate(true));
$('#zoom-in').addEventListener('click', () => map.zoomIn());
$('#zoom-out').addEventListener('click', () => map.zoomOut());
$('#refresh').addEventListener('click', () => refresh(true));

// Fond de plan
$('#bm-toggle').addEventListener('click', () => {
  const m = $('#bm-menu');
  m.hidden = !m.hidden;
  $('#bm-toggle').setAttribute('aria-expanded', String(!m.hidden));
});
document.addEventListener('click', (e) => { if (!e.target.closest('.basemap')) { $('#bm-menu').hidden = true; $('#bm-toggle').setAttribute('aria-expanded', 'false'); } });
for (const b of document.querySelectorAll('[data-bm]')) {
  b.addEventListener('click', () => {
    const ortho = b.dataset.bm === 'ortho';
    for (const o of document.querySelectorAll('[data-bm]')) { o.classList.toggle('on', o === b); o.setAttribute('aria-checked', String(o === b)); }
    map.setLayoutProperty('ortho', 'visibility', ortho ? 'visible' : 'none');
    $('#ortho-opacity-wrap').hidden = !ortho;
    localStorage.setItem('sigmap-bm', b.dataset.bm);
  });
}
$('#ortho-opacity').addEventListener('input', (e) => map.setPaintProperty('ortho', 'raster-opacity', e.target.value / 100));
map.once('load', () => { if (localStorage.getItem('sigmap-bm') === 'ortho') document.querySelector('[data-bm="ortho"]').click(); });

// Visionneuse
$('#viewer-close').addEventListener('click', () => closeViewer());
$('#viewer-in').addEventListener('click', () => zoomViewer(1.5));
$('#viewer-out').addEventListener('click', () => zoomViewer(1 / 1.5));
$('#viewer-dl').addEventListener('click', () => downloadFiche($('#viewer').dataset.url, $('#viewer').dataset.name));
window.addEventListener('popstate', () => closeViewer(true)); // bouton « retour » du téléphone
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#viewer').hidden) closeViewer(); });

// Feuille du bas (mobile) : elle suit le doigt, puis se cale sur la position la plus proche (ou dans le sens du geste).
(() => {
  const panel = $('#panel');
  let drag = null, justDragged = false;

  panel.addEventListener('pointerdown', (e) => {
    if (!isMobile() || e.button > 0) return;
    // zones de saisie : poignée, recherche (hors champ), filtres et en-tête de fiche ; le reste du contenu défile normalement
    if (e.target.closest('input') || (e.target.closest('#content') && !e.target.closest('.card-head'))) return;
    const start = sheetOffsets()[panel.dataset.state] ?? 0;
    drag = { id: e.pointerId, y0: e.clientY, start, cur: start, moved: false, t: performance.now(), v: 0, lastY: e.clientY };
  });

  panel.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!drag.moved) {
      if (Math.abs(dy) < 6) return;
      drag.moved = true;
      try { panel.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
      panel.classList.add('dragging');
      if (document.activeElement?.id === 'q') document.activeElement.blur();
    }
    const now = performance.now();
    drag.v = (e.clientY - drag.lastY) / Math.max(1, now - drag.t); // px/ms, positif vers le bas
    drag.t = now; drag.lastY = e.clientY;
    const o = sheetOffsets(), allowed = allowedSheet();
    const lo = Math.min(...allowed.map((k) => o[k])), hi = Math.max(...allowed.map((k) => o[k]));
    const raw = drag.start + dy;
    // au-delà des butées, la feuille résiste (effet élastique)
    drag.cur = raw < lo ? lo - (lo - raw) * 0.25 : raw > hi ? hi + (raw - hi) * 0.25 : raw;
    panel.style.transform = `translateY(${drag.cur}px)`;
  });

  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.moved) {
      if (e.target.closest('#handle')) {
        const allowed = allowedSheet();
        setSheet(allowed[(allowed.indexOf(panel.dataset.state) + 1) % allowed.length]);
      }
      return;
    }
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 50);
    panel.classList.remove('dragging');
    const o = sheetOffsets();
    const allowed = allowedSheet().slice().sort((x, y) => o[x] - o[y]); // du plus haut au plus bas
    let target;
    if (Math.abs(d.v) > 0.5) {
      // geste rapide : on va dans le sens du geste
      target = d.v < 0 ? allowed.slice().reverse().find((k) => o[k] < d.cur - 10) ?? allowed[0]
                       : allowed.find((k) => o[k] > d.cur + 10) ?? allowed[allowed.length - 1];
    } else {
      target = allowed.reduce((best, k) => (Math.abs(o[k] - d.cur) < Math.abs(o[best] - d.cur) ? k : best), allowed[0]);
    }
    setSheet(target);
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
  // un glissé ne doit pas déclencher de clic (filtre, résultat…)
  panel.addEventListener('click', (e) => { if (justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
// Dès qu'on manipule la carte, le panneau se range : la barre de recherche seule (ou l'en-tête de la fiche).
map.on('movestart', (e) => {
  if (!e.originalEvent || !isMobile()) return;
  const panel = $('#panel');
  if (panel.classList.contains('dragging')) return;
  if (state.view === 'detail') { if (panel.dataset.state === 'full') setSheet('fit'); }
  else if (panel.dataset.state !== 'min') setSheet('min');
});
map.on('load', () => setTimeout(applySheet, 0));

window.addEventListener('hashchange', openFromHash);

// Application installable et utilisable hors connexion
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// position initiale de la feuille du bas, sans attendre la carte
requestAnimationFrame(applySheet);

// La fiche grandit quand la vérification du PDF ajoute ses boutons : on réajuste la hauteur.
new ResizeObserver(() => {
  const panel = $('#panel');
  if (state.view === 'detail' && panel.dataset.state === 'fit' && !panel.classList.contains('dragging')) applySheet();
}).observe($('#detail'));
