import {validatedContour} from './contourGeometry.js';

// Calibre por silueta + profundidad LiDAR (lidar-silueta-v3).
// El calibre comercial es el diámetro ecuatorial (perpendicular al eje cáliz-pedúnculo).
// La foto no siempre es desde arriba: la fruta puede verse de costado o inclinada.
// 1) Se corrige la perspectiva rotando una cámara virtual para que mire al centro de la fruta
//    (una fruta fuera del centro de la foto se ve estirada).
// 2) Se ajusta una elipse al contorno, sin la corona.
// 3) Si se ve la corona, el eje de la fruta va del centro a la corona y el calibre es el ancho
//    de la elipse perpendicular a ese eje. Si no se ve (foto de arriba o de abajo), el calibre es
//    el eje mayor: en una granada achatada el ecuador siempre es el contorno más ancho.
// 4) Con la distancia LiDAR al frente de la fruta se pasa de píxeles a mm:
//    R = k·Z·(k + √(k²+1)), k = semiancho_px / f.
export const METHOD = 'lidar-silueta-v3';
const MIN_MM = 35, MAX_MM = 125;
const POLAR_RATIO = 0.9; // largo/diámetro típico de granada Wonderful

const REASONS = {
  missing_depth: 'sin LiDAR',
  invalid_depth: 'datos de profundidad inválidos',
  no_contour: 'sin contorno',
  clipped_contour: 'fruta cortada en el borde',
  fruit_too_small: 'fruta muy chica en la foto',
  irregular_contour: 'contorno irregular',
  incomplete_contour: 'contorno incompleto',
  low_confidence: 'poco LiDAR sobre la fruta',
  mixed_depth: 'fondo mezclado con la fruta',
  out_of_range: 'calibre fuera de rango',
};
export const reasonText = r => REASONS[r] || r || '';

const bad = (status, reason, extra = {}) => ({status, reason, method: METHOD, ...extra});

function validMetadata(m) {
  if (!m || m.source !== 'arkit-scene-depth' || m.version !== 1 || m.orientation !== 'portrait-clockwise') return 'missing_depth';
  const {width: w, height: h, depth_mm: depth, confidence, intrinsics: k} = m;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w * h > 100000 ||
      !Array.isArray(depth) || depth.length !== w * h || !Array.isArray(confidence) || confidence.length !== w * h ||
      !k || !['fx', 'fy', 'cx', 'cy'].every(key => Number.isFinite(k[key])) || k.fx <= 0 || k.fy <= 0 ||
      !Number.isFinite(m.image_width) || !Number.isFinite(m.image_height) ||
      Math.abs(m.image_width / m.image_height - w / h) > 0.02) return 'invalid_depth';
  return null;
}

// Ajuste algebraico de círculo (Kåsa): x²+y²+Dx+Ey+F=0
export function fitCircle(points) {
  if (points.length < 8) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const {x, y} of points) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
  }
  const n = points.length;
  // [sxx sxy sx][D]   [-sxz]
  // [sxy syy sy][E] = [-syz]
  // [sx  sy  n ][F]   [-sz ]
  const A = [[sxx, sxy, sx, -sxz], [sxy, syy, sy, -syz], [sx, sy, n, -sz]];
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 3; r++) if (r !== c) {
      const f = A[r][c] / A[c][c];
      for (let j = c; j < 4; j++) A[r][j] -= f * A[c][j];
    }
  }
  const D = A[0][3] / A[0][0], E = A[1][3] / A[1][1], F = A[2][3] / A[2][2];
  const cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  return {cx, cy, r: Math.sqrt(r2)};
}

const residual = (c, p) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r);
const median = v => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Ajuste de cónica A x² + B xy + C y² + D x + E y = 1 (puntos centrados). Devuelve elipse.
export function fitEllipse(points) {
  if (points.length < 10) return null;
  const mx = points.reduce((t, p) => t + p.x, 0) / points.length, my = points.reduce((t, p) => t + p.y, 0) / points.length;
  const sc = points.reduce((t, p) => t + Math.hypot(p.x - mx, p.y - my), 0) / points.length || 1;
  const N = Array.from({length: 5}, () => Array(6).fill(0));
  for (const p of points) {
    const x = (p.x - mx) / sc, y = (p.y - my) / sc, row = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) N[i][j] += row[i] * row[j]; N[i][5] += row[i]; }
  }
  for (let c = 0; c < 5; c++) {
    let piv = c;
    for (let r = c + 1; r < 5; r++) if (Math.abs(N[r][c]) > Math.abs(N[piv][c])) piv = r;
    if (Math.abs(N[piv][c]) < 1e-12) return null;
    [N[c], N[piv]] = [N[piv], N[c]];
    for (let r = 0; r < 5; r++) if (r !== c) { const f = N[r][c] / N[c][c]; for (let j = c; j < 6; j++) N[r][j] -= f * N[c][j]; }
  }
  const [A, B, C, D, E] = N.map((r, i) => r[5] / r[i]);
  const det = 4 * A * C - B * B;
  if (!(det > 0)) return null;
  const x0 = (B * E - 2 * C * D) / det, y0 = (B * D - 2 * A * E) / det;
  const k = 1 - (A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0); // A(x-x0)²+... = k
  if (!(k > 0)) return null;
  // Matriz de forma Q (en píxeles): (p-c)ᵀ Q (p-c) = 1
  const q11 = A / k / sc / sc, q12 = B / 2 / k / sc / sc, q22 = C / k / sc / sc;
  const tr = q11 + q22, dt = q11 * q22 - q12 * q12, disc = Math.sqrt(Math.max(0, tr * tr / 4 - dt));
  const lmin = tr / 2 - disc, lmax = tr / 2 + disc;
  if (!(lmin > 0)) return null;
  return {cx: mx + x0 * sc, cy: my + y0 * sc, q11, q12, q22, a: 1 / Math.sqrt(lmin), b: 1 / Math.sqrt(lmax),
    // semiancho de la elipse medido a lo largo de la dirección unitaria (vx,vy)
    halfWidth(vx, vy) { return Math.sqrt((q22 * vx * vx - 2 * q12 * vx * vy + q11 * vy * vy) / dt); }};
}
const ellipseResidual = (e, p) => {
  const dx = p.x - e.cx, dy = p.y - e.cy;
  return Math.abs(Math.sqrt(e.q11 * dx * dx + 2 * e.q12 * dx * dy + e.q22 * dy * dy) - 1) * (e.a + e.b) / 2;
};

