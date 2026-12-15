// Petites surprises de calendrier. Purement décoratif : les points gardent leur position,
// leur zone de clic et leur distinction station / repère (rond ou carré contre triangle).
// Aperçu à toute date : ?fete=paques | noel | halloween | juillet

const SIZE = 48;

function canvas(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d');
  g.lineJoin = 'round'; g.lineCap = 'round';
  draw(g, SIZE);
  return g.getImageData(0, 0, SIZE, SIZE);
}

const INK = '#1a1a1d';

function egg(fill, band) {
  return canvas((g, s) => {
    const cx = s / 2, cy = s / 2 + 2;
    const path = () => { g.beginPath(); g.ellipse(cx, cy, 13, 17, 0, 0, Math.PI * 2); };
    path(); g.fillStyle = fill; g.fill();
    g.save(); path(); g.clip();
    g.strokeStyle = band; g.lineWidth = 3.2; g.beginPath();
    for (let x = 0; x <= s; x += 6) g.lineTo(x, cy + (x / 6 % 2 ? -3 : 3));
    g.stroke();
    g.fillStyle = band;
    for (const [x, y] of [[cx - 5, cy - 9], [cx + 5, cy - 7], [cx, cy + 9]]) { g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
    g.restore();
    path(); g.strokeStyle = INK; g.lineWidth = 3; g.stroke();
  });
}

function gift(fill, ribbon) {
  return canvas((g, s) => {
    const x = 9, y = 15, w = s - 18, h = s - 22;
    g.fillStyle = fill; g.fillRect(x, y, w, h);
    g.fillStyle = ribbon; g.fillRect(s / 2 - 3, y, 6, h); g.fillRect(x, y + h / 2 - 3, w, 6);
    g.strokeStyle = INK; g.lineWidth = 3; g.strokeRect(x, y, w, h);
    g.strokeStyle = ribbon; g.lineWidth = 3.5;
    g.beginPath(); g.ellipse(s / 2 - 6, y - 5, 6, 4, -0.5, 0, 7); g.stroke();
    g.beginPath(); g.ellipse(s / 2 + 6, y - 5, 6, 4, 0.5, 0, 7); g.stroke();
  });
}

function tree() {
  return canvas((g, s) => {
    g.beginPath(); g.moveTo(s / 2, 7); g.lineTo(s - 6, s - 9); g.lineTo(6, s - 9); g.closePath();
    g.fillStyle = '#1f7a4d'; g.fill(); g.strokeStyle = INK; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#f2b705';
    for (const [x, y] of [[s / 2 - 6, s - 16], [s / 2 + 7, s - 19], [s / 2, s - 27]]) { g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); }
  });
}

function pumpkin() {
  return canvas((g, s) => {
    const cy = s / 2 + 3;
    g.fillStyle = '#e8741a'; g.strokeStyle = INK; g.lineWidth = 3;
    g.beginPath(); g.ellipse(s / 2, cy, 17, 14, 0, 0, 7); g.fill(); g.stroke();
    g.lineWidth = 2; g.beginPath(); g.ellipse(s / 2, cy, 6, 14, 0, 0, 7); g.stroke();
    g.strokeStyle = '#2e6b2e'; g.lineWidth = 4; g.beginPath(); g.moveTo(s / 2, cy - 13); g.lineTo(s / 2 + 3, cy - 20); g.stroke();
  });
}

function ghostTri() {
  return canvas((g, s) => {
    g.beginPath(); g.moveTo(s / 2, 6); g.lineTo(s - 6, s - 8); g.lineTo(6, s - 8); g.closePath();
    g.fillStyle = '#7d3cbf'; g.fill(); g.strokeStyle = INK; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#ffffff';
    for (const x of [s / 2 - 4, s / 2 + 4]) { g.beginPath(); g.arc(x, s - 20, 2.2, 0, 7); g.fill(); }
  });
}

function dot(fill) {
  return canvas((g, s) => {
    g.beginPath(); g.arc(s / 2, s / 2, 13, 0, 7);
    g.fillStyle = fill; g.fill(); g.strokeStyle = fill === '#ffffff' ? INK : '#ffffff'; g.lineWidth = 3; g.stroke();
  });
}

