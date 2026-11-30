import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateLidarDiameter,photoWithDiameterEstimates,fitCircle} from '../src/lib/capture/lidarDiameter.js';
import {savePhoto,samplingSummary} from '../src/lib/capture/savePhoto.js';

function sphere({radius=40,z=500,confidenceLevel=2,portrait=true}={}) {
  const w=portrait?192:256,h=portrait?256:192,fx=220,fy=220,cx=w/2,cy=h/2;
  const depth_mm=Array(w*h).fill(1000),confidence=Array(w*h).fill(confidenceLevel);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const q=((x-cx)/fx)**2+((y-cy)/fy)**2+1;
    const disc=z*z-q*(z*z-radius*radius);
    if(disc>=0) depth_mm[y*w+x]=Math.round((z-Math.sqrt(disc))/q);
  }
  const projected=radius*fx/Math.sqrt(z*z-radius*radius);
  const contour=Array.from({length:160},(_,i)=>({x:(cx+projected*Math.cos(i*Math.PI/80))*1000/w,y:(cy+projected*Math.sin(i*Math.PI/80))*1000/h}));
  return {metadata:{version:1,source:'arkit-scene-depth',orientation:'portrait-clockwise',width:w,height:h,image_width:w*6,image_height:h*6,depth_mm,confidence,intrinsics:{fx,fy,cx,cy}},contour};
}

test('silueta + LiDAR mide el diámetro real a distintas distancias y tamaños',()=>{
  for(const radius of [30,40,55])for(const front of [200,250,300,350,450]){
    const {metadata,contour}=sphere({radius,z:front+radius});
    const r=estimateLidarDiameter(metadata,contour);
    assert.equal(r.status,'ok',JSON.stringify(r));
    assert.ok(Math.abs(r.diameter_mm-radius*2)/(radius*2)<0.03,JSON.stringify(r));
  }
});
test('la escala no depende de la orientación de la grilla',()=>{
  const {metadata,contour}=sphere({portrait:false});
  assert.ok(Math.abs(estimateLidarDiameter(metadata,contour).diameter_mm-80)<2.5);
});
test('LiDAR suavizado (superficie plana) sigue midiendo con la distancia al frente',()=>{
  const {metadata,contour}=sphere({radius:40,z:300});
  metadata.depth_mm=metadata.depth_mm.map(z=>z===1000?1000:260);
  const r=estimateLidarDiameter(metadata,contour);
  assert.equal(r.status,'ok');assert.ok(Math.abs(r.diameter_mm-80)<2.5,JSON.stringify(r));
});
test('la corona y un bulto en el contorno no inflan el calibre',()=>{
  const {metadata,contour}=sphere({radius:40,z:300});
  const top=contour.reduce((a,p)=>p.y<a.y?p:a);
  const bumped=contour.map(p=>Math.hypot(p.x-top.x,p.y-top.y)<60?{x:p.x,y:p.y-40}:p);
  const crown=[{x:top.x/1000-.03,y:top.y/1000-.04},{x:top.x/1000+.03,y:top.y/1000-.04},{x:top.x/1000,y:top.y/1000+.02}];
  const r=estimateLidarDiameter(metadata,bumped,crown);
  assert.equal(r.status,'ok',JSON.stringify(r));assert.ok(Math.abs(r.diameter_mm-80)<3,JSON.stringify(r));
});
test('sin datos válidos nunca da calibre',()=>{
  const {metadata,contour}=sphere();
  for(const m of [null,{...metadata,confidence:metadata.confidence.map(()=>1)},{...metadata,intrinsics:{...metadata.intrinsics,fx:0}},{...metadata,image_width:100},{...metadata,depth_mm:[]}])
    assert.notEqual(estimateLidarDiameter(m,contour).status,'ok');
  assert.equal(estimateLidarDiameter(metadata,contour.map(p=>({x:p.x-Math.min(...contour.map(q=>q.x)),y:p.y}))).reason,'clipped_contour');
  const mixed={...metadata,depth_mm:metadata.depth_mm.map((z,i)=>z===1000||i%2?z:z+150)};
  assert.equal(estimateLidarDiameter(mixed,contour).reason,'mixed_depth');
});
test('el ajuste de círculo recupera centro y radio',()=>{
  const c=fitCircle(Array.from({length:40},(_,i)=>({x:50+20*Math.cos(i/6),y:70+20*Math.sin(i/6)})));
  assert.ok(Math.abs(c.cx-50)<1e-6&&Math.abs(c.cy-70)<1e-6&&Math.abs(c.r-20)<1e-6);
});
test('al guardar, el calibre medido queda en la fruta y en los promedios',async()=>{
  const {metadata,contour}=sphere({radius:40,z:300});let saved;
  const client={integrations:{Core:{UploadPrivateFile:async()=>({file_uri:'owner/lidar.jpg'}),CreateFileSignedUrl:async()=>{throw new Error('sin red');}}},
    entities:{Foto:{create:async value=>{saved=value;return {id:'photo'};},update:async(_,value)=>{saved={...saved,...value};}}},
    functions:{invoke:async()=>({data:{fruits:[{localization_status:'located',body_contour:contour,color_category:'rojo'}]}})}};
  const result=await savePhoto(client,{file:{},metadata},'session');
  assert.equal(result.status,'listo');
  assert.equal(saved.fruits[0].measurement_status,'measured');
  assert.ok(Math.abs(saved.fruits[0].diameter_mm-80)<2.5);
  assert.ok(Math.abs(saved.avg_diameter_mm-80)<2.5);
  assert.ok(Math.abs(samplingSummary([saved]).avg_diameter_mm-80)<2.5);
  assert.equal(saved.fruits[0].color_category,'rojo');
});
test('fotos viejas sin calibre se recalculan para mostrar, sin tocar medidas existentes',()=>{
  const {metadata,contour}=sphere({radius:40,z:300});
  const fruit={localization_status:'located',body_contour:contour,diameter_mm:null};
  const photo={capture_metadata:metadata,fruits:[fruit]};const before=structuredClone(photo);
  const shown=photoWithDiameterEstimates(photo);
  assert.ok(Math.abs(shown.fruits[0].diameter_mm-80)<2.5);assert.deepEqual(photo,before);
  assert.equal(photoWithDiameterEstimates({...photo,fruits:[{...fruit,diameter_mm:82}]}).fruits[0].diameter_mm,82);
});