// Rotación que lleva el rayo unitario c al eje óptico (0,0,1) (Rodrigues).
function rotationTo(c) {
  const [x, y, z] = c, s = Math.hypot(x, y);
  if (s < 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const kx = y / s, ky = -x / s, cos = z, sin = s; // eje = c × z normalizado
  const t = 1 - cos;
  return [[cos + kx * kx * t, kx * ky * t, ky * sin], [kx * ky * t, cos + ky * ky * t, -kx * sin], [-ky * sin, kx * sin, cos]];
}
const mul = (R, v) => R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

export function estimateLidarDiameter(metadata, contour, crownExclusion = null) {
  const metaError = validMetadata(metadata);
  if (metaError) return bad('unavailable', metaError);
  const ring = validatedContour(contour);
  if (!ring) return bad('unavailable', 'no_contour');
  const {width: w, height: h, depth_mm: depth, confidence, intrinsics: k} = metadata;
  const f = (k.fx + k.fy) / 2;

  const grid = ring.map(p => ({x: p.x * w / 1000, y: p.y * h / 1000}));
  const xs = grid.map(p => p.x), ys = grid.map(p => p.y);
  if (Math.min(...xs) <= 0.5 || Math.max(...xs) >= w - 1.5 || Math.min(...ys) <= 0.5 || Math.max(...ys) >= h - 1.5)
    return bad('revisar', 'clipped_contour');

  // 1) Cámara virtual mirando al centro de la fruta
  const ray = p => [(p.x - k.cx) / k.fx, (p.y - k.cy) / k.fy, 1];
  const gx = xs.reduce((t, v) => t + v, 0) / xs.length, gy = ys.reduce((t, v) => t + v, 0) / ys.length;
  const c0 = ray({x: gx, y: gy}), n0 = Math.hypot(...c0);
  const R = rotationTo(c0.map(v => v / n0));
  const toVirtual = p => { const r = mul(R, ray(p)); return {x: f * r[0] / r[2], y: f * r[1] / r[2]}; };
  let pts = grid.map(toVirtual);

  // Corona: se sacan sus puntos del contorno y se guarda su centro (eje de la fruta)
  let crownCenter = null;
  if (Array.isArray(crownExclusion) && crownExclusion.length >= 3) {
    const crown = crownExclusion.map(p => toVirtual({x: p.x * w, y: p.y * h}));
    crownCenter = {x: crown.reduce((t, p) => t + p.x, 0) / crown.length, y: crown.reduce((t, p) => t + p.y, 0) / crown.length};
    const cr = Math.max(...crown.map(p => Math.hypot(p.x - crownCenter.x, p.y - crownCenter.y)));
    const kept = pts.filter(p => Math.hypot(p.x - crownCenter.x, p.y - crownCenter.y) > cr * 1.35);
    if (kept.length >= pts.length * 0.5) pts = kept;
  }

  // 2) Elipse robusta (se descartan bultos: pedúnculo, hojas, sombra)
  let ell = fitEllipse(pts);
  if (!ell) return bad('revisar', 'irregular_contour');
  for (let iter = 0; iter < 3; iter++) {
    const res = pts.map(p => ellipseResidual(ell, p));
    const lim = Math.max([...res].sort((x, y) => x - y)[Math.floor(res.length / 2)] * 2.5, ell.a * 0.025);
    const kept = pts.filter((p, i) => res[i] <= lim);
    if (kept.length < pts.length * 0.6 || kept.length === pts.length) break;
    pts = kept;
    ell = fitEllipse(pts) || ell;
  }
  if (ell.b < 8) return bad('revisar', 'fruit_too_small', {radius_px: ell.b});
  const rms = Math.sqrt(pts.reduce((t, p) => t + ellipseResidual(ell, p) ** 2, 0) / pts.length);
  const meanR = (ell.a + ell.b) / 2;
  if (rms / meanR > 0.06) return bad('revisar', 'irregular_contour', {fit_rms_rel: rms / meanR});
  if (ell.b / ell.a < 0.6) return bad('revisar', 'irregular_contour', {aspect: ell.b / ell.a});
  const bins = new Set(pts.map(p => Math.floor(((Math.atan2(p.y - ell.cy, p.x - ell.cx) + Math.PI) / (2 * Math.PI)) * 36) % 36));
  if (bins.size < 20) return bad('revisar', 'incomplete_contour', {angular_coverage: bins.size / 36});

  // 3) Ancho ecuatorial según la vista
  let halfPx = ell.a, view = 'arriba';
  if (crownCenter) {
    const ux = crownCenter.x - ell.cx, uy = crownCenter.y - ell.cy, un = Math.hypot(ux, uy);
    if (un > ell.b * 0.45) {
      halfPx = ell.halfWidth(-uy / un, ux / un); // perpendicular al eje centro→corona
      view = un > ell.b * 0.85 ? 'costado' : 'inclinada';
    }
  }
  if (view === 'arriba' && ell.b / ell.a < 0.93) view = 'costado-sin-corona';

  // 4) Profundidad al frente de la fruta, alrededor del centro de la elipse (en la grilla original)
  const back = mul(R.map((_, i) => R.map(r => r[i])), [ell.cx / f, ell.cy / f, 1]); // Rᵀ
  const ccx = k.cx + k.fx * back[0] / back[2], ccy = k.cy + k.fy * back[1] / back[2];
  const zs = [];
  let candidates = 0;
  const rr = ell.b * 0.6;
  for (let y = Math.max(0, Math.floor(ccy - rr)); y <= Math.min(h - 1, Math.ceil(ccy + rr)); y++) {
    for (let x = Math.max(0, Math.floor(ccx - rr)); x <= Math.min(w - 1, Math.ceil(ccx + rr)); x++) {
      if ((x + 0.5 - ccx) ** 2 + (y + 0.5 - ccy) ** 2 > rr * rr) continue;
      candidates++;
      const i = y * w + x, z = depth[i];
      // distancia a lo largo del rayo (no solo la coordenada z)
      if (confidence[i] === 2 && Number.isFinite(z) && z >= 150 && z <= 1500) zs.push(z * Math.hypot(...ray({x: x + 0.5, y: y + 0.5})));
    }
  }
  if (zs.length < 12 || zs.length < candidates * 0.5) return bad('revisar', 'low_confidence', {samples: zs.length});
  zs.sort((x, y) => x - y);
  const q = t => zs[Math.floor((zs.length - 1) * t)];
  const zFront = q(0.05);
  if (q(0.9) - zFront > 60) return bad('revisar', 'mixed_depth', {depth_spread_mm: q(0.9) - zFront});

  // El centro de la fruta está detrás del frente a la distancia del semieje que apunta a la cámara:
  // el ecuatorial si se ve de costado, el polar (~0,9 del ecuatorial en Wonderful) si se ve de arriba.
  const rho = view === 'arriba' ? POLAR_RATIO : view === 'inclinada' ? (1 + POLAR_RATIO) / 2 : 1;
  const kk = halfPx / f;
  const diameter = 2 * kk * zFront / (Math.sqrt(1 + kk * kk) - kk * rho);
  const result = {
    method: METHOD,
    diameter_mm: Math.round(diameter * 10) / 10,
    view,
    aspect: Math.round(ell.b / ell.a * 1000) / 1000,
    off_center_deg: Math.round(Math.acos(1 / n0) * 180 / Math.PI * 10) / 10,
    z_front_mm: Math.round(zFront),
    half_width_px: Math.round(halfPx * 100) / 100,
    fit_rms_rel: Math.round(rms / meanR * 1000) / 1000,
    angular_coverage: Math.round(bins.size / 36 * 100) / 100,
    samples: zs.length,
  };
  if (!Number.isFinite(diameter) || diameter < MIN_MM || diameter > MAX_MM) return {...result, status: 'revisar', reason: 'out_of_range'};
  return {...result, status: 'ok'};
}

// Recalcula para mostrar fotos guardadas sin calibre (no reanaliza ni pisa medidas existentes).
export function photoWithDiameterEstimates(photo) {
  return {...photo, fruits: (photo.fruits || []).map(fruit => {
    const recalc = fruit.diameter_source === 'lidar-silueta-v2' || fruit.diameter_source === 'lidar-silueta-v1';
    if (Number.isFinite(fruit.diameter_mm) && fruit.diameter_mm > 0 && !recalc) return fruit;
    if (fruit.localization_status !== 'located') return fruit;
    const est = estimateLidarDiameter(photo.capture_metadata, fruit.body_contour, fruit.crown_exclusion);
    return est.status === 'ok'
      ? {...fruit, diameter_mm: est.diameter_mm, diameter_source: METHOD, lidar_silueta: est}
      : {...fruit, lidar_silueta: est};
  })};
}