const THEMES = {
  paques: {
    stations: [egg('#f7c6d9', '#7d3cbf'), egg('#bfe6c8', '#e8741a'), egg('#c9d8f7', '#d6336c'), egg('#fff2b2', '#1f7a4d')],
    msg: 'Poisson d’avril ! Les stations ont pondu.',
  },
  noel: {
    stations: [gift('#c62828', '#f2b705'), gift('#1f7a4d', '#ffffff'), gift('#1565c0', '#f2b705'), gift('#f2b705', '#c62828')],
    reperes: tree(),
    msg: 'Joyeuses fêtes, bon courage aux équipes sur le terrain !',
    snow: true,
  },
  halloween: {
    stations: [pumpkin()],
    reperes: ghostTri(),
    msg: 'Bouh ! Les repères ont viré au violet.',
  },
  juillet: {
    stations: [dot('#1d3f9a'), dot('#ffffff'), dot('#d52b1e')],
    msg: 'Bon 14 Juillet !',
  },
};

export function currentTheme(now = new Date()) {
  const forced = new URLSearchParams(location.search).get('fete');
  if (forced && THEMES[forced]) return forced;
  const m = now.getMonth() + 1, d = now.getDate();
  if (m === 4 && d === 1) return 'paques';
  if (m === 12 && d >= 24) return 'noel';
  if (m === 10 && d === 31) return 'halloween';
  if (m === 7 && d === 14) return 'juillet';
  return null;
}

// À appeler une fois les couches « stations » (cercles) et « reperes » (symboles) créées.
export function applyTheme(map, { minzoom, toast }) {
  const name = currentTheme();
  if (!name) return null;
  const t = THEMES[name];
  const size = ['interpolate', ['linear'], ['zoom'], minzoom, 0.5, 16, 0.72, 19, 0.9];

  t.stations.forEach((img, k) => map.addImage(`fx-s${k}`, img, { pixelRatio: 2 }));
  const pick = t.stations.length > 1
    ? ['concat', 'fx-s', ['to-string', ['%', ['get', 'i'], t.stations.length]]]
    : 'fx-s0';
  // La couche « stations » reste en place (invisible) pour la sélection au doigt.
  map.setPaintProperty('stations', 'circle-opacity', 0);
  map.setPaintProperty('stations', 'circle-stroke-opacity', 0);
  map.addLayer({
    id: 'stations-fx', type: 'symbol', source: 'pts', minzoom, filter: ['==', ['get', 't'], 'S'],
    layout: { 'icon-image': pick, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': size },
  }, 'reperes');

  if (t.reperes) {
    map.addImage('fx-r', t.reperes, { pixelRatio: 2 });
    map.setLayoutProperty('reperes', 'icon-image', 'fx-r');
  }

  const key = `sigmap-fete-${name}-${new Date().getFullYear()}`;
  try {
    if (!localStorage.getItem(key)) { localStorage.setItem(key, '1'); setTimeout(() => toast(t.msg), 1200); }
  } catch { /* stockage indisponible : pas de message */ }

  if (t.snow) snow();
  return name;
}

// Neige légère pendant une dizaine de secondes, sans bloquer la carte.
function snow() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'fx-snow';
  c.setAttribute('aria-hidden', 'true');
  document.body.append(c);
  const g = c.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const resize = () => { c.width = innerWidth * dpr; c.height = innerHeight * dpr; };
  resize(); addEventListener('resize', resize);
  const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random() * -1, r: 1 + Math.random() * 2.4, v: 0.04 + Math.random() * 0.06, w: Math.random() * 6 }));
  const end = performance.now() + 11000;
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(50, now - last) / 1000; last = now;
    const fade = Math.max(0, Math.min(1, (end - now) / 2000));
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = `rgba(255,255,255,${0.9 * fade})`;
    g.strokeStyle = `rgba(0,0,0,${0.18 * fade})`;
    for (const f of flakes) {
      f.y += f.v * dt * 4; f.w += dt;
      if (f.y > 1.05) { f.y = -0.05; f.x = Math.random(); }
      const x = (f.x + Math.sin(f.w) * 0.01) * c.width, y = f.y * c.height;
      g.beginPath(); g.arc(x, y, f.r * dpr, 0, 7); g.fill(); g.stroke();
    }
    if (now < end) requestAnimationFrame(frame);
    else { c.remove(); removeEventListener('resize', resize); }
  };
  requestAnimationFrame(frame);
}
