import * as T from './vendor/three.module.js';
import {createDaylight} from './daylight.js';
import {loadWorld} from './world-render.js';
import {asset} from './assets.js';

const $=id=>document.getElementById(id);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
// 默认出生点：南门旁的步行落脚点（assets/visit-points.json 中的 walk 点）。
const SPAWN='south-gate';
const FALLBACK_WALK=[152.5,-11,287.5,0,-1];
const BODY={radius:.30,height:1.8,stepHeight:.60};

export async function buildTour({data,settings,progress,notify,sound,onError,onReady,onPosition}){
 const canvas=$('view'),renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
 renderer.outputColorSpace=T.SRGBColorSpace;
 const scene=new T.Scene(),skyColor=new T.Color(0xc6dee2);scene.background=skyColor;scene.fog=new T.Fog(skyColor,550,1800);
 const cam=new T.PerspectiveCamera(66,1,.12,7000);cam.rotation.order='YXZ';
 const hemi=new T.HemisphereLight(0xfff6e5,0x969b8d,2.25),sun=new T.DirectionalLight(0xffecc4,2.25);sun.position.set(-430,790,-360);scene.add(hemi,sun);
 const ground=new T.Mesh(new T.PlaneGeometry(9800,9800),new T.MeshBasicMaterial({color:0xbbc9b1}));ground.rotation.x=-Math.PI/2;ground.position.y=-66;scene.add(ground);
 const world=await loadWorld(T,scene,progress);
 let daylight=null,environmentStarted=false,environmentReady=false,environmentError=false,readyNotified=false;
 function streamEnvironment(){
  if(!environmentStarted){
   environmentStarted=true;
   createDaylight(scene,hemi,sun,ground,world).then(env=>{
    daylight=env;daylight.set(settings.time,elapsed,false);previousYaw=NaN;daylight.sky.position.copy(cam.position);wake()
   }).catch(()=>{world.setLight(new T.Vector3(-.5,.8,.2),new T.Vector3(.75,.78,.82),new T.Vector3(.52,.46,.35),new T.Vector4(0,0,1,0),0)})
  }
  if(!environmentReady&&!environmentError){
   environmentReady=true;Promise.resolve(world.startStreaming()).catch(()=>{environmentReady=false;environmentError=true;notify('校园建筑载入失败，请刷新重试')})
  }
 }
 const pos=new T.Vector3(),prev=new T.Vector3(),dir=new T.Vector3(),focus=new T.Vector3(),probe=new T.Vector3();
 const doorOutline=new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(1,1,1)),new T.LineBasicMaterial({color:0x101010,transparent:true,opacity:.68}));
 doorOutline.visible=false;doorOutline.renderOrder=8;scene.add(doorOutline);
 let lastDoorCheck=0,submerged=false,currentFov=66,lastReportedX=NaN,lastReportedZ=NaN,lastReportTime=0;
 function walkFor(point){const walk=data.visits?.[point.id]?.walk;return Array.isArray(walk)&&walk.length>=5?walk:FALLBACK_WALK}
 const spawnWalk=walkFor({id:SPAWN});
 const img=new Image();img.src=asset('assets/world/overhead.webp');const mini=$('minimap'),ctx=mini.getContext('2d');
 let mode='',yaw=0,pitch=0,running=false,paused=false,positioned=false,last=0,elapsed=0,uiTime=0,lastArea='',danger=false,lastBoundarySound=-100,frame=0,keys=new Set(),lookTouch=null,lastLook=null;
 const feet=new T.Vector3(),delta=new T.Vector3();
 let walking=true,grounded=false,crouching=false,vy=0,eyeHeight=1.62,stepDistance=0,footfall=0,jumpBlock=false,flightAirborne=false;
 let visualEye=1.62,stepOffset=0,stepVel=0,vx=0,vz=0,flyVy=0,inWater=false,jumpCooldown=0,crouchCheck=false,autoSprint=false,lastWTap=-1000;
 let arrival=0,dragStart=null,lastSpace=-1000;
 // 统一的双击空格 / 双击触屏跳跃键逻辑：步行时起飞，飞行时取消飞行并自然落回地面（对齐 Minecraft 创造模式）。
 function tapSpace(windowMs=340){
  if(paused||mode!=='tour')return;
  const now=performance.now();
  if(now-lastSpace<windowMs){
   changeLocomotion();
   jumpBlock=true;
   lastSpace=-1000;
  }else lastSpace=now;
 }
 const bodyOptions={...BODY};
 const FLY_BASE=18,FLY_SPRINT=45,FLY_LIFT=16,FLY_MIN_Y=-40,FLY_MAX_Y=320;
 function reportPosition(force=false){
  if(!onPosition)return;
  const rx=Math.round(pos.x),rz=Math.round(pos.z),now=performance.now();
  if(!force&&(now-lastReportTime<450||Math.hypot(rx-lastReportedX,rz-lastReportedZ)<3))return;
  lastReportedX=rx;lastReportedZ=rz;lastReportTime=now;
  onPosition(rx,rz);
 }
 function inputLabels(){
  $('modeLabel').textContent=walking?'漫步校园 · 步行':'自由飞行';
  document.body.classList.toggle('is-flying',!walking);
  const pad=$('touchkeys')?.querySelectorAll('button');
  if(pad&&pad.length===2){
   const labels=walking?['跳跃','潜行']:['上升','下降'];
   pad.forEach((button,index)=>{button.setAttribute('aria-label',labels[index]);button.title=labels[index]});
  }
  const toggle=document.querySelector('[data-action="locomotion"]');
  if(toggle){
   toggle.setAttribute('aria-pressed',String(!walking));
   toggle.title=walking?'切换自由飞行（F）':'切换步行（F）';
   const tip=toggle.querySelector('span');
   if(tip)tip.textContent=walking?'自由飞行':'切换步行';
   toggle.dataset.short=walking?'飞行':'步行';
  }
  const door=document.querySelector('[data-action="interact"]');
  if(door)door.disabled=!walking;
 }
 let idleTimer=0,previousYaw=NaN,previousPitch=NaN,lastRevision=-1,previousTime=-1;
 let currentRatio=1,lastW=0,lastH=0,lastRange=0,monitorTime=0,monitorFrames=0,adaptive=1;
 let nextFrame=0,spareMs=0,frameCPU=8;
 function detailChunks(){
  const base=clamp(Math.round((Number(settings.detailRadius)||192)/16),4,32);
  if(settings.quality==='high')return base;
  if(settings.quality==='low')return Math.max(4,Math.round(base*.65));
  return Math.max(4,Math.round(base*(.72+.28*adaptive)));
 }
 function config(){const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight;
  const ratio=Math.min(devicePixelRatio,settings.quality==='high'?1.65:1.15)*(settings.quality==='low'?.67:settings.quality==='high'?1:adaptive);
  const resized=w!==lastW||h!==lastH||ratio!==currentRatio;
  if(resized){renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();lastW=w;lastH=h;currentRatio=ratio}
  const range=settings.distance;
  if(!submerged&&lastRange!==range){scene.fog.near=range*.47;scene.fog.far=range*1.02;lastRange=range}
  world.update(pos.x,pos.z,range,pos.y,cam,mode,settings.quality==='high'?1.55:settings.quality==='low'?.52:adaptive*1.18,spareMs,detailChunks());
  return resized
 }
 function orient(v){yaw=Math.atan2(-v.x,-v.z);pitch=Math.asin(clamp(v.y,-1,1))}
 function vector(){return dir.set(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch))}
 function resetCameraMotion(){
  visualEye=eyeHeight;stepOffset=0;stepVel=0;vx=0;vz=0;flyVy=0;
  inWater=false;jumpCooldown=0;crouchCheck=false;autoSprint=false;lastWTap=-1000;
 }
 function updateCameraSmoothing(dt){
  let active=false;
  const eyeDiff=eyeHeight-visualEye;
  if(Math.abs(eyeDiff)>.0004){
   visualEye+=eyeDiff*(1-Math.exp(-15*dt));
   if(Math.abs(eyeHeight-visualEye)<=.0004)visualEye=eyeHeight;
   else active=true;
  }else visualEye=eyeHeight;
  if(Math.abs(stepOffset)>.0004||Math.abs(stepVel)>.004){
   const w=22,e=Math.exp(-w*dt);
   if(stepOffset<0)stepVel=Math.min(stepVel,-stepOffset*w);
   else if(stepOffset>0)stepVel=Math.max(stepVel,-stepOffset*w);
   const c=stepVel+w*stepOffset;
   stepOffset=(stepOffset+c*dt)*e;
   stepVel=(stepVel-w*c*dt)*e;
   if(Math.abs(stepOffset)<=.0004&&Math.abs(stepVel)<=.004){stepOffset=0;stepVel=0}
   else active=true;
  }else{stepOffset=0;stepVel=0}
  return active;
 }
 function setCamera(){vector();
  cam.position.set(pos.x,pos.y-eyeHeight+visualEye+stepOffset,pos.z);
  cam.rotation.set(pitch,yaw,0,'YXZ');
  if(daylight)daylight.sky.position.copy(cam.position);
  cam.updateMatrixWorld()
 }
 function begin(){
  stop();walking=true;crouching=false;grounded=false;positioned=false;vy=0;eyeHeight=1.62;jumpBlock=false;environmentError=false;
  resetCameraMotion();
  mode='tour';running=true;paused=false;last=performance.now();lastArea='';uiTime=0;elapsed=0;danger=false;lastBoundarySound=-100;
  $('game').hidden=false;$('cross').hidden=false;inputLabels()
 }
 // 把脚放到 (x,z) 附近的地面高度上；refine 之后再用地形碰撞盒微调。
 function standAt(waypoint,token){
  const [x,y,z,dx,dz]=waypoint,ground=world.heightAt(x,z);
  feet.set(x,Number.isFinite(ground)?ground:y,z);
  eyeHeight=1.62;pos.copy(feet);pos.y+=eyeHeight;positioned=true;
  orient(focus.set(dx||0,0,dz||-1).normalize());
  grounded=false;vy=0;crouching=false;stepDistance=0;resetCameraMotion();previousYaw=NaN;
  reportPosition(true);drawUI();setCamera();config();
  refineStand(x,y,z,token)
 }
 async function refineStand(x,y,z,token){
  try{await world.prepareBody(x,z)}catch{}
  if(token!==arrival||!running)return;
  if(Math.hypot(pos.x-x,pos.z-z)>4)return;
  let height=null;
  for(const offset of [0,.25,.5,1,-.25,-.5,1.5,-1]){probe.set(x,y+offset+.0001,z);if(world.bodyClear(probe)){height=probe.y;break}}
  if(height===null)height=Math.max(world.heightAt(x,z),y)+.05;
  if(Math.abs(feet.y-height)>.02){
   const dy=height-feet.y;
   feet.set(x,height,z);pos.copy(feet);pos.y+=eyeHeight;
   if(Math.abs(dy)<=1.2){stepOffset=clamp(stepOffset-dy,-.95,.95);stepVel=0}
   else{stepOffset=0;stepVel=0}
   grounded=false;vy=0;previousYaw=NaN;wake()
  }
 }
 function landSpawn(){const token=++arrival;lastArea='';standAt(spawnWalk,token)}
 async function startTour(point,options={}){
  const fly=Boolean(options.fly);
  begin();
  if(options.exact&&Number.isFinite(options.x)&&Number.isFinite(options.z)){
   const ok=await teleportExact(options.x,options.z,{fly:options.fly!==false});
   if(!ok){
    if(point){await teleport(point)}else landSpawn();
    if(fly){setFlying(true,{lift:point?24:18})}
    notify(point?'该位置超出校园实景范围，已传送至最近地标：'+point.name:'该位置超出校园实景范围，已返回默认入口');
   }
  }else{
   if(point){await teleport(point)}
   else landSpawn();
   if(fly){setFlying(true,{lift:point?24:18})}
  }
  startLoop()
 }
 // 自由飞行：无重力，但保留实体碰撞体积（不能穿墙/穿地形）；仅受校园边界与高度范围约束。
 function setFlying(value,options={}){
  if(mode!=='tour')return;
  value=Boolean(value);
  if(value!==walking)return;
  if(value){
   walking=false;crouching=false;vy=0;flyVy=0;grounded=false;eyeHeight=1.62;jumpBlock=keys.has('Space');flightAirborne=false;
   inWater=false;autoSprint=false;crouchCheck=false;jumpCooldown=0;
   if(options.lift){pos.y=Math.min(FLY_MAX_Y,pos.y+options.lift);resetCameraMotion()}
  }else{
   const prevCamY=pos.y-eyeHeight+visualEye+stepOffset;
   walking=true;vy=0;flyVy=0;grounded=false;crouching=false;jumpBlock=keys.has('Space');flightAirborne=false;
   autoSprint=false;crouchCheck=false;jumpCooldown=0;
   feet.copy(pos);feet.y-=eyeHeight;
   let clear=false;
   for(let i=0;i<=32;i++){probe.copy(feet);probe.y+=i;if(world.bodyClear(probe,{height:1.8,radius:.3})){feet.copy(probe);clear=true;break}}
   if(!clear)feet.y=Math.max(feet.y,world.heightAt(pos.x,pos.z));
   eyeHeight=1.62;visualEye=1.62;
   pos.copy(feet);pos.y+=eyeHeight;
   const dy=pos.y-prevCamY;
   if(Math.abs(dy)<=1.2&&Math.abs(dy)>.005){stepOffset=clamp(-dy,-.95,.95);stepVel=0}
   else{stepOffset=0;stepVel=0}
   const hs=Math.hypot(vx,vz);
   if(hs>5.62){vx*=5.62/hs;vz*=5.62/hs}
  }
  previousYaw=NaN;inputLabels();drawUI();setCamera();wake();
 }
 function changeLocomotion(){setFlying(walking)}
 async function teleport(p){
  const token=++arrival;
  const waypoint=walkFor(p);
  await world.prepareBody(waypoint[0],waypoint[2]);if(token!==arrival)return;
  let height=null;
  for(const offset of [0,.25,.5,1,-.25,-.5,1.5,-1]){probe.set(waypoint[0],waypoint[1]+offset+.0001,waypoint[2]);if(world.bodyClear(probe)){height=probe.y;break}}
  if(height===null)height=Math.max(world.heightAt(waypoint[0],waypoint[2]),waypoint[1])+.05;
  feet.set(waypoint[0],height,waypoint[2]);
  await world.prepareVisit(feet.x,feet.y+1.62,feet.z,detailChunks());if(token!==arrival)return;
  pos.copy(feet);pos.y+=1.62;positioned=true;orient(focus.set(waypoint[3],0,waypoint[4]).normalize());
  eyeHeight=1.62;crouching=false;vy=0;grounded=false;stepDistance=0;resetCameraMotion();
  inputLabels();previousYaw=NaN;lastArea=p.id;region(p.name);reportPosition(true);drawUI();setCamera();config()
 }
 // 右键地图“进入实景”：直接传送到目标坐标 (x, z) 上空的安全高度并进入自由飞行，避免卡墙或穿模。
 async function teleportExact(x,z,options={}){
  if(!Number.isFinite(x)||!Number.isFinite(z)||world.boundaryDistance(x,z)<6)return false;
  const token=++arrival;
  const fly=options.fly!==false;
  await world.prepareBody(x,z);if(token!==arrival)return true;
  let maxH=-Infinity;
  for(const dx of [-10,-5,0,5,10]){
   for(const dz of [-10,-5,0,5,10]){
    const h=world.heightAt(x+dx,z+dz);
    if(Number.isFinite(h)&&h>maxH)maxH=h;
   }
  }
  const baseY=Number.isFinite(maxH)?maxH:0;
  let y=clamp(baseY+18,FLY_MIN_Y+4,FLY_MAX_Y-12);
  for(let step=0;step<=48;step+=2){
   probe.set(x,y+step,z);
   if(world.bodyClear(probe,{height:1.8,radius:.6})){y=probe.y;break}
  }
  y=clamp(y,FLY_MIN_Y+2,FLY_MAX_Y-4);
  await world.prepareVisit(x,y+1.62,z,detailChunks());if(token!==arrival)return true;
  feet.set(x,y,z);pos.set(x,y+1.62,z);positioned=true;
  let lookDx=0,lookDz=-1;
  if(data.landmarks.length){
   const near=data.landmarks.reduce((a,b)=>((b.x-x)**2+(b.z-z)**2<(a.x-x)**2+(a.z-z)**2?b:a));
   const dist=Math.hypot(near.x-x,near.z-z);
   if(dist>12){lookDx=(near.x-x)/dist;lookDz=(near.z-z)/dist}
  }
  yaw=Math.atan2(-lookDx,-lookDz);pitch=-.38;
  walking=!fly;crouching=false;vy=0;grounded=false;eyeHeight=1.62;stepDistance=0;resetCameraMotion();
  jumpBlock=keys.has('Space');flightAirborne=fly;
  lastArea='';$('miniPlace').textContent='奉贤校区';checkRegion();
  inputLabels();previousYaw=NaN;reportPosition(true);drawUI();setCamera();config();
  return true;
 }
 function region(name){$('miniPlace').textContent=name;$('area').textContent=name;$('area').classList.remove('arrived');void $('area').offsetWidth;$('area').classList.add('arrived')}
 function checkRegion(){if(!data.landmarks.length)return;const near=data.landmarks.reduce((a,b)=>((b.x-pos.x)**2+(b.z-pos.z)**2<(a.x-pos.x)**2+(a.z-pos.z)**2?b:a));
  if(Math.hypot(near.x-pos.x,near.z-pos.z)<125&&near.id!==lastArea){lastArea=near.id;region(near.name)}}
 function drawMap(){
  const w=mini.width,h=mini.height;ctx.fillStyle='#667665';ctx.fillRect(0,0,w,h);
  const scale=.39,point=(x,z)=>[(x-pos.x)*scale+w/2,(z-pos.z)*scale+h/2],bounds=world.bounds;
  if(img.complete&&img.naturalWidth)ctx.drawImage(img,...point(bounds.minX,bounds.minZ),(bounds.maxX-bounds.minX)*scale,(bounds.maxZ-bounds.minZ)*scale);
  for(const p of data.landmarks){const [x,y]=point(p.x,p.z);if(x<0||y<0||x>w||y>h)continue;ctx.fillStyle='#e4f4cb';ctx.fillRect(x-2,y-2,4,4);ctx.strokeStyle='#3c6855';ctx.strokeRect(x-2,y-2,4,4)}
  ctx.save();ctx.translate(w/2,h/2);ctx.rotate(-yaw);ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(5,5);ctx.lineTo(0,3);ctx.lineTo(-5,5);ctx.closePath();ctx.fillStyle='#ffcadc';ctx.fill();ctx.strokeStyle='#5b3044';ctx.lineWidth=2;ctx.stroke();ctx.restore();
  ctx.font='bold 12px monospace';ctx.strokeStyle='#203025';ctx.fillStyle='white';ctx.strokeText('N',6,15);ctx.fillText('N',6,15)
 }
 function drawUI(){$('perfHud').hidden=!settings.stats;drawMap();$('coordinates').textContent='XYZ  '+[pos.x,pos.y,pos.z].map(Math.round).join('  /  ')}
 function move(dt){
  const axis=(a,b)=>Number(keys.has(a))-Number(keys.has(b));
  const f=clamp(axis('KeyW','KeyS'),-1,1),s=clamp(axis('KeyD','KeyA'),-1,1);
  const turn=axis('ArrowLeft','ArrowRight');yaw+=turn*dt*1.52;
  pitch=clamp(pitch+axis('ArrowUp','ArrowDown')*dt*1.14,-1.32,1.32);
  vector();prev.copy(pos);
  const shift=keys.has('ShiftLeft')||keys.has('ShiftRight');
  const wantCrouch=shift||keys.has('KeyC');
  if(walking){
   feet.copy(pos);feet.y-=eyeHeight;
   if(wantCrouch){crouching=true;autoSprint=false}
   else if(!crouching||world.bodyClear(feet,{height:1.8,radius:.3}))crouching=false;
   crouchCheck=false;
   bodyOptions.height=crouching?1.5:1.8;bodyOptions.stepHeight=BODY.stepHeight;
   eyeHeight=crouching?1.27:1.62;
   inWater=world.isFluid(feet.x,feet.y+.35,feet.z);
   bodyOptions.sneak=crouching&&!inWater;
   if(f<=0||crouching)autoSprint=false;
   const sprint=!crouching&&(keys.has('KeyR')||autoSprint);
   const hasInput=f!==0||s!==0;
   const norm=Math.max(1,Math.hypot(f,s));
   const speed=inWater?(sprint?3.8:2.5):crouching?1.35:sprint?5.62:4.32;
   const wishX=(-Math.sin(yaw)*f+Math.cos(yaw)*s)*speed/norm;
   const wishZ=(-Math.cos(yaw)*f-Math.sin(yaw)*s)*speed/norm;
   const rate=inWater?7.5:(grounded?(hasInput?18:16):(hasInput?6.5:1.6));
   const blend=1-Math.exp(-rate*dt);
   vx+=(wishX-vx)*blend;vz+=(wishZ-vz)*blend;
   if(!hasInput&&Math.hypot(vx,vz)<.015){vx=0;vz=0}
   jumpCooldown=Math.max(0,jumpCooldown-dt);
   if(inWater){
    if(keys.has('Space'))vy=Math.min(3.8,vy+20*dt);
    else if(wantCrouch)vy=Math.max(-3.6,vy-14*dt);
    else vy=Math.max(-2.6,vy-7.5*dt);
    vy*=Math.exp(-3*dt);
   }else{
    if(keys.has('Space')&&grounded&&!jumpBlock&&jumpCooldown<=0){
     vy=8.95;grounded=false;jumpCooldown=.45;
     if(sprint&&f>0){vx+=-Math.sin(yaw)*.85;vz+=-Math.cos(yaw)*.85}
    }
    vy=Math.max(-65,vy-32*dt);
    vy*=Math.exp(-.4*dt);
   }
   delta.set(vx*dt,vy*dt,vz*dt);
   const moved=world.moveBody(feet,delta,bodyOptions);
   if(moved.ready){
    grounded=moved.grounded;
    if(moved.hitX)vx=0;
    if(moved.hitZ)vz=0;
    if(moved.hitY)vy=0;
    if(moved.stepped>.005){stepOffset=clamp(stepOffset-moved.stepped,-.95,.6)}
    if(inWater&&keys.has('Space')&&(moved.hitX||moved.hitZ)&&!world.isFluid(feet.x,feet.y+1.15,feet.z)){vy=Math.max(vy,6.2)}
    if(autoSprint&&(moved.hitX||moved.hitZ)&&Math.hypot(vx,vz)<1.2)autoSprint=false;
    pos.copy(feet);pos.y+=eyeHeight;
   }else{vx=0;vz=0;vy=0;grounded=false}
   if(grounded&&!inWater){const traveled=Math.hypot(pos.x-prev.x,pos.z-prev.z);stepDistance+=traveled;
    if(stepDistance>1.75){stepDistance%=1.75;sound('stone'+(1+(footfall++%3)))}}
   pos.y=Math.min(420,pos.y);
  }else{
   // 自由飞行：无重力，但保留实体碰撞体积（不能穿墙/穿地形）。
   inWater=false;autoSprint=false;crouchCheck=false;
   const sprint=keys.has('KeyR');
   const lift=Number(keys.has('Space'))-Number(wantCrouch);
   const hasInput=f!==0||s!==0;
   const norm=Math.max(1,Math.hypot(f,s)),speed=sprint?FLY_SPRINT:FLY_BASE;
   const wishX=(-Math.sin(yaw)*f+Math.cos(yaw)*s)*speed/norm;
   const wishZ=(-Math.cos(yaw)*f-Math.sin(yaw)*s)*speed/norm;
   const wishY=lift*FLY_LIFT;
   const hBlend=1-Math.exp(-(hasInput?13:11)*dt);
   const vBlend=1-Math.exp(-(lift?14:12)*dt);
   vx+=(wishX-vx)*hBlend;vz+=(wishZ-vz)*hBlend;flyVy+=(wishY-flyVy)*vBlend;
   if(!hasInput&&Math.hypot(vx,vz)<.02){vx=0;vz=0}
   if(!lift&&Math.abs(flyVy)<.02)flyVy=0;
   delta.set(vx*dt,flyVy*dt,vz*dt);
   feet.copy(pos);feet.y-=eyeHeight;
   bodyOptions.height=BODY.height;bodyOptions.stepHeight=0;bodyOptions.sneak=false;
   const moved=world.moveBody(feet,delta,bodyOptions);
   if(moved.ready){
    if(moved.hitX)vx=0;
    if(moved.hitZ)vz=0;
    if(moved.hitY)flyVy=0;
    pos.copy(feet);pos.y+=eyeHeight;pos.y=clamp(pos.y,FLY_MIN_Y,FLY_MAX_Y);
    if(!moved.grounded)flightAirborne=true;
    // 飞行中（离地过）落回地面/方块上时自动切回步行模式；刚在地面按 F 起飞的瞬间不会误触发。
    if(flightAirborne&&moved.grounded&&lift<=0){setFlying(false);return}
   }
   else{pos.y=clamp(pos.y+delta.y,FLY_MIN_Y,FLY_MAX_Y)}
   vy=0;grounded=false;
  }
  const wall=world.boundaryDistance(pos.x,pos.z);if(wall<3){pos.x=prev.x;pos.z=prev.z;vx=0;vz=0}
  const near=wall<30;$('danger').style.opacity=near?String(clamp(1-wall/40,.3,1)):'0';$('boundary').style.display=near?'block':'none';if(near&&!danger&&elapsed-lastBoundarySound>7){sound('boundary');lastBoundarySound=elapsed}danger=near
 }
 function stamp(){return (renderer.info.render.triangles/10000).toFixed(1)+' 万三角形　'+renderer.info.render.calls+' 次绘制'}
 function renderSettings(){
  const changed=daylight?.set(settings.time,elapsed,false);
  if(submerged){scene.fog.color.setHex(0x1f4f7c);scene.fog.near=3;scene.fog.far=44}
  if(running){setCamera();config();renderer.render(scene,cam);lastRevision=world.revision;drawUI()}
  return changed
 }
 function updateMinecraftDetails(raw){
  // Smooth dynamic FOV when sprinting or flight-boosting with R / double-tap W, matching real Minecraft.
  const moving=keys.has('KeyW')||keys.has('KeyS')||keys.has('KeyA')||keys.has('KeyD');
  const sprinting=mode==='tour'&&moving&&((walking&&!crouching&&(keys.has('KeyR')||autoSprint))||(!walking&&keys.has('KeyR')));
  const targetFov=sprinting?73:66;
  let detailChanged=false;
  if(Math.abs(currentFov-targetFov)>.05){
   currentFov+=(targetFov-currentFov)*(1-Math.exp(-10*Math.min(raw,.1)));
   cam.fov=currentFov;cam.updateProjectionMatrix();detailChanged=true;
  }else if(currentFov!==targetFov){
   currentFov=targetFov;cam.fov=currentFov;cam.updateProjectionMatrix();detailChanged=true;
  }
  // Underwater blue overlay & close fog when camera eye dips into water.
  const eyeInWater=mode==='tour'&&world.isFluid(cam.position.x,cam.position.y,cam.position.z);
  if(eyeInWater!==submerged){
   submerged=eyeInWater;
   if($('underwater'))$('underwater').style.opacity=eyeInWater?'1':'0';
   if(eyeInWater){scene.fog.color.setHex(0x1f4f7c);scene.fog.near=3;scene.fog.far=44}
   else{scene.fog.color.copy(scene.background);lastRange=0}
   detailChanged=true;
  }
  // Classic Minecraft black selection outline when aiming crosshair at an interactive door while walking.
  const now=performance.now();
  if(mode==='tour'&&walking&&now-lastDoorCheck>85){
   lastDoorCheck=now;
   const target=world.aimDoor(cam.position,dir,5);
   if(target){
    const b=target.box;
    doorOutline.position.set((b[0]+b[3])/2,(b[1]+b[4])/2,(b[2]+b[5])/2);
    doorOutline.scale.set(b[3]-b[0]+.012,b[4]-b[1]+.012,b[5]-b[2]+.012);
    doorOutline.visible=true;
    if($('doorHint')){$('doorHint').hidden=false;$('doorHint').textContent=target.open?'按 E / 右键 关门':'按 E / 右键 开门'}
   }else{
    doorOutline.visible=false;
    if($('doorHint'))$('doorHint').hidden=true;
   }
  }else if((mode!=='tour'||!walking)&&doorOutline.visible){
   doorOutline.visible=false;if($('doorHint'))$('doorHint').hidden=true;
  }
  return detailChanged;
 }
 function tick(now){
  if(!running||paused||document.hidden)return;
  const period=settings.fpsLimit?1000/settings.fpsLimit:0;
  if(period && now+.6<nextFrame){frame=requestAnimationFrame(tick);return}
  nextFrame=period?(nextFrame>0&&now-nextFrame<period?nextFrame+period:now+period):0;
  const cpuStart=performance.now();
  const raw=Math.max(0,(now-last)/1000);last=now;elapsed+=raw;
  const physActive=mode==='tour'&&(keys.size>0||(walking&&(!grounded||crouchCheck))||Math.hypot(vx,vz)>.015||(!walking&&Math.abs(flyVy)>.015));
  const changedView=previousYaw!==yaw||previousPitch!==pitch||previousTime!==settings.time;
  if(physActive){const activeDt=Math.min(raw,.25),steps=Math.max(1,Math.ceil(activeDt/.035));for(let i=0;i<steps&&!paused;i++)move(activeDt/steps)}
  const camSmooth=updateCameraSmoothing(Math.min(raw,.1));
  const idle=!physActive&&!camSmooth;
  if(!idle&&raw<.45){monitorTime+=raw;monitorFrames++;if(monitorTime>1.5){
   const fps=monitorFrames/monitorTime;$('perfHud').textContent=Math.round(fps)+' FPS　平均帧间隔 '+(1000/fps).toFixed(1)+' ms　'+stamp();
   const target=settings.fpsLimit||60;
   spareMs=fps>=target*.92?clamp(1000/target-frameCPU-3,0,8):0;
   if(fps<target*.68)adaptive=Math.max(.5,adaptive-.08);else if(fps>target*.90)adaptive=Math.min(1,adaptive+.03);monitorFrames=monitorTime=0}}
  const changedDay=daylight?.set(settings.time,elapsed,idle);
  if(submerged){scene.fog.color.setHex(0x1f4f7c);scene.fog.near=3;scene.fog.far=44}
  if(!idle||changedView)setCamera();
  const detailChanged=updateMinecraftDetails(raw);
  const resized=config();
  if(!idle||changedView||changedDay||detailChanged||resized||lastRevision!==world.revision){renderer.render(scene,cam);lastRevision=world.revision}
  previousYaw=yaw;previousPitch=pitch;previousTime=settings.time;
  if(elapsed>uiTime){checkRegion();reportPosition();drawUI();uiTime=elapsed+(idle?.5:.12)}
  if(idle)$('perfHud').textContent='静止 · 按需绘制　'+stamp();
  frameCPU=.92*frameCPU+.08*(performance.now()-cpuStart);
  if(paused)return;
  if(idle&&!detailChanged&&!world.transitioning&&!world.streaming)idleTimer=setTimeout(()=>{idleTimer=0;frame=requestAnimationFrame(tick)},155);
  else frame=requestAnimationFrame(tick)
 }
 function wake(){
  if(!running||paused||document.hidden)return;
  if(idleTimer){clearTimeout(idleTimer);idleTimer=0;last=performance.now();frame=requestAnimationFrame(tick)}
 }
 function resumeLoop(){
  if(!running||paused||document.hidden)return;
  clearTimeout(idleTimer);idleTimer=0;cancelAnimationFrame(frame);
  nextFrame=0;last=performance.now();previousYaw=NaN;
  frame=requestAnimationFrame(tick);
 }
 function clearKeys(){if(crouching)crouchCheck=true;keys.clear();lookTouch=null;lastLook=null;dragStart=null;autoSprint=false;jumpBlock=false}
 function startLoop(){nextFrame=0;spareMs=0;monitorFrames=monitorTime=0;previousYaw=NaN;lastRevision=-1;last=performance.now();setCamera();config();drawUI();renderer.render(scene,cam);if(!readyNotified){readyNotified=true;onReady?.()}requestAnimationFrame(()=>{if(running)streamEnvironment()});frame=requestAnimationFrame(tick);canvas.focus({preventScroll:true})}
 function pause(value){if(paused===value)return;nextFrame=0;paused=value;if(value&&document.pointerLockElement===canvas)document.exitPointerLock();clearKeys();if(value){vx=0;vz=0;flyVy=0}last=performance.now();clearTimeout(idleTimer);idleTimer=0;cancelAnimationFrame(frame);if(!value&&running){previousYaw=NaN;canvas.focus({preventScroll:true});frame=requestAnimationFrame(tick)}}
 function stop(){arrival++;running=false;doorOutline.visible=false;if($('doorHint'))$('doorHint').hidden=true;submerged=false;if($('underwater'))$('underwater').style.opacity='0';clearTimeout(idleTimer);idleTimer=0;cancelAnimationFrame(frame);mode='';clearKeys();resetCameraMotion();$('game').hidden=true;$('danger').style.opacity='0';$('boundary').style.display='none'}
 function interact(){if(mode!=='tour')return;
  if(!walking){notify('自由飞行时无法开关门，落地后按 F 切回步行');return}
  feet.copy(pos);feet.y-=eyeHeight;
  const changed=world.toggleDoor(cam.position,vector(),5,feet);
  if(changed){sound(changed==='closed'?'close1':'open1');previousYaw=NaN;wake()}
  else notify('靠近门，将准星对准门扇后使用')
 }
 function look(dx,dy){if(paused)return;const k=.0024*settings.sensitivity;wake();yaw-=dx*k;pitch=clamp(pitch-dy*k,-1.32,1.32)}
 async function lockPointer(){
  if(!canvas.requestPointerLock)return;
  try{await canvas.requestPointerLock({unadjustedMovement:true})}
  catch{try{await canvas.requestPointerLock()}catch{}}
 }
 let lockWarmup=0,recentMove=0,lastMoveTime=0;
 document.addEventListener('pointerlockchange',()=>{
  if(document.pointerLockElement===canvas){
   lockWarmup=performance.now()+80;recentMove=0;lastMoveTime=0;
   lookTouch=null;lastLook=null;dragStart=null;
  }
 });
 canvas.addEventListener('contextmenu',e=>{e.preventDefault();if(!paused)interact()});
 canvas.addEventListener('pointerdown',e=>{if(!running||paused||e.button!==0)return;canvas.focus();wake();
  if(document.pointerLockElement===canvas||lookTouch!==null)return;
  dragStart={x:e.clientX,y:e.clientY};lastLook={x:e.clientX,y:e.clientY};lookTouch=e.pointerId;try{canvas.setPointerCapture(e.pointerId)}catch{}});
 canvas.addEventListener('pointermove',e=>{if(e.pointerId===lookTouch&&document.pointerLockElement!==canvas){
  const dx=lastLook?e.clientX-lastLook.x:e.movementX,dy=lastLook?e.clientY-lastLook.y:e.movementY;
  lastLook={x:e.clientX,y:e.clientY};
  if(Math.hypot(dx,dy)>350)return;
  look(dx,dy)}});
 const endLook=e=>{if(e.pointerId===lookTouch){lookTouch=null;lastLook=null}};
 canvas.addEventListener('pointerup',e=>{if(e.pointerType==='mouse'&&dragStart&&Math.hypot(e.clientX-dragStart.x,e.clientY-dragStart.y)<4){lockPointer()}dragStart=null;endLook(e)});
 canvas.addEventListener('pointercancel',endLook);
 document.addEventListener('mousemove',e=>{
  if(document.pointerLockElement!==canvas)return;
  const dx=e.movementX||0,dy=e.movementY||0,mag=Math.hypot(dx,dy);
  if(!mag)return;
  const now=performance.now(),dt=lastMoveTime?now-lastMoveTime:16;
  // Filter Windows/Chromium Pointer Lock cursor-recentering warp spikes without capping real flicks.
  if(now<lockWarmup&&mag>60)return;
  const hardCap=Math.min(480,Math.max(240,dt*18));
  if(Math.abs(dx)>hardCap||Math.abs(dy)>hardCap)return;
  if(lastMoveTime&&dt>0&&dt<50&&mag>95&&mag>Math.max(65,recentMove*4.5)*Math.max(1,dt/14))return;
  recentMove=dt>60?Math.min(mag,65):recentMove*.68+Math.min(mag,110)*.32;
  lastMoveTime=now;
  look(dx,dy);
 });
 canvas.addEventListener('lostpointercapture',()=>{lookTouch=null;lastLook=null});
 // 切走标签页不会触发暂停，切回标签页时自动恢复渲染循环并清理残留按键。
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){clearKeys()}
  else if(running&&!paused){resumeLoop()}
 });
 // 移动端基岩版十字键与右侧动作按钮。
 document.querySelectorAll('[data-key]').forEach(b=>{
  let heldPointer=null;
  const release=e=>{if(e&&heldPointer!==null&&e.pointerId!==undefined&&e.pointerId!==heldPointer)return;heldPointer=null;pressKey(b.dataset.key,false)};
  b.onpointerdown=e=>{e.preventDefault();heldPointer=e.pointerId;try{b.setPointerCapture(e.pointerId)}catch{};
   if(b.dataset.key==='Space')tapSpace(520);
   pressKey(b.dataset.key,true,false);wake()};
  b.onpointerup=release;b.onpointercancel=release;b.onlostpointercapture=()=>release();
 });
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();stop();onError('图形设备暂时不可用，请刷新后重新进入。')});
 function pressKey(code,down,allowDoubleTap=true){
  if(paused)return;
  if(down&&allowDoubleTap&&code==='Space'&&!keys.has(code))tapSpace(340);
  if(down&&allowDoubleTap&&code==='KeyW'&&!keys.has(code)&&walking){
   const now=performance.now();
   if(now-lastWTap<280){autoSprint=true;lastWTap=-1000}
   else lastWTap=now;
  }
  if(!down&&code==='KeyW')autoSprint=false;
  if(!down&&(code==='ShiftLeft'||code==='ShiftRight'||code==='KeyC')&&crouching)crouchCheck=true;
  if(!down&&code==='Space')jumpBlock=false;
  if(down)keys.add(code);else keys.delete(code);
  wake()
 }
 return {world,renderSettings,startTour,teleport,teleportExact,interact,pause,stop,clearKeys,changeLocomotion,setFlying,get mode(){return mode},get flying(){return !walking},get positioned(){return positioned},get position(){return pos},get cameraPosition(){return cam.position},get pressed(){return keys.size},key:pressKey}
}
