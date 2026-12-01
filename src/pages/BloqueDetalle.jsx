import React, { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, Camera, ChevronRight, Download, Link2, Check } from "lucide-react";
import moment from "moment";
import { appClient } from "@/api/appClient";
import AppShell from "@/components/layout/AppShell";
import FotosGrid from "@/components/bloque/FotosGrid";
import { Card, ColorStack, Kpi, Loading, Segmented, StatusBadge, TrendChart } from "@/components/r";
import { useAuth } from "@/lib/AuthContext";
import { classDistribution, colorDistribution, fmt, lotStats, projectDate } from "@/lib/farm";

export default function BloqueDetalle() {
  const { id } = useParams();
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("Calibre");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      const bloque = await appClient.entities.Bloque.get(id);
      const [finca, sesiones, metas, variedad, clases] = await Promise.all([
        appClient.entities.Finca.get(bloque.finca_id),
        appClient.entities.SesionMuestreo.filter({ bloque_id: id }, "-started_at"),
        appClient.entities.MetaBloque.filter({ bloque_id: id }),
        bloque.variedad_id ? appClient.entities.Variedad.get(bloque.variedad_id) : null,
        bloque.variedad_id ? appClient.entities.ClaseComercial.filter({ variedad_id: bloque.variedad_id }) : [],
      ]);
      const lastDone = sesiones.find((s) => s.status === "listo");
      const fotos = lastDone ? await appClient.entities.Foto.filter({ session_id: lastDone.id }) : [];
      setD({ bloque, finca, sesiones, metas, variedad, clases, fotos, lastDone });
    })().catch((e) => setError(e.message));
  }, [id]);

  const stat = useMemo(() => d && lotStats({ bloques: [d.bloque], sesiones: d.sesiones, metas: d.metas })[0], [d]);
  if (error) return <AppShell><p role="alert" className="m-5 p-3 rounded-xl bg-red-50 text-red-800">{error}</p></AppShell>;
  if (!d) return <AppShell><Loading /></AppShell>;

  const done = [...stat.sesiones];
  const cal = tab === "Calibre";
  const series = done.map((s) => ({ t: s.started_at, v: cal ? s.avg_diameter_mm : s.red_pct })).filter((p) => Number.isFinite(p.v)).slice(-12);
  const meta = cal ? stat.meta?.target_diameter_mm : stat.meta?.target_red_pct;
  const goal = Number.isFinite(meta) && meta > (stat.cal ?? 0) + 0.5 ? meta : 80;
  const when = cal ? projectDate(series, goal) : null;
  const fruits = d.fotos.flatMap((f) => f.fruits || []);
  const dist = classDistribution(fruits, d.clases);
  const maxN = Math.max(1, ...dist.map((b) => b.n));
  const prevRojo = [...done].reverse().filter((s) => Number.isFinite(s.red_pct))[1]?.red_pct;
  const puedeMuestrear = user?.role !== "lector";

  const exportCsv = () => {
    const rows = [["Fecha", "Muestreador", "Frutas", "Calibre mm", "% Rojo"], ...done.map((s) => [moment(s.started_at).format("YYYY-MM-DD"), s.muestreador_name || "", s.fruit_count || 0, s.avg_diameter_mm?.toFixed(1) ?? "", s.red_pct?.toFixed(1) ?? ""])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" }));
    a.download = `${d.bloque.name}.csv`; a.click();
  };
  const share = async () => {
    const text = `${d.bloque.name}: ${fmt(stat.cal)} mm${Number.isFinite(stat.rojo) ? `, ${Math.round(stat.rojo)}% rojo` : ""} (${stat.when})`;
    try { if (navigator.share) await navigator.share({ title: d.bloque.name, text, url: location.href }); else { await navigator.clipboard.writeText(`${text}\n${location.href}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } } catch { /* cancelado */ }
  };

  return (
    <AppShell>
      <div className="max-w-5xl mx-auto px-3 md:px-8 pt-3 md:pt-8">
        <div className="flex items-center gap-1">
          <Link to="/lotes" aria-label="Volver a lotes" className="w-11 h-11 flex items-center justify-center"><ArrowLeft className="w-5 h-5" /></Link>
          <div className="flex-1 min-w-0">
            <h1 className="font-display text-2xl font-bold m-0 truncate">{d.bloque.name}</h1>
            <div className="text-[13px] text-[#6E5A5D] truncate">{[d.finca?.name, d.variedad?.name, `${done.length} muestras`].filter(Boolean).join(" · ")}</div>
          </div>
          <StatusBadge status={stat.status} />
          <button onClick={share} aria-label="Compartir" className="w-11 h-11 flex items-center justify-center">{copied ? <Check className="w-5 h-5 text-[#2F7D4F]" /> : <Link2 className="w-5 h-5" />}</button>
          <button onClick={exportCsv} aria-label="Descargar planilla" className="w-11 h-11 hidden sm:flex items-center justify-center"><Download className="w-5 h-5" /></button>
        </div>

        <div className="px-2 md:px-0">
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <Kpi big label="Calibre" value={fmt(stat.cal)} unit="mm"
              note={[Number.isFinite(stat.growth) && `${stat.growth >= 0 ? "+" : ""}${fmt(stat.growth)} mm/sem`, Number.isFinite(stat.meta?.target_diameter_mm) && `meta ${fmt(stat.meta.target_diameter_mm, 0)}`].filter(Boolean).join(" · ") || stat.when}
              noteTone={stat.status === "bajo" ? "bad" : stat.status === "cerca" ? "warn" : "good"} />
            <Kpi big label="Color rojo" value={Number.isFinite(stat.rojo) ? `${Math.round(stat.rojo)}%` : "—"}
              note={Number.isFinite(prevRojo) && Number.isFinite(stat.rojo) ? `${stat.rojo - prevRojo >= 0 ? "+" : ""}${Math.round(stat.rojo - prevRojo)} pts vs. anterior` : stat.when} noteTone="good" />
          </div>

          <div className="md:grid md:grid-cols-2 md:gap-4">
            <Card className="p-3.5 mt-3">
              <Segmented label="Gráfico" options={["Calibre", "Color"]} value={tab} onChange={setTab} />
              <div className="mt-2.5">
                <TrendChart points={series} meta={meta} metaLabel={Number.isFinite(meta) ? (cal ? `Meta ${fmt(meta, 0)} mm` : `Meta ${Math.round(meta)}% rojo`) : null}
                  label={cal ? "Evolución del calibre" : "Evolución del color rojo"} />
              </div>
              {series.length > 1 && <div className="flex justify-between text-[11px] text-[#6E5A5D]"><span>{moment(series[0].t).format("D MMM")}</span><span>{moment(series.at(-1).t).format("D MMM")}</span></div>}
              {cal && when && <div className="text-xs text-[#6E5A5D] mt-2">Al ritmo actual llega a {fmt(goal, 0)} mm el {moment(when).format("D [de] MMMM")}.</div>}
            </Card>

            <Card className="p-3.5 mt-3">
              <div className="font-bold text-[15px]">Distribución de calibres</div>
              <div className="text-xs text-[#6E5A5D]">{d.lastDone ? `Última muestra · ${fruits.filter((f) => Number.isFinite(f.diameter_mm)).length} frutas` : "Sin muestras todavía"}</div>
              <div className="flex items-end gap-2 h-28 mt-3">
                {dist.map((b) => (
                  <div key={b.label} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                    <span className="text-[11px] text-[#6E5A5D]">{b.n}</span>
                    <div className="w-full rounded-t-md rounded-b-sm" style={{ height: Math.max(2, Math.round((b.n / maxN) * 72)), background: b.n === maxN && b.n ? "#7A1426" : "#D9B8BE" }} />
                    <span className="text-[10px] text-center leading-tight truncate w-full">{b.label}</span>
                  </div>
                ))}
              </div>
              <div className="font-bold text-[15px] mt-4 mb-2">Color</div>
              <ColorStack dist={colorDistribution(fruits)} />
            </Card>
          </div>

          <h2 className="font-display text-lg font-bold mt-5 mb-2">Últimas muestras</h2>
          <div className="flex flex-col gap-2">
            {d.sesiones.length === 0 && <Card className="p-4 text-sm text-[#6E5A5D]">Todavía no se muestreó este lote.</Card>}
            {d.sesiones.slice(0, 6).map((s) => (
              <Link key={s.id} to={`/sesion/${s.id}`} className="flex items-center gap-3 bg-white border border-[#EFE4E1] rounded-2xl px-3.5 py-3 hover:border-[#7A1426]/30">
                <span className="flex-1 min-w-0"><b>{moment(s.started_at).calendar(null, { sameDay: "[Hoy] HH:mm", lastDay: "[Ayer] HH:mm", lastWeek: "dddd D", sameElse: "D MMM" })}</b>{s.muestreador_name ? ` · ${s.muestreador_name}` : ""}<br />
                  <span className="text-[13px] text-[#6E5A5D]">{s.status !== "listo" ? "En curso" : `${s.fruit_count || 0} frutas · ${fmt(s.avg_diameter_mm)} mm${Number.isFinite(s.red_pct) ? ` · ${Math.round(s.red_pct)}% rojo` : ""}`}</span></span>
                <ChevronRight className="w-5 h-5 text-[#9A8A8C]" />
              </Link>
            ))}
          </div>

          {d.fotos.length > 0 && <Card className="p-3.5 mt-4"><div className="font-bold text-[15px] mb-3">Fotos de la última muestra</div><FotosGrid fotos={d.fotos} /></Card>}

          {puedeMuestrear && (
            <Link to={`/nueva-sesion?bloque=${d.bloque.id}`} className="mt-4 flex items-center justify-center gap-2.5 h-14 rounded-2xl bg-[#7A1426] text-white font-bold text-base hover:bg-[#631020]">
              <Camera className="w-5 h-5" />Muestrear {d.bloque.name}
            </Link>
          )}
        </div>
      </div>
    </AppShell>
  );
}
