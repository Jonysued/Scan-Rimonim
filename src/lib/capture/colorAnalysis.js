// Color medido sobre los píxeles reales de la cáscara, dentro del contorno de la fruta
// y sin la corona. Se usa CIELAB: a* mide rojo-verde y es estable con cambios de brillo.
export const COLOR_CONFIG = {
  shrink: 0.85, // achicar el contorno hacia el centro: evita borde, sombra y fondo
  minL: 12, // sombras profundas
  maxLForLowChroma: 88, // brillos especulares
  lowChroma: 12,
  redMinA: 20,
  redHueMin: -30,
  redHueMax: 60,
  rosadoMin: 25, // % de cobertura roja: <25 verde, 25-60 rosado, >=60 rojo
  rojoMin: 60,
  rojoOscuroMin: 85,
  rojoOscuroMaxL: 38,
  rojoMaxL: 52,
};

const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export function rgbToLab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

// pixels: RGBA de la imagen; contour en 0..1000; crown en 0..1 (opcional).
export function analyzeContourColor(pixels, W, H, contour, crown = null, cfg = COLOR_CONFIG) {
  if (!Array.isArray(contour) || contour.length < 12) return null;
  const pts = contour.map(p => ({x: p.x * W / 1000, y: p.y * H / 1000}));
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const poly = pts.map(p => ({x: cx + (p.x - cx) * cfg.shrink, y: cy + (p.y - cy) * cfg.shrink}));
  const crownPoly = Array.isArray(crown) && crown.length >= 3 ? crown.map(p => ({x: p.x * W, y: p.y * H})) : null;
  const xs = poly.map(p => p.x), ys = poly.map(p => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 120));
  let valid = 0, red = 0;
  const redL = [], allA = [];
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    if (!inside(poly, x, y) || (crownPoly && inside(crownPoly, x, y))) continue;
    const i = (y * W + x) * 4;
    const [L, a, b] = rgbToLab(pixels[i], pixels[i + 1], pixels[i + 2]);
    const chroma = Math.hypot(a, b);
    if (L < cfg.minL || (L > cfg.maxLForLowChroma && chroma < cfg.lowChroma)) continue;
    valid++; allA.push(a);
    const hue = Math.atan2(b, a) * 180 / Math.PI;
    if (a >= cfg.redMinA && hue >= cfg.redHueMin && hue <= cfg.redHueMax) { red++; redL.push(L); }
  }
  if (valid < 50) return null;
  const coverage = red / valid * 100, redMedianL = median(redL);
  let category = 'verde';
  if (coverage >= cfg.rojoMin && redMedianL != null && redMedianL > cfg.rojoMaxL) category = 'rosado';
  else if (coverage >= cfg.rojoMin) category = coverage >= cfg.rojoOscuroMin && redMedianL != null && redMedianL < cfg.rojoOscuroMaxL ? 'rojo_oscuro' : 'rojo';
  else if (coverage >= cfg.rosadoMin) category = 'rosado';
  return {
    color_category: category,
    red_coverage_pct: Math.round(coverage),
    color_score: Math.round(coverage),
    color_a_median: Math.round(median(allA) * 10) / 10,
    color_red_L_median: redMedianL == null ? null : Math.round(redMedianL * 10) / 10,
    color_source: 'pixeles-lab-v1',
    color_pixels: valid,
  };
}

// Lee los píxeles de la foto (achicada a ~1200 px de lado mayor, suficiente para color).
export async function readPixels(blob, maxSide = 1200) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const W = Math.round(bitmap.width * scale), H = Math.round(bitmap.height * scale);
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), {width: W, height: H});
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0, W, H);
  bitmap.close?.();
  return {pixels: ctx.getImageData(0, 0, W, H).data, W, H};
}
