import test from 'node:test';
import assert from 'node:assert/strict';
import {lotStats, lotStatus, periodSummary, alerts, suggestions, projectDate, classDistribution} from '../src/lib/farm.js';
const now=Date.parse('2026-11-30T12:00:00Z'),d=n=>new Date(now-n*86400000).toISOString();
const bloques=[{id:'a',name:'OP 1'},{id:'b',name:'OP 2'},{id:'c',name:'OP 3'}];
const metas=[{bloque_id:'a',target_diameter_mm:75,target_red_pct:60},{bloque_id:'b',target_diameter_mm:75}];
const sesiones=[
  {bloque_id:'a',status:'listo',started_at:d(8),avg_diameter_mm:75.9,red_pct:66,fruit_count:38},
  {bloque_id:'a',status:'listo',started_at:d(0),avg_diameter_mm:76.8,red_pct:69,fruit_count:42},
  {bloque_id:'b',status:'listo',started_at:d(10),avg_diameter_mm:70,red_pct:40,fruit_count:30},
  {bloque_id:'b',status:'borrador',started_at:d(0)}];
test('estado y crecimiento de cada lote',()=>{
  const [a,b,c]=lotStats({bloques,sesiones,metas,now});
  assert.equal(a.status,'ok');assert.ok(a.ready);assert.ok(Math.abs(a.growth-0.9*7/8)<1e-9);assert.equal(a.when,'hoy');
  assert.equal(b.status,'bajo');assert.ok(b.stale);assert.equal(c.status,'sin-datos');
  assert.equal(lotStatus(73,75),'cerca');
});
test('resumen del período ponderado por frutas',()=>{
  const s=periodSummary({sesiones,period:'Semana',now});
  assert.equal(s.muestras,1);assert.equal(s.frutas,42);assert.ok(Math.abs(s.cal-76.8)<1e-9);
  assert.ok(Math.abs(s.calDelta-(76.8-(75.9*38+70*30)/68))<1e-9);
});
test('alertas y sugerencias',()=>{
  const st=lotStats({bloques,sesiones,metas,now});
  const k=alerts(st).map(a=>a.kind);assert.deepEqual(k,['bajo','stale','ready']);
  assert.deepEqual(suggestions(st,2).map(l=>l.name),['OP 3','OP 2']);
});
test('proyección de fecha y clases',()=>{
  const p=projectDate([{t:d(14),v:74},{t:d(7),v:75},{t:d(0),v:76}],80,now);
  assert.equal(Math.round((p-now)/86400000),28);
  assert.equal(projectDate([{t:d(7),v:76},{t:d(0),v:75}],80,now),null);
  const dist=classDistribution([{diameter_mm:72},{diameter_mm:77},{diameter_mm:78},{diameter_mm:null}]);
  assert.deepEqual(dist.map(b=>b.n),[0,1,2,0,0]);
});
