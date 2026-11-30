import {validatedContour} from './contourGeometry.js';

// Calibre por silueta + profundidad LiDAR (lidar-silueta-v2).
// 1) Se ajusta un círculo al contorno de la fruta (sin la corona) en la grilla de profundidad.
// 2) Se mide con LiDAR la distancia al frente de la fruta dentro de ese círculo.
// 3) Una esfera vista en perspectiva cumple R = k·Z·(k + √(k²+1)), k = radio_px / f.
// Mismo principio que la función medir_calibre_lidar de Supabase, con ajuste de círculo
// en vez de ancho de caja, para tolerar frutas giradas y la corona.
export const METHOD = 'lidar-silueta-v2';
const MIN_MM = 35, MAX_MM = 125;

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

export function estimateLidarDiameter(metadata, contour, crownExclusion = null) {
  const metaError = validMetadata(metadata);
  if (metaError) return bad('unavailable', metaError);
  const ring = validatedContour(contour);
  if (!ring) return bad('unavailable', 'no_contour');
  const {width: w, height: h, depth_mm: depth, confidence, intrinsics: k} = metadata;

  // Contorno a píxeles de la grilla de profundidad
  let pts = ring.map(p => ({x: p.x * w / 1000, y: p.y * h / 1000}));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  if (Math.min(...xs) <= 0.5 || Math.max(...xs) >= w - 1.5 || Math.min(...ys) <= 0.5 || Math.max(...ys) >= h - 1.5)
    return bad('revisar', 'clipped_contour');

  // Sacar la corona: puntos cerca del polígono de la corona (coordenadas 0..1 de la imagen)
  if (Array.isArray(crownExclusion) && crownExclusion.length >= 3) {
    const crown = crownExclusion.map(p => ({x: p.x * w, y: p.y * h}));
    const ccx = crown.reduce((s, p) => s + p.x, 0) / crown.length;
    const ccy = crown.reduce((s, p) => s + p.y, 0) / crown.length;
    const cr = Math.max(...crown.map(p => Math.hypot(p.x - ccx, p.y - ccy)));
    const kept = pts.filter(p => Math.hypot(p.x - ccx, p.y - ccy) > cr * 1.35);
    if (kept.length >= pts.length * 0.5) pts = kept;
  }

  // Ajuste robusto: se descartan bultos (pedúnculo, hojas) y se reajusta
  let circle = fitCircle(pts);
  if (!circle) return bad('revisar', 'irregular_contour');
  for (let iter = 0; iter < 2; iter++) {
    const res = pts.map(p => residual(circle, p));
    const lim = Math.max(median(res) * 2.5, circle.r * 0.03);
    const kept = pts.filter((p, i) => res[i] <= lim);
    if (kept.length < pts.length * 0.6) break;
    pts = kept;
    circle = fitCircle(pts) || circle;
  }
  if (circle.r < 8) return bad('revisar', 'fruit_too_small', {radius_px: circle.r});
  const rms = Math.sqrt(pts.reduce((s, p) => s + residual(circle, p) ** 2, 0) / pts.length);
  if (rms / circle.r > 0.07) return bad('revisar', 'irregular_contour', {fit_rms_rel: rms / circle.r});
  const bins = new Set(pts.map(p => Math.floor(((Math.atan2(p.y - circle.cy, p.x - circle.cx) + Math.PI) / (2 * Math.PI)) * 36) % 36));
  if (bins.size < 22) return bad('revisar', 'incomplete_contour', {angular_coverage: bins.size / 36});

  // Profundidad del frente de la fruta dentro del 60% central del círculo
  const zs = [];
  let candidates = 0;
  const rr = circle.r * 0.6;
  for (let y = Math.max(0, Math.floor(circle.cy - rr)); y <= Math.min(h - 1, Math.ceil(circle.cy + rr)); y++) {
    for (let x = Math.max(0, Math.floor(circle.cx - rr)); x <= Math.min(w - 1, Math.ceil(circle.cx + rr)); x++) {
      if ((x + 0.5 - circle.cx) ** 2 + (y + 0.5 - circle.cy) ** 2 > rr * rr) continue;
      candidates++;
      const i = y * w + x, z = depth[i];
      if (confidence[i] === 2 && Number.isFinite(z) && z >= 150 && z <= 1500) zs.push(z);
    }
  }
  if (zs.length < 12 || zs.length < candidates * 0.5) return bad('revisar', 'low_confidence', {samples: zs.length});
  zs.sort((a, b) => a - b);
  const q = f => zs[Math.floor((zs.length - 1) * f)];
  const zFront = q(0.05);
  // La superficie visible de una fruta de ~80 mm no varía más de ~45 mm; más que eso es fondo
  if (q(0.9) - zFront > 60) return bad('revisar', 'mixed_depth', {depth_spread_mm: q(0.9) - zFront});

  const f = (k.fx + k.fy) / 2;
  const kk = circle.r / f;
  const diameter = 2 * kk * zFront * (kk + Math.sqrt(kk * kk + 1));
  const result = {
    method: METHOD,
    diameter_mm: Math.round(diameter * 10) / 10,
    z_front_mm: Math.round(zFront),
    radius_px: Math.round(circle.r * 100) / 100,
    fit_rms_rel: Math.round(rms / circle.r * 1000) / 1000,
    angular_coverage: Math.round(bins.size / 36 * 100) / 100,
    samples: zs.length,
  };
  if (!Number.isFinite(diameter) || diameter < MIN_MM || diameter > MAX_MM) return {...result, status: 'revisar', reason: 'out_of_range'};
  return {...result, status: 'ok'};
}

// Recalcula para mostrar fotos guardadas sin calibre (no reanaliza ni pisa medidas existentes).
export function photoWithDiameterEstimates(photo) {
  return {...photo, fruits: (photo.fruits || []).map(fruit => {
    if (Number.isFinite(fruit.diameter_mm) && fruit.diameter_mm > 0) return fruit;
    if (fruit.localization_status !== 'located') return fruit;
    const est = estimateLidarDiameter(photo.capture_metadata, fruit.body_contour, fruit.crown_exclusion);
    return est.status === 'ok'
      ? {...fruit, diameter_mm: est.diameter_mm, diameter_source: METHOD, lidar_silueta: est}
      : {...fruit, lidar_silueta: est};
  })};
}
