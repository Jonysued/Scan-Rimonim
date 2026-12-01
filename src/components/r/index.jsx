import React from "react";
import { STATUS } from "@/lib/farm";

export const C = { accent: "#7A1426", ink: "#2A1A1D", muted: "#6E5A5D", line: "#EFE4E1", bg: "#FAF7F5" };

export function Card({ className = "", children, ...rest }) {
  return <div className={`bg-white border border-[#EFE4E1] rounded-2xl ${className}`} {...rest}>{children}</div>;
}

export function Dot({ status, size = 10 }) {
  return <span aria-hidden="true" className="inline-block rounded-full flex-none" style={{ width: size, height: size, background: STATUS[status]?.color || "#CDBFBC" }} />;
}

export function StatusBadge({ status }) {
  const s = STATUS[status] || STATUS["sin-datos"];
  return <span className="text-xs font-bold rounded-full px-2.5 py-1" style={{ background: s.bg, color: s.text }}>{s.label}</span>;
}

export function Chips({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2 overflow-x-auto no-scrollbar">
      {options.map((o) => {
        const v = typeof o === "string" ? o : o.value, l = typeof o === "string" ? o : o.label;
        const on = v === value;
        return (
          <button key={v} type="button" aria-pressed={on} onClick={() => onChange(v)}
            className={`h-9 px-3.5 rounded-full text-[13px] font-semibold whitespace-nowrap border transition-colors ${on ? "bg-[#2A1A1D] text-white border-[#2A1A1D]" : "bg-white text-[#2A1A1D] border-[#E6D9D5] hover:border-[#2A1A1D]/40"}`}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 bg-[#F5EEEC] rounded-xl p-1">
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={o === value} onClick={() => onChange(o)}
          className={`flex-1 h-9 rounded-[9px] text-[13px] font-semibold ${o === value ? "bg-white text-[#2A1A1D] shadow-sm" : "text-[#6E5A5D]"}`}>{o}</button>
      ))}
    </div>
  );
}

export function Kpi({ label, value, unit, note, noteTone = "muted", big = false }) {
  const tone = { good: "text-[#2F7D4F]", warn: "text-[#B7791F]", bad: "text-[#C2410C]", muted: "text-[#6E5A5D]" }[noteTone];
  return (
    <Card className="p-3.5 min-w-0">
      <div className="text-xs text-[#6E5A5D]">{label}</div>
      <div className={`font-display font-bold leading-tight ${big ? "text-[32px]" : "text-[26px]"}`}>
        {value}{unit && <span className="text-sm font-medium"> {unit}</span>}
      </div>
      {note && <div className={`text-xs font-semibold ${tone}`}>{note}</div>}
    </Card>
  );
}

// Línea simple con eje temporal implícito; puntos sin valor se saltean.
export function TrendChart({ points, meta, height = 150, color = C.accent, label, metaLabel, light = false, min, max }) {
  const vals = points.map((p) => p.v).filter(Number.isFinite);
  if (vals.length < 1) return <div className={`text-sm py-8 text-center ${light ? "text-white/80" : "text-[#6E5A5D]"}`}>Todavía no hay datos para graficar.</div>;
  const lo = min ?? Math.floor(Math.min(...vals, Number.isFinite(meta) ? meta : Infinity) - 2);
  const hi = max ?? Math.ceil(Math.max(...vals, Number.isFinite(meta) ? meta : -Infinity) + 2);
  const W = 320, H = height, pad = 8;
  const x = (i) => pad + (points.length === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (points.length - 1));
  const y = (v) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 20);
  const pts = points.map((p, i) => (Number.isFinite(p.v) ? [x(i), y(p.v)] : null)).filter(Boolean);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={label} className="block">
      {Number.isFinite(meta) && <>
        <line x1="0" x2={W} y1={y(meta)} y2={y(meta)} stroke={light ? "#fff" : "#2F7D4F"} strokeOpacity={light ? 0.5 : 1} strokeWidth="1.5" strokeDasharray="5 5" />
        {metaLabel && <text x={W - 4} y={y(meta) - 6} textAnchor="end" fontSize="11" fill={light ? "#fff" : "#1F5C38"}>{metaLabel}</text>}
      </>}
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={light ? "#fff" : color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r={i === pts.length - 1 ? 5 : 3.5} fill={light ? "#fff" : color} />)}
    </svg>
  );
}

export function Bar({ pct, color = C.accent, track = "#F1E7E4", h = 6 }) {
  return <div className="rounded-full" style={{ height: h, background: track }}><div className="rounded-full" style={{ height: h, width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></div>;
}

export function FincaPicker({ fincas, finca, onChange }) {
  if (fincas.length <= 1) return finca ? <span className="h-11 px-3.5 rounded-full border border-[#E6D9D5] bg-white text-sm font-semibold flex items-center">{finca.name}</span> : null;
  return (
    <label className="relative">
      <span className="sr-only">Finca</span>
      <select value={finca?.id || ""} onChange={(e) => onChange(e.target.value)}
        className="h-11 pl-3.5 pr-8 rounded-full border border-[#E6D9D5] bg-white text-sm font-semibold appearance-none">
        {fincas.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs">▾</span>
    </label>
  );
}

export const COLOR_CAT = { verde: { label: "Verde", color: "#7C9A4A" }, rosado: { label: "Rosado", color: "#E59AA3" }, rojo: { label: "Rojo", color: "#B4232F" }, rojo_oscuro: { label: "Oscuro", color: "#6B0F1E" } };

export function ColorStack({ dist }) {
  if (!dist.some((d) => d.pct)) return <p className="text-sm text-[#6E5A5D]">Sin datos de color.</p>;
  return (
    <div>
      <div className="flex h-4 rounded-full overflow-hidden" role="img" aria-label={dist.map((d) => `${COLOR_CAT[d.key].label} ${d.pct}%`).join(", ")}>
        {dist.map((d) => <div key={d.key} style={{ width: `${d.pct}%`, background: COLOR_CAT[d.key].color }} />)}
      </div>
      <div className="flex justify-between text-[11px] text-[#6E5A5D] mt-1.5">{dist.map((d) => <span key={d.key}>{COLOR_CAT[d.key].label} {d.pct}%</span>)}</div>
    </div>
  );
}

export function Loading() {
  return <div className="py-24 flex justify-center" role="status" aria-label="Cargando"><div className="w-8 h-8 border-4 border-[#EFE4E1] border-t-[#7A1426] rounded-full animate-spin" /></div>;
}
