// Keep one packed instance stream per distant cluster and refine only visible tiles.
const EMISSIVE_RGB=new Set(['229,203,145','207,235,224','238,230,213','234,214,164','231,227,198','187,121,80']);
export function createStream(T,scene,{config,distant,materials,atlasInfo,counts,unpacked}){
 const {minX,minZ,minY,maxY,tile,tiles,palette}=config;
 const group=new T.Group();group.name='奉贤校区';scene.add(group);
 const lut=new Uint8Array(palette.length*6*6);
 for(let id=0;id<palette.length;id++){
  const p=palette[id],st=p[3]===6||(p[3]===0&&EMISSIVE_RGB.has(p[0]+','+p[1]+','+p[2]))?6:p[3];
  for(let face=0;face<6;face++){
   const slot=atlasInfo.faces[id][face===3?1:face===2?2:0],o=(id*6+face)*6;
   lut[o]=slot%atlasInfo.columns;lut[o+1]=Math.floor(slot/atlasInfo.columns);lut.set(atlasInfo.average[slot],o+2);lut[o+5]=st
  }
 }
 function pack(raw,ox=0,oz=0){const dst=new Uint8Array(raw.length/8*12);
  for(let i=0,j=0;i<raw.length;i+=8,j+=12){dst[j]=raw[i]+ox;dst[j+1]=raw[i+1];dst[j+2]=raw[i+2]+oz;const face=raw[i+3];dst[j+3]=face;dst[j+4]=raw[i+4];dst[j+5]=raw[i+5];const n=((raw[i+6]|raw[i+7]<<8)*6+face)*6;
   for(let k=0;k<6;k++)dst[j+6+k]=lut[n+k]}
  return dst
 }
 function mesh(data,material,x,z,span,dynamic=false){
  const geo=new T.InstancedBufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0,0,1,0],3));geo.setIndex([0,1,2,0,2,3]);
  const stream=new T.InstancedInterleavedBuffer(data,12,1);if(dynamic)stream.setUsage(T.DynamicDrawUsage);
  for(const [key,offset,normalize] of [['originFace',0,false],['sizeTile',4,false],['tintStyle',8,true]])geo.setAttribute(key,new T.InterleavedBufferAttribute(stream,4,offset,normalize));
  geo.instanceCount=data.length/12;const center=new T.Vector3(span/2,(maxY-minY)/2,span/2);geo.boundingSphere=new T.Sphere(center,center.length());
  const m=new T.Mesh(geo,material);m.position.set(x,minY,z);m.updateMatrix();m.matrixAutoUpdate=false;m.visible=false;m.userData.fade=1;
  m.onBeforeRender=()=>{material.uniforms.lodFade.value=m.userData.fade;material.uniforms.lodLeaving.value=!!m.userData.leaving;material.uniformsNeedUpdate=true};
  group.add(m);return m
 }
 const clusters=new Map(),span=4*tile;
 const cells=tiles.map(([x,z,offset,size,id])=>{
  const gx=Math.floor((x-minX)/span),gz=Math.floor((z-minZ)/span),key=gx+','+gz,cx=minX+gx*span,cz=minZ+gz*span;
  if(!clusters.has(key))clusters.set(key,{cells:[],x:cx,z:cz,mesh:null,dirty:true,length:0});
  const bucket=clusters.get(key),data=pack(distant.subarray(offset,offset+size),(x-cx)/4,(z-cz)/4);
  const cell={id,x,z,data,box:new T.Box3(new T.Vector3(x-8,minY,z-8),new T.Vector3(x+tile+8,maxY,z+tile+8)),bucket,
   low:false,level:'',meshes:{},loading:'',retry:0,lastUse:0,visible:false,score:0,distance:0};
  bucket.cells.push(cell);bucket.length+=data.length;return cell
 });
 for(const bucket of clusters.values())bucket.mesh=mesh(new Uint8Array(bucket.length),materials[1],bucket.x,bucket.z,span,true);
 let loadLimit=2,revision=0,loads=0,destroyed=false,lastUpdate=0,lastMode='',lastX=Infinity,lastZ=Infinity,lastY=Infinity,lastRange=0,lastBudget=0,lastDetailDist=0;
 let pending=[];
 let lastViewRevision=-1;
 const transitions=new Set();
 function endTransition(c){
  if(!c.transition)return;
  const {old,next,temporary}=c.transition;
  if(old){old.userData.fade=1;old.userData.leaving=false;old.visible=false}
  if(next){next.userData.fade=1;next.userData.leaving=false;next.visible=true}
  if(temporary){group.remove(temporary);temporary.geometry.dispose()}
  c.transition=null;transitions.delete(c);revision++
 }
 function refresh(c,animate=true){
  const selected=c.visible&&c.level?(c.meshes[c.level]||(c.level==='full'&&c.meshes.shell)||c.meshes.mid||null):null;
  const previous=c.selected||null;
  if(c.transition){
   if(!c.visible){endTransition(c)}
   else if(selected!==previous){
    const t=c.transition;
    const revTarget=selected||t.temporary;
    if(animate&&revTarget&&revTarget===t.old){
     // Smoothly reverse an in-progress crossfade instead of hard-snapping.
     const curFade=t.next.userData.fade||0;
     const nextFade=1-curFade;
     const prevOld=t.old;t.old=t.next;t.next=prevOld;
     t.old.userData.leaving=true;t.next.userData.leaving=false;
     t.old.userData.fade=t.next.userData.fade=nextFade;
     t.start=performance.now()-nextFade*360;
     c.selected=selected;c.wasVisible=c.visible;revision++;
     for(const m of Object.values(c.meshes)){const show=m===selected||m===t.old;if(m.visible!==show){m.visible=show;revision++}}
     const low=c.visible&&!selected&&!c.transition;if(c.low!==low){c.low=low;c.bucket.dirty=true}
     return;
    }
    endTransition(c);
   }
  }
  if(c.visible&&c.wasVisible&&animate&&previous!==selected){
   const temporary=(!previous||!selected)?mesh(c.data,materials[1],c.bucket.x,c.bucket.z,span):null;
   const old=previous||temporary,next=selected||temporary;
   old.visible=true;old.userData.leaving=true;old.userData.fade=0;
   next.visible=true;next.userData.leaving=false;next.userData.fade=0;
   c.transition={old,next,temporary,start:performance.now()};transitions.add(c);revision++
  }
  c.selected=selected;c.wasVisible=c.visible;
  for(const m of Object.values(c.meshes)){const show=m===selected||m===c.transition?.old;if(m.visible!==show){m.visible=show;revision++}}
  const low=c.visible&&!selected&&!c.transition;if(c.low!==low){c.low=low;c.bucket.dirty=true}
 }
 function advance(now){
  if(!transitions.size)return;
  for(const c of transitions){const t=c.transition,progress=(now-t.start)/360;
   if(progress>=1){endTransition(c);refresh(c,false)}else{t.old.userData.fade=t.next.userData.fade=Math.max(0,progress*progress*(3-2*progress));revision++}
  }
  flush()
 }
 function flush(){
  for(const b of clusters.values()){if(!b.dirty)continue;b.dirty=false;
   const geo=b.mesh.geometry,stream=geo.attributes.originFace.data;let n=0;
   for(const c of b.cells)if(c.low){stream.array.set(c.data,n);n+=c.data.length}
   geo.instanceCount=n/12;b.mesh.visible=n>0;if(n){stream.clearUpdateRanges();stream.addUpdateRange(0,n);stream.needsUpdate=true}revision++
  }
 }
 async function refine(c,level){
  c.loading=level;loads++;try{const suffix=level==='mid'?'.mid.gz':level==='full'?'.bin.gz':'.shell.gz';
   const raw=await unpacked(c.id+suffix);
   if(globalThis.requestIdleCallback)await new Promise(resolve=>requestIdleCallback(resolve,{timeout:42}));
   if(destroyed||(!c.visible&&!c.prefetch)||(c.level!==level&&!(level==='shell'&&c.level==='full')))return;
   c.meshes[level]=mesh(pack(raw),materials[level==='mid'?2:0],c.x,c.z,tile);refresh(c);flush()
  }catch{c.retry=performance.now()+7500}finally{c.loading='';loads--;pump()}
 }
 function pump(){
  while(!destroyed&&loads<loadLimit&&pending.length){
   const c=pending.shift(),level=c.level;
   if((c.visible||c.prefetch)&&level&&!c.meshes[level]&&!c.loading&&performance.now()>=c.retry)refine(c,level)
  }
 }
 function update(x,z,distance,y,camera,mode,detail=.8,view,spareMs=0,groundY=0,detailDist=192){
  const now=performance.now();advance(now);
  if(now-lastUpdate<200&&view.revision===lastViewRevision&&Math.hypot(x-lastX,z-lastZ)<8&&Math.abs(y-lastY)<6&&distance===lastRange&&detail===lastBudget&&detailDist===lastDetailDist&&mode===lastMode)return;
  lastUpdate=now;lastX=x;lastZ=z;lastY=y;lastRange=distance;lastMode=mode;lastBudget=detail;lastDetailDist=detailDist;lastViewRevision=view.revision;
  // Use altitude above local ground (AGL) rather than absolute Y so worlds at Y=64 behave identically to Y=-11.
  const agl=Math.max(0,y-groundY);
  const candidates=[],upcoming=[];let coarseFaces=0;
  const midRange=Math.max(760,680*detail+140);
  for(const c of cells){
   const dx=Math.max(0,c.x-x,x-c.x-tile),dz=Math.max(0,c.z-z,z-c.z-tile);
   c.distance=Math.hypot(dx,dz);c.visible=c.distance<distance&&view.current.intersectsBox(c.box);c.level='';c.prefetch=false;
   if(c.visible){
    c.lastUse=now;coarseFaces+=c.data.length/12;
    const hadMid=Boolean(c.selected);
    if(c.distance<midRange+(hadMid?48:0)&&agl<(hadMid?500:460))candidates.push(c)
   }else if(view.turning&&c.distance<420&&view.predicted.intersectsBox(c.box))upcoming.push(c)
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  loadLimit=spareMs>=3?4:2;
  // Keep face budget stable (no spareMs jitter) and generous enough for high-altitude & large detail ranges.
  let budget=Math.max(30000,240000*detail+Math.max(0,detailDist-160)*420-coarseFaces);
  // Cover the footprint of the whole view with mid before spending remaining faces on crisp 1:1 shells.
  const mediumBudget=budget*.52;let mediumSpent=0;
  for(const c of candidates){
   const cost=Math.max(0,counts[c.id][2]-c.data.length/12);
   const pad=c.selected===c.meshes.mid?mediumBudget*.08:0;
   if(mediumSpent+cost<=mediumBudget+pad){c.level='mid';mediumSpent+=cost;budget-=cost}
  }
  const shellRange=Math.max(240,detailDist+150,280*detail);
  for(const c of candidates){
   const n=counts[c.id],oldCount=c.level==='mid'?n[2]:c.data.length/12;
   const wasShell=Boolean(c.selected&&(c.selected===c.meshes.shell||c.selected===c.meshes.full));
   const near=c.distance<shellRange+(wasShell?48:0)&&agl<(wasShell?295:265);
   if(!near)continue;
   const cost=Math.max(0,n[1]-oldCount);
   const sticky=wasShell?Math.max(12000,budget*.12):0;
   // Monotonic priority: always upgrade nearby tiles directly beneath/around the camera,
   // and never skip a closer heavy tile to upgrade a farther cheap tile into a patchwork island.
   if(c.distance<128||cost<=budget+sticky){c.level='shell';budget=Math.max(0,budget-cost)}
   else break;
  }
  const fullRange=Math.max(52,48*detail);
  for(const c of candidates){
   const wasFull=c.selected===c.meshes.full;
   if(c.level!=='shell'||!c.meshes.shell||c.distance>fullRange+(wasFull?16:0)||agl>(wasFull?150:130))continue;
   const extra=Math.max(0,counts[c.id][0]-counts[c.id][1]);
   if(extra>budget)continue;
   c.level='full';budget-=extra;
  }
  const prefetch=upcoming.sort((a,b)=>a.distance-b.distance).slice(0,2);
  for(const c of prefetch){c.prefetch=true;c.level='mid';c.lastUse=now}
  for(const c of cells){refresh(c);
   for(const [k,m] of Object.entries(c.meshes)){if(m.visible||m===c.transition?.old||m===c.transition?.next)continue;
    if(c.distance>1150||now-c.lastUse>30000||(k==='full'&&c.distance>260)){
     group.remove(m);m.geometry.dispose();delete c.meshes[k]
    }}
  }
  flush();
  pending=candidates.filter(c=>c.level&&!c.meshes[c.level]&&!c.loading);
  pending.sort((a,b)=>Number(a.level==='full')-Number(b.level==='full'));
  pending.push(...prefetch.filter(c=>!c.meshes.mid&&!c.loading));pump()
 }
 function dispose(){destroyed=true;scene.remove(group);group.traverse(o=>o.geometry?.dispose())}
 return {update,dispose,get loading(){return loads>0||pending.length>0},get transitioning(){return transitions.size>0},get revision(){return revision}}
}
