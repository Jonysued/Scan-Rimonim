import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import moment from "moment";
import AppShell from "@/components/layout/AppShell";
import { Card, Chips, Dot, FincaPicker, Loading } from "@/components/r";
import { useFarmData } from "@/hooks/useFarmData";
import { fmt, lotStatus } from "@/lib/farm";

const FILTERS = { Todas: () => true, "Esta semana": (s) => moment().diff(s.started_at, "days") < 7, "En curso": (s) => s.status !== "listo" };

export default function Muestras() {
  const farm = useFarmData();
  const [filter, setFilter] = useState("Todas");
  const ids = useMemo(() => new Map(farm.fincaBloques.map((b) => [b.id, b])), [farm.fincaBloques]);
  const meta = (id) => farm.metas.find((m) => m.bloque_id === id)?.target_diameter_mm;
  const list = farm.sesiones.filter((s) => ids.has(s.bloque_id)).filter(FILTERS[filter]);
  const groups = [];
  for (const s of list) {
    const key = moment(s.started_at).calendar(null, { sameDay: "[Hoy]", lastDay: "[Ayer]", lastWeek: "dddd D [de] MMMM", sameElse: "D [de] MMMM" });
    const g = groups.at(-1);
    if (g?.key === key) g.items.push(s); else groups.push({ key, items: [s] });
  }
  return (
    <AppShell>
      <div className="max-w-3xl mx-auto px-5 md:px-8 pt-5 md:pt-10">
        <div className="flex justify-between items-center gap-3">
          <div><h1 className="font-display text-[26px] font-bold m-0">Muestras</h1><div className="text-[13px] text-[#6E5A5D]">Resultados de cada muestreo</div></div>
          <FincaPicker fincas={farm.fincas} finca={farm.finca} onChange={farm.setFincaId} />
        </div>
        <div className="mt-3"><Chips label="Filtrar muestras" options={Object.keys(FILTERS)} value={filter} onChange={setFilter} /></div>
        {farm.loading ? <Loading /> : list.length === 0 ? <Card className="p-6 mt-4 text-center text-sm text-[#6E5A5D]">No hay muestras con este filtro.</Card> : groups.map((g) => (
          <section key={g.key} className="mt-4">
            <h2 className="text-xs font-bold tracking-wide uppercase text-[#6E5A5D] mb-2 first-letter:uppercase">{g.key}</h2>
            <div className="flex flex-col gap-2">
              {g.items.map((s) => (
                <Link key={s.id} to={`/sesion/${s.id}`} className="flex items-center gap-3 bg-white border border-[#EFE4E1] rounded-2xl px-3.5 py-3 hover:border-[#7A1426]/30">
                  <Dot status={s.status === "listo" ? lotStatus(s.avg_diameter_mm, meta(s.bloque_id)) : "sin-datos"} />
                  <span className="flex-1 min-w-0">
                    <b>{ids.get(s.bloque_id)?.name}</b> <span className="text-[13px] text-[#6E5A5D]">· {moment(s.started_at).format("HH:mm")}{s.muestreador_name ? ` · ${s.muestreador_name}` : ""}</span><br />
                    <span className="text-[13px] text-[#6E5A5D]">{s.status !== "listo" ? "En curso / sin terminar" : `${s.fruit_count || 0} frutas · ${fmt(s.avg_diameter_mm)} mm${Number.isFinite(s.red_pct) ? ` · ${Math.round(s.red_pct)}% rojo` : ""}`}</span>
                  </span>
                  <ChevronRight className="w-5 h-5 text-[#9A8A8C]" />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </AppShell>
  );
}
