import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { Card, Chips, Dot, Kpi, TrendChart, FincaPicker, Loading } from "@/components/r";
import { useFarmData } from "@/hooks/useFarmData";
import { useAuth } from "@/lib/AuthContext";
import { periodSummary, alerts as buildAlerts, fmt } from "@/lib/farm";

const PERIODS = ["Semana", "Mes", "Campaña"];
const range = () => {
  const end = new Date(), start = new Date(Date.now() - 6 * 86400000);
  const f = (d) => d.toLocaleDateString("es-AR", { day: "numeric", month: "short" });
  return `${f(start)} al ${f(end)}`;
};
const sign = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + fmt(Math.abs(v), d);

export default function Dashboard() {
  const { user } = useAuth();
  const farm = useFarmData();
  const [period, setPeriod] = useState("Semana");
  const fincaSet = useMemo(() => new Set(farm.fincaBloques.map((b) => b.id)), [farm.fincaBloques]);
  const sum = useMemo(() => periodSummary({ sesiones: farm.sesiones, fincaBloques: fincaSet, period }), [farm.sesiones, fincaSet, period]);
  const alerts = useMemo(() => buildAlerts(farm.stats), [farm.stats]);
  const puedeMuestrear = user?.role !== "lector";
  const nombre = (user?.full_name || "").split(" ")[0];
  const planned = farm.fincaBloques.length;
  const sampledThisWeek = farm.stats.filter((l) => l.age !== null && l.age < 7).length;
  const deltaLabel = { Semana: "vs. sem. ant.", Mes: "vs. mes ant.", Campaña: "" }[period];
  const seriesPts = sum.series.filter((p) => Number.isFinite(p.v)).length;

  return (
    <AppShell>
      <div className="max-w-5xl mx-auto px-5 md:px-8 pt-5 md:pt-10">
        <div className="flex justify-between items-center gap-3">
          <div className="min-w-0">
            <div className="text-[13px] text-[#6E5A5D]">Semana del {range()}</div>
            <h1 className="font-display text-[26px] font-bold truncate">{nombre ? `Hola, ${nombre}` : "Resumen"}</h1>
          </div>
          <FincaPicker fincas={farm.fincas} finca={farm.finca} onChange={farm.setFincaId} />
        </div>

        {farm.error && <p role="alert" className="mt-4 p-3 rounded-xl bg-red-50 text-red-800">{farm.error}</p>}
        {farm.loading ? <Loading /> : (
          <>
            <div className="mt-3"><Chips label="Período" options={PERIODS} value={period} onChange={setPeriod} /></div>

            <div className="md:grid md:grid-cols-5 md:gap-4 mt-3">
              <div className="md:col-span-3 bg-[#7A1426] text-white rounded-[20px] p-5">
                <div className="text-[13px] opacity-85">Calibre promedio de la finca</div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="font-display text-[52px] font-bold leading-none">{fmt(sum.cal)}</span>
                  <span className="text-lg opacity-90">mm</span>
                  {Number.isFinite(sum.calDelta) && deltaLabel && (
                    <span className="ml-auto bg-white/15 rounded-xl px-2.5 py-1 text-[13px] font-semibold">{sign(sum.calDelta)} mm {deltaLabel}</span>
                  )}
                </div>
                {seriesPts >= 2 && <>
                  <div className="mt-3"><TrendChart light height={64} points={sum.series} label="Calibre promedio semanal" /></div>
                  <div className="flex justify-between text-xs opacity-80"><span>Hace {sum.series.length} semanas</span><span>Hoy</span></div>
                </>}
                {!Number.isFinite(sum.cal) && <p className="text-sm mt-2 opacity-90">No hay muestras con calibre en este período.</p>}
              </div>
              <div className="md:col-span-2 grid grid-cols-3 md:grid-cols-1 gap-2.5 mt-3 md:mt-0">
                <Kpi label="Color rojo" value={Number.isFinite(sum.rojo) ? `${Math.round(sum.rojo)}%` : "—"}
                  note={Number.isFinite(sum.rojoDelta) && deltaLabel ? `${sign(sum.rojoDelta, 0)} pts` : null} noteTone={sum.rojoDelta >= 0 ? "good" : "warn"} />
                <Kpi label="Lotes medidos" value={`${sampledThisWeek}/${planned}`} note="en los últimos 7 días" />
                <Kpi label="Frutas" value={sum.frutas.toLocaleString("es-AR")} note={`${sum.muestras} muestras`} />
              </div>
            </div>

            <div className="flex justify-between items-center mt-6 mb-2">
              <h2 className="font-display text-lg font-bold m-0">Para mirar hoy</h2>
              {alerts.length > 0 && <span className="text-[13px] text-[#6E5A5D]">{alerts.length} {alerts.length === 1 ? "aviso" : "avisos"}</span>}
            </div>
            <div className="flex flex-col gap-2">
              {alerts.length === 0 && <Card className="p-4 text-sm text-[#6E5A5D]">Todo en orden: no hay lotes debajo de la meta ni sin muestrear.</Card>}
              {alerts.map((a, i) => {
                const dot = a.kind === "bajo" ? "bajo" : a.kind === "stale" ? "cerca" : "ok";
                const to = a.kind === "stale" ? (puedeMuestrear ? `/nueva-sesion?bloque=${a.lots[0].id}` : `/bloque/${a.lots[0].id}`) : `/bloque/${a.lot.id}`;
                return (
                  <Link key={i} to={to} className="flex gap-3 items-center bg-white border border-[#EFE4E1] rounded-2xl px-3.5 py-3 min-h-14 hover:border-[#7A1426]/30">
                    <Dot status={dot} />
                    <span className="flex-1 min-w-0"><b className="text-[15px]">{a.title}</b><br /><span className="text-[13px] text-[#6E5A5D]">{a.text}</span></span>
                    {a.kind === "stale" && puedeMuestrear ? <span className="text-[13px] font-semibold text-[#7A1426]">Muestrear</span> : <ChevronRight className="w-5 h-5 text-[#9A8A8C]" />}
                  </Link>
                );
              })}
            </div>

            <div className="flex justify-between items-center mt-6 mb-2">
              <h2 className="font-display text-lg font-bold m-0">Lotes</h2>
              <Link to="/lotes" className="text-sm font-semibold text-[#7A1426] py-2">Ver todos</Link>
            </div>
            {farm.stats.length === 0 ? (
              <Card className="p-4 text-sm text-[#6E5A5D]">Todavía no hay lotes cargados. {user?.role === "admin" && <Link to="/admin" className="text-[#7A1426] underline">Cargar lotes</Link>}</Card>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                {[...farm.stats].sort((a, b) => (b.lastDate || "").localeCompare(a.lastDate || "")).slice(0, 8).map((l) => (
                  <Link key={l.id} to={`/bloque/${l.id}`} className="bg-white border border-[#EFE4E1] rounded-2xl p-3 hover:border-[#7A1426]/30">
                    <div className="flex justify-between items-center gap-2"><b className="text-[15px] truncate">{l.name}</b><Dot status={l.status} /></div>
                    <div className="font-display text-[22px] font-bold mt-1.5">{fmt(l.cal)} <span className="text-[13px] font-medium text-[#6E5A5D]">mm</span></div>
                    <div className="text-xs text-[#6E5A5D]">{Number.isFinite(l.rojo) ? `${Math.round(l.rojo)}% rojo · ` : ""}{l.when}</div>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
