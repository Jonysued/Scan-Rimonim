import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { Bar, Card, Chips, Dot, FincaPicker, Loading } from "@/components/r";
import { useFarmData } from "@/hooks/useFarmData";
import { STATUS, fmt } from "@/lib/farm";

const FILTERS = {
  Todos: () => true,
  "Debajo de meta": (l) => l.status === "bajo" || l.status === "cerca",
  "Sin muestra": (l) => l.stale,
  Listos: (l) => l.ready,
};
const ORDER = { bajo: 0, cerca: 1, ok: 2, "sin-meta": 3, "sin-datos": 4 };

export default function Lotes() {
  const farm = useFarmData();
  const [filter, setFilter] = useState("Todos");
  const [q, setQ] = useState("");
  const rows = useMemo(() => farm.stats
    .filter(FILTERS[filter])
    .filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name, "es", { numeric: true })), [farm.stats, filter, q]);
  const variedad = (id) => farm.variedades.find((v) => v.id === id)?.name;

  return (
    <AppShell>
      <div className="max-w-5xl mx-auto px-5 md:px-8 pt-5 md:pt-10">
        <div className="flex justify-between items-center gap-3">
          <div>
            <h1 className="font-display text-[26px] font-bold m-0">Lotes</h1>
            <div className="text-[13px] text-[#6E5A5D]">Última muestra de cada lote</div>
          </div>
          <FincaPicker fincas={farm.fincas} finca={farm.finca} onChange={farm.setFincaId} />
        </div>
        <label className="mt-3 flex items-center gap-2 h-11 rounded-xl bg-white border border-[#E6D9D5] px-3">
          <Search className="w-[18px] h-[18px] text-[#6E5A5D]" aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar lote" placeholder="Buscar lote" className="flex-1 bg-transparent outline-none text-[15px]" />
        </label>
        <div className="mt-3"><Chips label="Filtrar lotes" options={Object.keys(FILTERS)} value={filter} onChange={setFilter} /></div>
        <div className="flex gap-4 mt-3 mb-2.5 text-xs text-[#6E5A5D]">
          {["ok", "cerca", "bajo"].map((s) => <span key={s} className="flex items-center gap-1.5"><Dot status={s} />{s === "ok" ? "En meta" : s === "cerca" ? "Hasta 3 mm debajo" : "Más abajo"}</span>)}
        </div>
        {farm.loading ? <Loading /> : rows.length === 0 ? (
          <Card className="p-6 text-center text-sm text-[#6E5A5D]">{farm.stats.length ? "Ningún lote con este filtro." : "Todavía no hay lotes cargados."}</Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {rows.map((l) => {
              const meta = l.meta?.target_diameter_mm;
              return (
                <Link key={l.id} to={`/bloque/${l.id}`} className="block bg-white border border-[#EFE4E1] rounded-2xl p-3.5 hover:border-[#7A1426]/30">
                  <div className="flex items-center gap-2.5">
                    <Dot status={l.status} size={12} />
                    <b className="text-base flex-1 truncate">{l.name}</b>
                    <span className="text-xs text-[#6E5A5D]">{l.when}</span>
                  </div>
                  <div className="text-xs text-[#6E5A5D] mt-0.5 ml-[22px]">{[variedad(l.bloque.variedad_id), l.bloque.area_ha && `${l.bloque.area_ha} ha`, `${l.sesiones.length} muestras`].filter(Boolean).join(" · ")}</div>
                  <div className="flex gap-4 mt-2.5 items-end">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-[#6E5A5D]">Calibre{Number.isFinite(meta) ? ` · meta ${fmt(meta, 0)} mm` : ""}</div>
                      <div className="font-display text-[22px] font-bold">{fmt(l.cal)} mm</div>
                      <div className="mt-1.5"><Bar pct={Number.isFinite(meta) && Number.isFinite(l.cal) ? (l.cal / meta) * 100 : 0} color={STATUS[l.status].color} /></div>
                    </div>
                    <div className="w-24">
                      <div className="text-xs text-[#6E5A5D]">Rojo</div>
                      <div className="font-display text-[22px] font-bold">{Number.isFinite(l.rojo) ? `${Math.round(l.rojo)}%` : "—"}</div>
                      <div className="mt-1.5"><Bar pct={l.rojo ?? 0} track="#E3EBD9" /></div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
