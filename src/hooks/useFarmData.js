import {useEffect, useMemo, useState} from 'react';
import {appClient} from '@/api/appClient';
import {lotStats} from '@/lib/farm';

const KEY = 'scan-finca';
// Carga una vez fincas, lotes, metas y muestras, y calcula el estado de cada lote.
export function useFarmData() {
  const [data, setData] = useState({fincas: [], bloques: [], metas: [], sesiones: [], variedades: []});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fincaId, setFincaIdState] = useState(() => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } });
  useEffect(() => {
    let alive = true;
    Promise.all([
      appClient.entities.Finca.list('name'),
      appClient.entities.Bloque.list('name'),
      appClient.entities.MetaBloque.list(),
      appClient.entities.SesionMuestreo.list('-started_at', 1000),
      appClient.entities.Variedad.list(),
    ]).then(([fincas, bloques, metas, sesiones, variedades]) => {
      if (alive) { setData({fincas, bloques, metas, sesiones, variedades}); setLoading(false); }
    }).catch(e => { if (alive) { setError(e.message); setLoading(false); } });
    return () => { alive = false; };
  }, []);
  const finca = data.fincas.find(f => f.id === fincaId) || data.fincas[0] || null;
  const setFincaId = id => { setFincaIdState(id); try { localStorage.setItem(KEY, id); } catch { /* sin almacenamiento */ } };
  const bloques = useMemo(() => data.bloques.filter(b => !finca || b.finca_id === finca.id).sort((a, b) => a.name.localeCompare(b.name, 'es', {numeric: true})), [data.bloques, finca]);
  const stats = useMemo(() => lotStats({bloques, sesiones: data.sesiones, metas: data.metas}), [bloques, data.sesiones, data.metas]);
  return {...data, loading, error, finca, setFincaId, fincaBloques: bloques, stats};
}
