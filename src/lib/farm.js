// Cálculos de la vista de finca: estado de cada lote, series y resúmenes por período.
const DAY = 86400000;
export const STALE_DAYS = 7;

export const fmt = (v, d = 1) => Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '—';

export function daysAgo(date, now = Date.now()) {
  return date ? Math.floor((now - new Date(date).getTime()) / DAY) : null;
}
export function whenText(date, now = Date.now()) {
  const d = daysAgo(date, now);
  if (d === null) return 'sin muestras';
  if (d <= 0) return 'hoy';
  if (d === 1) return 'ayer';
  return `hace ${d} d`;
}

// ok: en meta · cerca: hasta 3 mm debajo · bajo: más de 3 mm debajo · sin-meta / sin-datos
export function lotStatus(cal, meta) {
  if (!Number.isFinite(cal)) return 'sin-datos';
  if (!Number.isFinite(meta)) return 'sin-meta';
  if (cal >= meta) return 'ok';
  if (cal >= meta - 3) return 'cerca';
  return 'bajo';
}
export const STATUS = {
  ok: {label: 'En meta', color: '#2F7D4F', bg: '#E4F1E8', text: '#1F5C38'},
  cerca: {label: 'Cerca', color: '#B7791F', bg: '#FBF1DE', text: '#7A4E0E'},
  bajo: {label: 'Debajo', color: '#C2410C', bg: '#FBE6DC', text: '#8A2E08'},
  'sin-meta': {label: 'Sin meta', color: '#9A8A8C', bg: '#F1ECEA', text: '#5C4A4D'},
  'sin-datos': {label: 'Sin datos', color: '#CDBFBC', bg: '#F1ECEA', text: '#5C4A4D'},
};

export function lotStats({bloques = [], sesiones = [], metas = [], now = Date.now()}) {
  const done = sesiones.filter(s => s.status === 'listo').sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  return bloques.map(b => {
    const ses = done.filter(s => s.bloque_id === b.id);
    const withCal = ses.filter(s => Number.isFinite(s.avg_diameter_mm));
    const last = ses.at(-1) || null;
    const lastCal = withCal.at(-1) || null;
    const prevCal = withCal.at(-2) || null;
    const meta = metas.find(m => m.bloque_id === b.id) || null;
    const cal = lastCal?.avg_diameter_mm ?? null;
    const rojo = [...ses].reverse().find(s => Number.isFinite(s.red_pct))?.red_pct ?? null;
    const weeks = lastCal && prevCal ? Math.max(1 / 7, (new Date(lastCal.started_at) - new Date(prevCal.started_at)) / (7 * DAY)) : null;
    const status = lotStatus(cal, meta?.target_diameter_mm);
    const age = daysAgo(last?.started_at, now);
    return {
      id: b.id, name: b.name, finca_id: b.finca_id, bloque: b, meta, sesiones: ses,
      cal, rojo, last, lastDate: last?.started_at || null, age, when: whenText(last?.started_at, now),
      growth: weeks ? (lastCal.avg_diameter_mm - prevCal.avg_diameter_mm) / weeks : null, // mm por semana
      status, stale: age === null || age > STALE_DAYS,
      ready: status === 'ok' && (!Number.isFinite(meta?.target_red_pct) || (rojo ?? 0) >= meta.target_red_pct),
    };
  });
}

// Fecha estimada para llegar a un calibre, con el crecimiento de las últimas muestras.
export function projectDate(series, target, now = Date.now()) {
  const pts = series.filter(p => Number.isFinite(p.v)).slice(-4);
  if (pts.length < 2) return null;
  const xs = pts.map(p => new Date(p.t).getTime() / DAY), ys = pts.map(p => p.v);
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (!sxx) return null;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx;
  if (slope <= 0.01) return null;
  const last = ys.at(-1);
  if (last >= target) return null;
  const days = (target - last) / slope;
  if (days > 120) return null;
  return new Date(Math.max(now, xs.at(-1) * DAY) + days * DAY);
}

