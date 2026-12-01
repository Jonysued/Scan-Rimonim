import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeContourColor} from '../src/lib/capture/colorAnalysis.js';

function img(W,H,fill){const px=new Uint8ClampedArray(W*H*4);for(let y=0;y<H;y++)for(let x=0;x<W;x++){const [r,g,b]=fill(x,y);const i=(y*W+x)*4;px[i]=r;px[i+1]=g;px[i+2]=b;px[i+3]=255;}return px;}
const circle=Array.from({length:64},(_,i)=>({x:500+300*Math.cos(i*Math.PI/32),y:500+300*Math.sin(i*Math.PI/32)}));
test('cáscara roja, verde y mitad y mitad',()=>{
  const W=200,H=200,bg=[240,240,240];
  const inC=(x,y)=>Math.hypot(x-100,y-100)<60;
  assert.equal(analyzeContourColor(img(W,H,(x,y)=>inC(x,y)?[190,45,50]:bg),W,H,circle).color_category,'rojo');
  assert.equal(analyzeContourColor(img(W,H,(x,y)=>inC(x,y)?[110,150,60]:bg),W,H,circle).color_category,'verde');
  const half=analyzeContourColor(img(W,H,(x,y)=>inC(x,y)?(x<100?[150,20,30]:[110,150,60]):bg),W,H,circle);
  assert.equal(half.color_category,'rosado');assert.ok(half.red_coverage_pct>40&&half.red_coverage_pct<60);
});
test('la corona se excluye del color',()=>{
  const W=200,H=200;
  const px=img(W,H,(x,y)=>y<80?[110,150,60]:[150,20,30]);
  const crown=[{x:0.2,y:0.2},{x:0.8,y:0.2},{x:0.8,y:0.4},{x:0.2,y:0.4}];
  assert.equal(analyzeContourColor(px,W,H,circle,crown).red_coverage_pct,100);
});
