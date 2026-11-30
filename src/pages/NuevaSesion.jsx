import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Camera, Check, ChevronRight, ImagePlus, Loader2, RotateCcw, X } from "lucide-react";
import { appClient } from "@/api/appClient";
import AppShell from "@/components/layout/AppShell";
import GuidedCamera from "@/components/sesion/GuidedCamera";
import { Card, Loading } from "@/components/r";
import normalizeImage from "@/lib/normalizeImage";
import { useAuth } from "@/lib/AuthContext";
import { useFarmData } from "@/hooks/useFarmData";
import { savePhoto, samplingSummary } from "@/lib/capture/savePhoto";
import { fmt, suggestions } from "@/lib/farm";
import { reasonText } from "@/lib/capture/lidarDiameter";

const native = () => Boolean(window.ReactNativeWebView);
const openNativeCamera = () => window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "depth-capture" }));

export default function NuevaSesion() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const farm = useFarmData();
  const [bloqueId, setBloqueId] = useState(params.get("bloque") || "");
  const [fincaChosen, setFincaChosen] = useState(Boolean(params.get("bloque")));
  const [target, setTarget] = useState(40);
  const [started, setStarted] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [fotos, setFotos] = useState([]);
  const [error, setError] = useState("");
  const [finalizing, setFinalizing] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [auto, setAuto] = useState(true);
  const sessionPromise = useRef(null);
  const queue = useRef(Promise.resolve());
  const fileInput = useRef(null);
  const previews = useRef([]);
  const state = useRef({});
  useEffect(() => () => previews.current.forEach(URL.revokeObjectURL), []);

  const sug = useMemo(() => suggestions(farm.stats, 3), [farm.stats]);
  useEffect(() => {
    const b = farm.bloques.find((x) => x.id === params.get("bloque"));
    if (b && farm.finca?.id !== b.finca_id) farm.setFincaId(b.finca_id);
  }, [farm.bloques]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (fincaChosen && !bloqueId && sug[0]) setBloqueId(sug[0].id); }, [sug, bloqueId, fincaChosen]);
  const bloque = farm.bloques.find((b) => b.id === bloqueId);
  const variedadName = farm.variedades.find((v) => v.id === bloque?.variedad_id)?.name;

  const ensureSession = () => {
    if (sessionId) return Promise.resolve(sessionId);
    if (!sessionPromise.current) sessionPromise.current = appClient.entities.SesionMuestreo.create({
      bloque_id: bloqueId, muestreador_name: user?.full_name || user?.email || "", started_at: new Date().toISOString(),
      status: "borrador", photo_count: 0, fruit_count: 0,
    }).then((s) => { setSessionId(s.id); return s.id; }).catch((e) => { sessionPromise.current = null; throw e; });
    return sessionPromise.current;
  };
  const patch = (tempId, values) => setFotos((prev) => prev.map((f) => (f.tempId === tempId ? { ...f, ...values } : f)));

  const processPhoto = async (nf) => {
    try {
      const sid = await ensureSession();
      const result = await savePhoto(appClient, nf, sid, variedadName, (saved) => patch(nf.tempId, saved));
      patch(nf.tempId, result);
    } catch (err) { setError(err.message); patch(nf.tempId, { status: "error" }); }
  };
  // Las fotos se guardan en orden aunque lleguen seguidas (modo continuo)
  const enqueue = (nf) => { queue.current = queue.current.then(() => processPhoto(nf)); };

  const addFiles = async (fileList, metadata = null) => {
    setError("");
    try {
      const files = await Promise.all(Array.from(fileList).map((f) => normalizeImage(f)));
      const nfs = files.map((file) => ({ tempId: Math.random().toString(36).slice(2), previewUrl: URL.createObjectURL(file), status: "procesando", file, metadata }));
      previews.current.push(...nfs.map((f) => f.previewUrl));
      setFotos((prev) => [...prev, ...nfs]);
      nfs.forEach(enqueue);
    } catch (e) { setError(e.message); }
  };

  state.current = { auto, count: fotos.length, target, started };
  useEffect(() => {
    window.scanDepthResult = (result) => {
      if (result?.error) { setError(result.error); return; }
      if (!result?.base64) { setAuto(false); return; } // cerró la cámara: se corta el modo continuo
      const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
      addFiles([new File([bytes], "profundidad.jpg", { type: "image/jpeg" })], result.depthCapture);
      const s = state.current;
      if (s.auto && s.count + 1 < s.target) setTimeout(openNativeCamera, 700);
    };
    return () => { delete window.scanDepthResult; };
  });

  const shoot = () => { setAuto(true); if (native()) openNativeCamera(); else setCameraOpen(true); };
  const start = () => { if (!bloqueId) return; setStarted(true); ensureSession().catch((e) => setError(e.message)); if (native()) shoot(); };

  const measured = fotos.flatMap((f) => (f.status === "listo" ? f.fruits || [] : []));
  const mm = measured.map((f) => f.diameter_mm).filter(Number.isFinite);
  const reds = measured.map((f) => f.red_coverage_pct).filter(Number.isFinite);
  const avg = mm.length ? mm.reduce((a, b) => a + b, 0) / mm.length : null;
  const rojo = reds.length ? reds.reduce((a, b) => a + b, 0) / reds.length : null;
  const pending = fotos.some((f) => f.status === "procesando");
  const saved = fotos.filter((f) => f.status === "listo" || f.status === "guardado").length;
  const toRepeat = fotos.filter((f) => f.status === "listo" && (f.fruits || []).length && (f.fruits || []).every((x) => !Number.isFinite(x.diameter_mm))).length;

  const finish = async () => {
    setFinalizing(true); setError("");
    try {
      await queue.current;
      const fotosDb = await appClient.entities.Foto.filter({ session_id: sessionId });
      await appClient.entities.SesionMuestreo.update(sessionId, { ...samplingSummary(fotosDb), ended_at: new Date().toISOString() });
      navigate(`/sesion/${sessionId}`);
    } catch (e) { setError(e.message); } finally { setFinalizing(false); }
  };

  if (farm.loading) return <AppShell><Loading /></AppShell>;

  // Paso 1: elegir lote
  if (!started) {
    const otros = farm.fincaBloques.filter((b) => !sug.some((s) => s.id === b.id));
    return (
      <AppShell hideNav>
        <div className="max-w-xl mx-auto min-h-[100dvh] flex flex-col px-5 pt-3">
          <div className="flex items-center gap-1 -ml-3">
            <Link to="/" aria-label="Cerrar" className="w-11 h-11 flex items-center justify-center"><X className="w-5 h-5" /></Link>
            <h1 className="font-display text-[22px] font-bold flex-1 m-0">Nueva muestra</h1>
            {fincaChosen && farm.fincas.length > 1 && <button type="button" onClick={() => { setFincaChosen(false); setBloqueId(""); }} className="h-11 px-3.5 rounded-full border border-[#E6D9D5] bg-white text-sm font-semibold">{farm.finca?.name} · Cambiar</button>}
          </div>
          {error && <p role="alert" className="mt-2 p-3 rounded-xl bg-red-50 text-red-800">{error}</p>}
          {!fincaChosen ? (
            <>
              <p className="text-sm text-[#6E5A5D] mt-2 mb-0">¿En qué finca vas a muestrear?</p>
              <div className="flex flex-col gap-2.5 mt-3">
                {farm.fincas.map((f) => {
                  const n = farm.bloques.filter((b) => b.finca_id === f.id).length;
                  return (
                    <button key={f.id} type="button" onClick={() => { farm.setFincaId(f.id); setBloqueId(""); setFincaChosen(true); }}
                      className="flex items-center gap-3 w-full min-h-[72px] px-4 py-3 rounded-2xl bg-white border border-[#EFE4E1] text-left hover:border-[#7A1426]/40 active:scale-[.99] transition-transform">
                      <span className="flex-1"><b className="font-display text-xl">{f.name}</b><br /><span className="text-[13px] text-[#6E5A5D]">{n} {n === 1 ? "lote" : "lotes"}</span></span>
                      <ChevronRight className="w-5 h-5 text-[#9A8A8C]" />
                    </button>
                  );
                })}
              </div>
            </>
          ) : !farm.fincaBloques.length ? (
            <Card className="p-4 mt-4 text-sm">Todavía no hay lotes cargados. {user?.role === "admin" && <Link to="/admin" className="text-[#7A1426] underline">Cargar finca y lotes</Link>}</Card>
          ) : (
            <>
              <p className="text-sm text-[#6E5A5D] mt-2 mb-0">¿Qué lote vas a muestrear?</p>
              <div className="text-xs font-bold tracking-wide text-[#7A1426] mt-3">SUGERIDOS PARA HOY</div>
              <div role="radiogroup" aria-label="Lotes sugeridos" className="flex flex-col gap-2 mt-2">
                {sug.map((l) => {
                  const on = l.id === bloqueId;
                  return (
                    <button key={l.id} type="button" role="radio" aria-checked={on} onClick={() => setBloqueId(l.id)}
                      className={`flex items-center gap-3 w-full min-h-16 px-3.5 py-3 rounded-2xl bg-white text-left ${on ? "border-2 border-[#7A1426]" : "border border-[#EFE4E1]"}`}>
                      <span aria-hidden="true" className={`w-[22px] h-[22px] rounded-full flex-none box-border ${on ? "border-[7px] border-[#7A1426]" : "border-2 border-[#CDBFBC]"}`} />
                      <span className="flex-1"><b className="text-base">{l.name}</b><br /><span className="text-[13px] text-[#6E5A5D]">{l.why}</span></span>
                    </button>
                  );
                })}
              </div>
              {otros.length > 0 && <>
                <div className="text-xs font-bold tracking-wide text-[#6E5A5D] mt-4">OTROS LOTES</div>
                <div className="flex flex-wrap gap-2 mt-2">
                  {otros.map((b) => (
                    <button key={b.id} type="button" aria-pressed={b.id === bloqueId} onClick={() => setBloqueId(b.id)}
                      className={`h-11 px-4 rounded-full text-sm font-semibold border ${b.id === bloqueId ? "bg-[#7A1426] text-white border-[#7A1426]" : "bg-white border-[#E6D9D5]"}`}>{b.name}</button>
                  ))}
                </div>
              </>}
              <Card className="mt-4 p-3.5 flex items-center gap-3">
                <span className="flex-1"><b className="text-[15px]">Frutas a medir</b><br /><span className="text-[13px] text-[#6E5A5D]">Una fruta por foto, de distintas plantas</span></span>
                <button type="button" aria-label="Menos frutas" onClick={() => setTarget((t) => Math.max(10, t - 10))} className="w-11 h-11 rounded-full border border-[#E6D9D5] text-xl font-semibold">−</button>
                <span className="font-display text-2xl font-bold w-9 text-center" aria-live="polite">{target}</span>
                <button type="button" aria-label="Más frutas" onClick={() => setTarget((t) => Math.min(100, t + 10))} className="w-11 h-11 rounded-full border border-[#E6D9D5] text-xl font-semibold">+</button>
              </Card>
            </>
          )}
          <div className="flex-1" />
          {fincaChosen && <div className="sticky bottom-0 bg-[#FAF7F5] pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <button type="button" disabled={!bloque} onClick={start} className="w-full flex items-center justify-center gap-2.5 h-[58px] rounded-2xl bg-[#7A1426] text-white font-bold text-[17px] disabled:opacity-50">
              <Camera className="w-5 h-5" />{bloque ? `Empezar en ${bloque.name}` : "Elegí un lote"}
            </button>
            <div className="text-center text-xs text-[#6E5A5D] mt-2">Tomá la fruta entera, a 25–40 cm. La foto se dispara sola cuando está quieta.</div>
          </div>}
        </div>
      </AppShell>
    );
  }

  // Paso 2: captura
  const n = fotos.length;
  return (
    <AppShell hideNav>
      {cameraOpen && <GuidedCamera onClose={() => setCameraOpen(false)} onCapture={(file, metadata) => addFiles([file], metadata)} />}
      <div className="max-w-xl mx-auto min-h-[100dvh] flex flex-col px-5 pt-3">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Salir de la muestra" onClick={() => { if (!n) { setStarted(false); return; } if (window.confirm(saved ? "Salir sin terminar? Las fotos ya guardadas quedan en la muestra." : "Salir de la muestra?")) navigate(sessionId ? `/sesion/${sessionId}` : "/"); }} className="w-11 h-11 -ml-3 flex items-center justify-center"><X className="w-5 h-5" /></button>
          <div className="flex-1 min-w-0">
            <div className="font-display text-[22px] font-bold truncate">{bloque?.name}</div>
            <div className="text-[13px] text-[#6E5A5D]">{n} de {target} frutas{pending ? " · analizando…" : ""}</div>
          </div>
          {native() && (
            <label className="flex items-center gap-2 text-[13px] font-semibold min-h-11">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="w-5 h-5 accent-[#7A1426]" />
              Seguido
            </label>
          )}
        </div>
        <div className="h-1.5 rounded-full bg-[#F1E7E4] mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={n}>
          <div className="h-1.5 rounded-full bg-[#7A1426] transition-all" style={{ width: `${Math.min(100, (n / target) * 100)}%` }} />
        </div>
        {error && <p role="alert" className="mt-3 p-3 rounded-xl bg-red-50 text-red-800">{error}</p>}

        <div className="mt-3 bg-[#7A1426] text-white rounded-[20px] p-4 flex items-end gap-4">
          <div className="flex-1">
            <div className="text-[13px] opacity-85">Promedio en vivo</div>
            <div><span className="font-display text-[40px] font-bold leading-none">{fmt(avg)}</span> <span className="opacity-90">mm</span></div>
          </div>
          <div className="text-right">
            <div className="text-[13px] opacity-85">Rojo</div>
            <div className="font-display text-2xl font-bold">{Number.isFinite(rojo) ? `${Math.round(rojo)}%` : "—"}</div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 mt-3">
          {[...fotos].reverse().map((f) => {
            const fr = (f.fruits || [])[0];
            const ok = Number.isFinite(fr?.diameter_mm);
            const bad = f.status === "error" || (f.status === "listo" && !ok);
            return (
              <div key={f.tempId} className={`bg-white rounded-xl p-1.5 text-center ${bad ? "border-2 border-[#B7791F]" : "border border-[#EFE4E1]"}`}>
                <div className="relative">
                  <img src={f.previewUrl} alt="" className="w-full aspect-square object-cover rounded-lg" />
                  {f.status === "procesando" && <span className="absolute inset-0 flex items-center justify-center bg-white/50 rounded-lg"><Loader2 className="w-5 h-5 animate-spin text-[#7A1426]" /></span>}
                </div>
                <div className="text-xs font-bold mt-1">{f.status === "procesando" ? "…" : ok ? `${fmt(fr.diameter_mm)} mm` : f.status === "error" ? "Error" : f.status === "guardado" ? "Pendiente" : "Sin calibre"}</div>
                {bad && (
                  <div className="text-[10px] text-[#6E5A5D] leading-tight">
                    {fr?.lidar_silueta?.reason ? reasonText(fr.lidar_silueta.reason) : f.status === "listo" && !fr ? "sin granada" : ""}
                    {(f.status === "error" || f.status === "guardado") && <button type="button" onClick={() => { patch(f.tempId, { status: "procesando" }); enqueue(f); }} className="block mx-auto underline text-[#7A1426] py-1">Reintentar</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {n === 0 && <Card className="p-5 mt-3 text-center text-sm text-[#6E5A5D]">Apuntá a una granada entera, de frente, a unos 30 cm. Cuando el aro se pone verde la foto se toma sola.</Card>}
        {toRepeat > 0 && <p className="text-[13px] text-[#7A4E0E] mt-3">{toRepeat} {toRepeat === 1 ? "foto quedó" : "fotos quedaron"} sin calibre: sacá otra de una fruta distinta.</p>}

        <div className="flex-1" />
        <div className="sticky bottom-0 bg-[#FAF7F5] pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-3.5">
            <button type="button" onClick={() => fileInput.current?.click()} className="flex-1 h-[52px] rounded-2xl border border-[#E6D9D5] bg-white font-semibold flex items-center justify-center gap-2"><ImagePlus className="w-5 h-5" />Galería</button>
            <button type="button" onClick={shoot} aria-label="Tomar foto" className="w-[72px] h-[72px] rounded-full bg-[#7A1426] border-4 border-white shadow-[0_6px_16px_rgba(122,20,38,.35)] flex items-center justify-center text-white active:scale-95 transition-transform"><Camera className="w-7 h-7" /></button>
            <button type="button" disabled={!saved || finalizing} onClick={finish} className="flex-1 h-[52px] rounded-2xl bg-[#2A1A1D] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
              {finalizing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}Terminar
            </button>
          </div>
          {pending && finalizing && <div className="text-center text-xs text-[#6E5A5D] mt-2 flex items-center justify-center gap-1"><RotateCcw className="w-3 h-3" />Esperando que terminen de analizarse las fotos…</div>}
          <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ""; }} />
        </div>
      </div>
    </AppShell>
  );
}