const PERIOD_DAYS = {Semana: 7, Mes: 30, Campaña: 3650};
export function periodSummary({sesiones = [], fincaBloques = null, period = 'Semana', now = Date.now()}) {
  const days = PERIOD_DAYS[period] ?? 7;
  const inFinca = s => !fincaBloques || fincaBloques.has(s.bloque_id);
  const done = sesiones.filter(s => s.status === 'listo' && inFinca(s));
  const from = now - days * DAY, prevFrom = now - 2 * days * DAY;
  const cur = done.filter(s => new Date(s.started_at).getTime() >= from);
  const prev = done.filter(s => { const t = new Date(s.started_at).getTime(); return t >= prevFrom && t < from; });
  const wavg = (list, key) => {
    let n = 0, sum = 0;
    for (const s of list) if (Number.isFinite(s[key])) { const w = s.fruit_count || 1; n += w; sum += s[key] * w; }
    return n ? sum / n : null;
  };
  // Serie semanal (últimas 8 semanas del período) del calibre promedio
  const weeksBack = Math.min(8, Math.ceil(days / 7) || 1, 52);
  const series = [];
  for (let i = Math.max(weeksBack, 6) - 1; i >= 0; i--) {
    const a = now - (i + 1) * 7 * DAY, b = now - i * 7 * DAY;
    series.push({t: new Date(b).toISOString(), v: wavg(done.filter(s => { const t = new Date(s.started_at).getTime(); return t >= a && t < b; }), 'avg_diameter_mm')});
  }
  const cal = wavg(cur, 'avg_diameter_mm'), calPrev = wavg(prev, 'avg_diameter_mm');
  const rojo = wavg(cur, 'red_pct'), rojoPrev = wavg(prev, 'red_pct');
  return {
    cal, calDelta: Number.isFinite(cal) && Number.isFinite(calPrev) ? cal - calPrev : null,
    rojo, rojoDelta: Number.isFinite(rojo) && Number.isFinite(rojoPrev) ? rojo - rojoPrev : null,
    muestras: cur.length, frutas: cur.reduce((a, s) => a + (s.fruit_count || 0), 0), series,
  };
}

// Qué mirar hoy: lotes debajo de meta, sin muestra reciente y listos para cosecha.
export function alerts(stats) {
  const out = [];
  for (const l of stats.filter(l => l.status === 'bajo')) out.push({kind: 'bajo', lot: l, title: l.name, text: `Calibre ${fmt(l.meta.target_diameter_mm - l.cal, 0)} mm debajo de la meta`});
  const stale = stats.filter(l => l.stale);
  if (stale.length) out.push({kind: 'stale', lots: stale, title: stale.slice(0, 3).map(l => l.name).join(' · ') + (stale.length > 3 ? ` +${stale.length - 3}` : ''), text: stale.every(l => l.age === null) ? 'Todavía sin muestras' : `Sin muestra hace más de ${STALE_DAYS} días`});
  for (const l of stats.filter(l => l.ready)) out.push({kind: 'ready', lot: l, title: l.name, text: `Listo para cosecha: ${fmt(l.cal, 0)} mm${Number.isFinite(l.rojo) ? ` y ${Math.round(l.rojo)}% rojo` : ''}`});
  return out;
}

// Sugerencia de lotes a muestrear: primero los que hace más que no se miden, después los de abajo de la meta.
export function suggestions(stats, n = 3) {
  const score = l => (l.age === null ? 1000 : l.age) + (l.status === 'bajo' ? 5 : l.status === 'cerca' ? 2 : 0);
  return [...stats].sort((a, b) => score(b) - score(a)).slice(0, n).map(l => ({...l,
    why: l.age === null ? 'Todavía sin muestras' : l.stale ? `Sin muestra hace ${l.age} días` : l.status === 'bajo' ? 'Debajo de la meta: seguimiento' : `Última muestra ${l.when}`}));
}

// Reparto por clase comercial (o rangos de 5 mm si no hay clases cargadas).
export function classDistribution(fruits, clases = []) {
  const mm = fruits.map(f => f.diameter_mm).filter(v => Number.isFinite(v) && v > 0);
  const bins = clases.length
    ? [...clases].sort((a, b) => (a.order ?? a.min_mm) - (b.order ?? b.min_mm)).map(c => ({label: c.name, min: c.min_mm ?? -Infinity, max: c.max_mm ?? Infinity}))
    : [{label: '< 70 mm', min: -Infinity, max: 70}, {label: '70–75 mm', min: 70, max: 75}, {label: '75–80 mm', min: 75, max: 80}, {label: '80–85 mm', min: 80, max: 85}, {label: '> 85 mm', min: 85, max: Infinity}];
  return bins.map(b => {
    const n = mm.filter(v => v >= b.min && v < b.max).length;
    return {...b, n, pct: mm.length ? Math.round(n / mm.length * 100) : 0};
  });
}

export function colorDistribution(fruits) {
  const cats = ['verde', 'rosado', 'rojo', 'rojo_oscuro'];
  const with_ = fruits.filter(f => cats.includes(f.color_category));
  return cats.map(c => ({key: c, pct: with_.length ? Math.round(with_.filter(f => f.color_category === c).length / with_.length * 100) : 0}));
}
