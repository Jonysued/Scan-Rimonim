// Persist the image record before optional analysis. Retry updates the same record.
import {segmentFruit} from './segmentFruit.js';
import {estimateLidarDiameter,METHOD} from './lidarDiameter.js';
import {analyzeContourColor,readPixels} from './colorAnalysis.js';
export const analyzeRetry = {delays: [2000, 5000]};
export async function savePhoto(client, foto, sessionId, variedadName, onSaved = () => {}) {
  const existingPhoto=Boolean(foto.photoId);
  const storage_uri = foto.storage_uri || (await client.integrations.Core.UploadPrivateFile({file: foto.file})).file_uri;
  foto.storage_uri = storage_uri;
  const photo = foto.photoId ? {id: foto.photoId} : await client.entities.Foto.create({
    session_id: sessionId, captured_at: new Date().toISOString(), storage_uri,
    capture_metadata: foto.metadata, measurement_status: 'unmeasured',
    status: 'procesando', fruit_count_estimate: null, avg_diameter_mm: null, fruits: [],
  });
  foto.photoId = photo.id;
  onSaved({photoId: photo.id, storage_uri});
  try {
    // Con señal débil en el campo el análisis puede fallar: se reintenta solo antes de marcar error
    let data;
    for (let attempt = 0; ; attempt++) {
      try { ({data} = await client.functions.invoke('analyzePhoto', {storage_uri, variedad_name: variedadName})); break; }
      catch (error) { if (attempt >= analyzeRetry.delays.length || /Iniciá sesión/.test(error.message)) throw error; await new Promise(r => setTimeout(r, analyzeRetry.delays[attempt])); }
    }
    const fruits = data.fruits || [];
    let segmentationError;
    for(const fruit of fruits) {
      if(fruit.localization_version!==4 || fruit.localization_status!=='seeded') continue;
      try {
        const points=await segmentFruit(client,storage_uri,fruit.segmentation_seed,fruit.crown_exclusion);
        Object.assign(fruit,{localization_status:points?'located':'uncertain',body_contour:points,segmentation_model:'mediapipe-magic-touch-v2'});
      } catch(error) {fruit.localization_status='uncertain';segmentationError=error.message;}
    }
    // Color medido en píxeles (si falla, queda el color de la IA)
    if(fruits.some(f=>f.localization_status==='located')) {
      try {
        let blob=foto.file instanceof Blob?foto.file:null;
        if(!blob){const {signed_url}=await client.integrations.Core.CreateFileSignedUrl({file_uri:storage_uri});blob=await (await fetch(signed_url)).blob();}
        const {pixels,W,H}=await readPixels(blob);
        for(const fruit of fruits) {
          if(fruit.localization_status!=='located')continue;
          const color=analyzeContourColor(pixels,W,H,fruit.body_contour,fruit.crown_exclusion);
          if(color)Object.assign(fruit,{color_ai:fruit.color_category??null},color);
        }
      } catch {/* color de la IA */}
    }
    for(const fruit of fruits) {
      const est=fruit.localization_status==='located'?estimateLidarDiameter(foto.metadata,fruit.body_contour,fruit.crown_exclusion):{status:'unavailable',reason:'no_contour',method:METHOD};
      fruit.lidar_silueta=est;
      delete fruit.lidar_estimate;
      if(est.status==='ok'){fruit.diameter_mm=est.diameter_mm;fruit.diameter_source=METHOD;fruit.measurement_status='measured';}
      else {fruit.diameter_mm=null;fruit.measurement_status=est.status==='revisar'?'revisar':'unmeasured';}
    }
    const measured=fruits.filter(f=>Number.isFinite(f.diameter_mm));
    const values = {status: 'listo', fruits, fruit_count_estimate: data.fruit_count_estimate ?? fruits.length,
      avg_diameter_mm: measured.length?measured.reduce((a,f)=>a+f.diameter_mm,0)/measured.length:null,
      measurement_status: measured.length?'measured':'unmeasured'};
    await client.entities.Foto.update(photo.id, values);
    return {...values, photoId: photo.id, storage_uri,analysisError:segmentationError};
  } catch (error) {
    // A failed reanalysis preserves the previous status and results.
    // Only a new photo with no successful analysis is marked as an error.
    if(!existingPhoto)await client.entities.Foto.update(photo.id, {status: 'error'}).catch(() => {});
    return {status: 'guardado', photoId: photo.id, storage_uri, analysisError: error.message};
  }
}

export function samplingSummary(photos) {
  const pending=photos.some(p=>p.status!=='listo');
  const fruits=photos.flatMap(p=>p.fruits||[]);
  const measured=fruits.filter(f=>Number.isFinite(f.diameter_mm)&&f.diameter_mm>0);
  const pct=pred=>pending||!fruits.length?null:100*fruits.filter(pred).length/fruits.length;
  return {
    status:pending?'borrador':'listo',photo_count:photos.length,fruit_count:fruits.length,
    avg_diameter_mm:measured.length?measured.reduce((sum,f)=>sum+f.diameter_mm,0)/measured.length:null,
    red_pct:fruits.some(f=>!['verde','rosado','rojo','rojo_oscuro'].includes(f.color_category))?null:pct(f=>f.color_category==='rojo'||f.color_category==='rojo_oscuro'),
  };
}
