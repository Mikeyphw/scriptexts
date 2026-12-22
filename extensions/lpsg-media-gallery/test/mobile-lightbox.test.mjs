import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const mobile=fs.readFileSync(new URL('../src/45-mobile-first.part.js',import.meta.url),'utf8');
const model=vm.runInNewContext(mobile.slice(mobile.indexOf('    function mobileZoomBounds('),mobile.indexOf('    function mobileRenderZoom('))+'\n;({mobileZoomBounds,mobileZoomAnchor})');
test('zoom bounds permit only actual overflow beyond the viewport',()=>{
 for(const [w,h,vw,vh,s,x,y] of [[300,200,300,500,1,0,0],[300,200,300,500,2,150,0],[300,200,300,500,4,450,150],[400,600,800,600,2,0,300]]){
  const bounds=model.mobileZoomBounds(w,h,vw,vh,s);assert.equal(bounds.x,x);assert.equal(bounds.y,y);
 }
});
test('focal zoom keeps the same image point under the moving finger midpoint',()=>{
 const center={x:180,y:300},from={x:220,y:360},to={x:250,y:310};
 for(const [scale,x,y,next] of [[1,0,0,2],[2,15,-35,3.6],[3.6,-50,90,1.5]]){
  const result=model.mobileZoomAnchor(scale,x,y,next,from,to,center);
  assert.ok(Math.abs((from.x-center.x-x)/scale-(to.x-center.x-result.x)/next)<1e-9);
  assert.ok(Math.abs((from.y-center.y-y)/scale-(to.y-center.y-result.y)/next)<1e-9);
 }
});
