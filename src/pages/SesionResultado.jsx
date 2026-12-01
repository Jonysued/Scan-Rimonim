import React, { useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { appClient } from "@/api/appClient";
import AppShell from "@/components/layout/AppShell";
import AnnotatedPhoto from "@/components/sesion/AnnotatedPhoto";
import { ArrowLeft, Trash2, Share2, Check, Camera, RefreshCw } from "lucide-react";
import { Card, Chips, ColorStack, Kpi, Loading } from "@/components/r";
import { classDistribution, colorDistribution, fmt, lotStatus } from "@/lib/farm";
import { reasonText } from "@/lib/capture/lidarDiameter";
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel} from "@/components/ui/alert-dialog";
import {Dialog, DialogContent, DialogTitle, DialogDescription} from "@/components/ui/dialog";
import {toast} from "sonner";
import moment from "moment";
import {savePhoto,samplingSummary} from "@/lib/capture/savePhoto";
import {photoWithDiameterEstimates} from "@/lib/capture/lidarDiameter";
import {useAuth} from "@/lib/AuthContext";

export default function SesionResultado() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [expandedPhotoId, setExpandedPhotoId] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const {user}=useAuth();
  const [sesion, setSesion] = useState(null);
  const [bloque, setBloque] = useState(null);
  const [fotos, setFotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [analyzing,setAnalyzing]=useState(null);
  const [error,setError]=useState("");
  const [extra,setExtra]=useState({meta:null,clases:[]});
  const [tab,setTab]=useState("Todas");
  const [copied,setCopied]=useState(false);

  useEffect(() => {
    (async () => {
      const s = await appClient.entities.SesionMuestreo.get(id);
      setSesion(s);
      const [b, f] = await Promise.all([
        appClient.entities.Bloque.get(s.bloque_id),
        appClient.entities.Foto.filter({ session_id: id }),
      ]);
      setBloque(b);
      Promise.all([appClient.entities.MetaBloque.filter({bloque_id:b.id}),b.variedad_id?appClient.entities.ClaseComercial.filter({variedad_id:b.variedad_id}):[]])
        .then(([m,c])=>setExtra({meta:m[0]||null,clases:c})).catch(()=>{});
      const withUrls = await Promise.all(
        f.map(async (foto) => {
          if (!foto.storage_uri) return foto;
          try {
            const { signed_url } = await appClient.integrations.Core.CreateFileSignedUrl({ file_uri: foto.storage_uri });
            return { ...foto, signed_url };
          } catch {
            return foto;
          }
        })
      );
      setFotos(withUrls.map(photoWithDiameterEstimates));
      setLoading(false);
    })().catch(e=>{setError(e.message);setLoading(false);});
  }, [id]);

  // Fotos que quedaron con error o colgadas en "procesando" (más de 2 minutos)
  const stuck = fotos.filter(f => (f.status === 'error' || (f.status === 'procesando' && Date.now() - new Date(f.created_date || f.captured_at).getTime() > 120000)) && f.storage_uri && (user?.role === 'admin' || f.created_by === user?.id));
  const autoRetried = React.useRef(false);
  useEffect(() => {
    if (loading || autoRetried.current || !stuck.length) return;
    autoRetried.current = true;
    retryPending();
  }, [loading, stuck.length]); // eslint-disable-line react-hooks/exhaustive-deps

  async function retryPending() {
    for (const foto of stuck) await retryAnalysis(foto, true);
  }

  async function retryAnalysis(foto, force = false) {
    if(analyzing && !force)return;
    setAnalyzing(foto.id);setError("");
    try {
      const result=await savePhoto(appClient,{photoId:foto.id,storage_uri:foto.storage_uri,metadata:foto.capture_metadata},id);
      const updated=await appClient.entities.Foto.filter({session_id:id});
      setFotos(prev=>updated.map(f=>photoWithDiameterEstimates({...f,signed_url:prev.find(p=>p.id===f.id)?.signed_url})));
      const summary=samplingSummary(updated);
      setSesion(await appClient.entities.SesionMuestreo.update(id,summary));
      if(result.analysisError)setError(result.analysisError);
    } catch(e){setError(e.message);} finally{setAnalyzing(null);}
  }

  async function deleteSample() {
    if (user?.role !== 'admin' || deleting || analyzing) return;
    setDeleting(true); setError('');
    try {
      const result = await appClient.entities.SesionMuestreo.delete(id);
      if (result.cleanupWarning) toast.warning('Muestra eliminada. Algunas fotos almacenadas no pudieron borrarse.');
      else toast.success('Muestra eliminada.');
      navigate(bloque?.id ? `/bloque/${bloque.id}` : '/', {replace:true});
    } catch (e) { setError(e.message || 'No se pudo eliminar la muestra.'); }
    finally { setDeleting(false); setDeleteOpen(false); }
  }

  if (loading) return <AppShell><Loading /></AppShell>;
  if(!sesion)return <AppShell><p role="alert" className="m-5 p-3 rounded-xl bg-red-50 text-red-800">{error||"No se pudo cargar el muestreo."}</p></AppShell>;

  const expandedPhoto = fotos.find(f => f.id === expandedPhotoId);
  const fruits = fotos.flatMap(f => (f.fruits || []).map((fr, i) => ({...fr, foto: f, i})));
  const withCal = fruits.filter(f => Number.isFinite(f.diameter_mm));
  const avg = withCal.length ? withCal.reduce((a, f) => a + f.diameter_mm, 0) / withCal.length : sesion.avg_diameter_mm;
  const reds = fruits.map(f => f.red_coverage_pct).filter(Number.isFinite);
  const rojo = reds.length ? reds.reduce((a, b) => a + b, 0) / reds.length : sesion.red_pct;
  const meta = extra.meta?.target_diameter_mm;
  const status = lotStatus(avg, meta);
  const revisar = fotos.filter(f => f.status !== 'listo' || !(f.fruits || []).length || (f.fruits || []).some(fr => !Number.isFinite(fr.diameter_mm)));
  const shown = tab === 'Todas' ? fotos : revisar;
  const dist = classDistribution(fruits, extra.clases);
  const fecha = moment(sesion.started_at || sesion.created_date);
  const share = async () => {
    const text = `Muestra ${bloque?.name} ${fecha.format('D/M HH:mm')}: ${withCal.length} frutas, ${fmt(avg)} mm${Number.isFinite(rojo) ? `, ${Math.round(rojo)}% rojo` : ''}`;
    try { if (navigator.share) await navigator.share({title: `Muestra ${bloque?.name}`, text, url: location.href}); else { await navigator.clipboard.writeText(`${text}\n${location.href}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } } catch { /* cancelado */ }
  };
  const canRetry = foto => user?.role === 'admin' || foto.created_by === user?.id;

  return (
    <AppShell>
      <div className="max-w-4xl mx-auto px-3 md:px-8 pt-3 md:pt-8">
        <div className="flex items-center gap-1">
          <Link to={bloque ? `/bloque/${bloque.id}` : '/muestras'} aria-label="Volver" className="w-11 h-11 flex items-center justify-center"><ArrowLeft className="w-5 h-5" /></Link>
          <div className="flex-1 min-w-0">
            <h1 className="font-display text-[22px] font-bold m-0 truncate">Muestra {bloque?.name}</h1>
            <div className="text-[13px] text-[#6E5A5D] truncate">{fecha.calendar(null,{sameDay:'[Hoy] HH:mm',lastDay:'[Ayer] HH:mm',lastWeek:'dddd D HH:mm',sameElse:'D MMM YYYY HH:mm'})}{sesion.muestreador_name ? ` · ${sesion.muestreador_name}` : ''} · {fruits.length} frutas</div>
          </div>
          <button onClick={share} aria-label="Compartir" className="w-11 h-11 rounded-full border border-[#E6D9D5] bg-white flex items-center justify-center">{copied ? <Check className="w-5 h-5 text-[#2F7D4F]" /> : <Share2 className="w-5 h-5" />}</button>
          {user?.role === 'admin' && <button type="button" aria-label="Eliminar muestra" disabled={Boolean(analyzing) || deleting} onClick={()=>setDeleteOpen(true)} className="w-11 h-11 flex items-center justify-center text-red-700 disabled:opacity-50"><Trash2 className="w-5 h-5" /></button>}
        </div>
        <div className="px-2 md:px-0">
          {error&&<p role="alert" className="mt-3 p-3 rounded-xl bg-red-50 text-red-800">{error}</p>}
          {sesion.status === 'listo'
            ? <div className="mt-3 bg-[#E4F1E8] text-[#1F5C38] rounded-2xl px-3.5 py-3 text-sm font-semibold flex gap-2.5 items-center"><Check className="w-5 h-5" />Guardada. {withCal.length} de {fruits.length} frutas con calibre.</div>
            : <div className="mt-3 bg-[#FBF1DE] text-[#7A4E0E] rounded-2xl px-3.5 py-3 text-sm font-semibold">Muestra sin terminar o con análisis pendiente.</div>}

          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <Kpi big label="Calibre promedio" value={fmt(avg)} unit="mm"
              note={Number.isFinite(meta) && Number.isFinite(avg) ? (avg >= meta ? `En meta (${fmt(meta,0)} mm)` : `${fmt(meta - avg)} mm debajo de la meta`) : null}
              noteTone={status === 'ok' ? 'good' : status === 'cerca' ? 'warn' : 'bad'} />
            <Kpi big label="Color rojo" value={Number.isFinite(rojo) ? `${Math.round(rojo)}%` : '—'} note={Number.isFinite(extra.meta?.target_red_pct) ? `meta ${Math.round(extra.meta.target_red_pct)}%` : null} />
          </div>

          <div className="md:grid md:grid-cols-2 md:gap-4">
            <Card className="p-3.5 mt-3">
              <div className="font-bold text-[15px]">Por clase comercial</div>
              <div className="flex flex-col gap-2 mt-2.5">
                {dist.map(c => (
                  <div key={c.label} className="flex items-center gap-2.5 text-[13px]">
                    <span className="w-[74px] truncate">{c.label}</span>
                    <div className="flex-1 h-[18px] rounded-md bg-[#F5EEEC]"><div className="h-[18px] rounded-md bg-[#7A1426]" style={{width: `${c.pct}%`}} /></div>
                    <span className="w-9 text-right font-semibold">{c.pct}%</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-3.5 mt-3">
              <div className="font-bold text-[15px] mb-2">Color</div>
              <ColorStack dist={colorDistribution(fruits)} />
            </Card>
          </div>

          <div className="flex items-center justify-between mt-5 mb-2 gap-2">
            <h2 className="font-display text-lg font-bold m-0">Fotos</h2>
            {stuck.length > 0 && <button type="button" disabled={Boolean(analyzing)} onClick={retryPending} className="h-9 px-3 rounded-full bg-[#7A1426] text-white text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60"><RefreshCw className={`w-4 h-4 ${analyzing ? 'animate-spin' : ''}`} />{analyzing ? 'Analizando…' : `Reintentar ${stuck.length}`}</button>}
            <Chips label="Filtrar fotos" options={[{value:'Todas',label:'Todas'},{value:'Revisar',label:`Revisar (${revisar.length})`}]} value={tab} onChange={setTab} />
          </div>
          {shown.length === 0 && <Card className="p-4 text-sm text-[#6E5A5D]">{tab === 'Revisar' ? 'Ninguna foto para revisar.' : 'Sin fotos registradas.'}</Card>}
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {shown.map(foto => {
              const fr = (foto.fruits || [])[0];
              const ok = Number.isFinite(fr?.diameter_mm);
              return (
                <button key={foto.id} type="button" onClick={() => setExpandedPhotoId(foto.id)} aria-label={`Ver foto: ${ok ? fmt(fr.diameter_mm) + ' mm' : 'sin calibre'}`}
                  className={`bg-white rounded-xl p-1.5 text-center ${ok ? 'border border-[#EFE4E1]' : 'border-2 border-[#B7791F]'}`}>
                  {foto.signed_url ? <img src={foto.signed_url} alt="" className="w-full aspect-square object-cover rounded-lg" /> : <div className="w-full aspect-square rounded-lg bg-[#F4E9E5]" />}
                  <div className="text-xs font-bold mt-1">{ok ? `${fmt(fr.diameter_mm)} mm` : analyzing === foto.id ? 'Analizando…' : foto.status === 'error' ? 'Error' : foto.status !== 'listo' ? 'Pendiente' : fr ? 'Sin calibre' : 'Sin granada'}</div>
                  <div className="text-[10px] text-[#6E5A5D] truncate">{ok ? (Number.isFinite(fr.red_coverage_pct) ? `${Math.round(fr.red_coverage_pct)}% rojo` : '') : fr?.localization_status === 'uncertain' ? 'no se reconoció la fruta' : foto.status !== 'listo' ? 'falta analizar' : reasonText(fr?.lidar_silueta?.reason)}</div>
                </button>
              );
            })}
          </div>

          <div className="flex gap-2.5 mt-4">
            {bloque && <Link to={`/bloque/${bloque.id}`} className="flex-1 h-[52px] rounded-2xl border border-[#E6D9D5] bg-white flex items-center justify-center font-bold">Ver lote</Link>}
            {bloque && user?.role !== 'lector' && <Link to={`/nueva-sesion?bloque=${bloque.id}`} className="flex-1 h-[52px] rounded-2xl bg-[#7A1426] text-white flex items-center justify-center gap-2 font-bold"><Camera className="w-5 h-5" />Muestrear de nuevo</Link>}
          </div>
        </div>

        <AlertDialog open={deleteOpen} onOpenChange={open=>{if(!deleting)setDeleteOpen(open);}}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Eliminar esta muestra?</AlertDialogTitle>
              <AlertDialogDescription>Se eliminará el muestreo de {bloque?.name || 'este lote'} del {fecha.format('DD/MM/YYYY HH:mm')}, con sus {fotos.length} fotos y resultados. Dejará de formar parte de los indicadores. Esta acción no se puede deshacer.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
              <button type="button" disabled={deleting} onClick={deleteSample} className="bg-red-700 text-white rounded-md px-4 py-2 text-sm disabled:opacity-50">{deleting ? 'Eliminando…' : 'Eliminar definitivamente'}</button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Dialog open={Boolean(expandedPhoto)} onOpenChange={open => {if (!open) setExpandedPhotoId(null);}}>
          <DialogContent className="w-[calc(100%-1rem)] max-w-3xl max-h-[92dvh] overflow-y-auto rounded-xl p-4">
            <DialogTitle>Foto {fotos.findIndex(f => f.id === expandedPhotoId) + 1} de {fotos.length}</DialogTitle>
            <DialogDescription className="sr-only">Foto ampliada con el contorno usado para el calibre.</DialogDescription>
            {expandedPhoto && <>
              <AnnotatedPhoto src={expandedPhoto.signed_url} fruits={expandedPhoto.fruits || []} />
              {(expandedPhoto.fruits || []).map((fr, i) => <p key={i} className="text-sm mt-2">{Number.isFinite(fr.diameter_mm) ? `${fmt(fr.diameter_mm)} mm` : 'Sin calibre'}{fr.lidar_silueta?.view ? ` · vista ${fr.lidar_silueta.view.replace('-', ' ')}` : ''}{Number.isFinite(fr.red_coverage_pct) ? ` · ${Math.round(fr.red_coverage_pct)}% rojo` : ''}</p>)}
              {canRetry(expandedPhoto) && <button type="button" disabled={Boolean(analyzing)} onClick={() => retryAnalysis(expandedPhoto)} className="mt-3 h-11 px-4 rounded-xl border border-[#E6D9D5] text-sm font-semibold flex items-center gap-2 disabled:opacity-50"><RefreshCw className={`w-4 h-4 ${analyzing === expandedPhoto.id ? 'animate-spin' : ''}`} />{analyzing === expandedPhoto.id ? 'Analizando…' : expandedPhoto.status === 'listo' ? 'Volver a analizar' : 'Reintentar análisis'}</button>}
            </>}
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
