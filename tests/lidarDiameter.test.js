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

// Granada como esferoide (a = radio ecuatorial, c = semieje polar) con el eje U en cualquier dirección.
// Se simula la foto por trazado de rayos: silueta exacta en perspectiva y profundidad LiDAR.
function spheroid({a=42,c=37,center=[0,0,340],U=[0,-1,0],crown=true,w=192,h=256,fx=220}={}) {
  const cx=w/2,cy=h/2,n=Math.hypot(...U);U=U.map(v=>v/n);
  const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
  const hitT=(x,y)=>{const d=[(x-cx)/fx,(y-cy)/fx,1],du=dot(d,U),cu=dot(center,U);
    const A=(dot(d,d)-du*du)/a**2+du*du/c**2,B=(-2*dot(d,center)+2*du*cu)/a**2-2*du*cu/c**2,C=(dot(center,center)-cu*cu)/a**2+cu*cu/c**2-1;
    const disc=B*B-4*A*C;return disc<0?null:(-B-Math.sqrt(disc))/(2*A);};
  const depth_mm=Array(w*h).fill(1000),confidence=Array(w*h).fill(2);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const t=hitT(x+.5,y+.5);if(t)depth_mm[y*w+x]=Math.round(t);}
  const pc={x:cx+fx*center[0]/center[2],y:cy+fx*center[1]/center[2]};
  const tip3=center.map((v,i)=>v+c*U[i]),tip={x:cx+fx*tip3[0]/tip3[2],y:cy+fx*tip3[1]/tip3[2]};
  let contour=[];
  for(let i=0;i<160;i++){const th=i*Math.PI/80;let lo=0,hi=150;
    for(let k=0;k<40;k++){const m=(lo+hi)/2;hitT(pc.x+m*Math.cos(th),pc.y+m*Math.sin(th))?lo=m:hi=m;}
    contour.push({x:pc.x+lo*Math.cos(th),y:pc.y+lo*Math.sin(th)});}
  const r=Math.max(...contour.map(p=>Math.hypot(p.x-pc.x,p.y-pc.y)));
  let crownPoly=null;
  const tipDist=Math.hypot(tip.x-pc.x,tip.y-pc.y);
  if(crown){
    crownPoly=Array.from({length:8},(_,i)=>({x:(tip.x+.22*r*Math.cos(i*Math.PI/4))/w,y:(tip.y+.22*r*Math.sin(i*Math.PI/4))/h}));
    // la corona sobresale del contorno cuando se ve de costado
    if(tipDist>r*.5)contour=contour.map(p=>{const d=Math.hypot(p.x-tip.x,p.y-tip.y);if(d>.25*r)return p;
      const ux=(p.x-pc.x),uy=(p.y-pc.y),l=Math.hypot(ux,uy);return {x:p.x+ux/l*.25*r*(1-d/(.25*r)),y:p.y+uy/l*.25*r*(1-d/(.25*r))};});
  }
  return {metadata:{version:1,source:'arkit-scene-depth',orientation:'portrait-clockwise',width:w,height:h,image_width:w*6,image_height:h*6,depth_mm,confidence,intrinsics:{fx,fy:fx,cx,cy}},
    contour:contour.map(p=>({x:p.x*1000/w,y:p.y*1000/h})),crown:crownPoly};
}
const near=(r,mm,tol=0.025)=>{assert.equal(r.status,'ok',JSON.stringify({...r,depth_mm:undefined}));assert.ok(Math.abs(r.diameter_mm-mm)/mm<tol,`esperado ${mm}, dio ${r.diameter_mm} (${r.view})`);};
const s2=Math.SQRT1_2;
test('granada achatada: mismo calibre desde arriba, de costado e inclinada',()=>{
  for(const [U,crown] of [[[0,0,-1],true],[[0,0,-1],false],[[0,-1,0],true],[[0,-1,0],false],[[0,-s2,-s2],true],[[s2,0,-s2],true],[[0.5,-0.8,-0.33],true],[[1,0,0],true]]){
    const {metadata,contour,crown:cp}=spheroid({U,crown});near(estimateLidarDiameter(metadata,contour,cp),84);
  }
});
test('de costado a 25, 30 y 40 cm',()=>{
  for(const z of [250,300,400]){const {metadata,contour,crown}=spheroid({center:[0,0,z+42]});near(estimateLidarDiameter(metadata,contour,crown),84);}
});
test('fruta fuera del centro de la foto (perspectiva corregida)',()=>{
  for(const center of [[80,0,330],[0,90,330],[60,-70,330]]){
    const {metadata,contour,crown}=spheroid({center,U:[0,-1,0]});const r=estimateLidarDiameter(metadata,contour,crown);
    near(r,84);assert.ok(r.off_center_deg>10);
  }
});
test('fruta alargada de costado: con la corona mide el ecuador, no el largo',()=>{
  const {metadata,contour,crown}=spheroid({a:38,c:45,U:[0,-1,0]});near(estimateLidarDiameter(metadata,contour,crown),76);
});
test('distintos tamaños comerciales',()=>{
  for(const a of [30,36,42,48,55]){const {metadata,contour,crown}=spheroid({a,c:a*.88,U:[0,-s2,-s2],center:[0,0,300+a]});near(estimateLidarDiameter(metadata,contour,crown),2*a);}
});
