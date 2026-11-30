import * as T from './vendor/three.module.js';
import {createDaylight,timeText} from './daylight.js';
import {loadWorld} from './world-render.js';
import {createWalker} from './walking-avatar.js';
import {asset} from './assets.js';

const $=id=>document.getElementById(id);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
// 默认出生点：南门旁的步行落脚点（assets/visit-points.json 中的 walk 点）。
const SPAWN='south-gate';
const FALLBACK_WALK=[152.5,-11,287.5,0,-1];
const BODY={radius:.30,height:1.8,stepHeight:.60};

export async function buildTour({data,settings,progress,notify,sound,onArea,onError}){
 const canvas=$('view'),renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
 renderer.outputColorSpace=T.SRGBColorSpace;
 const scene=new T.Scene(),skyColor=new T.Color(0xc6dee2);scene.background=skyColor;scene.fog=new T.Fog(skyColor,550,1800);
 const cam=new T.PerspectiveCamera(66,1,.12,7000);cam.rotation.order='YXZ';
 const hemi=new T.HemisphereLight(0xfff6e5,0x969b8d,2.25),sun=new T.DirectionalLight(0xffecc4,2.25);sun.position.set(-430,790,-360);scene.add(hemi,sun);
 const ground=new T.Mesh(new T.PlaneGeometry(9800,9800),new T.MeshBasicMaterial({color:0xbbc9b1}));ground.rotation.x=-Math.PI/2;ground.position.y=-66;scene.add(ground);
 const world=await loadWorld(T,scene,progress);
 let daylight=null,environmentStarted=false,environmentReady=false,environmentError=false;
 function streamEnvironment(){
  if(!environmentStarted){
   environmentStarted=true;
   createDaylight(scene,hemi,sun,ground,world).then(env=>{
    daylight=env;daylight.set(settings.time);previousYaw=NaN;daylight.sky.position.copy(cam.position);wake()
   }).catch(()=>{world.setLight(new T.Vector3(-.5,.8,.2),new T.Vector3(.75,.78,.82),new T.Vector3(.52,.46,.35),new T.Vector4(0,0,1,0),0)})
  }
  if(!environmentReady&&!environmentError){
   environmentReady=true;Promise.resolve(world.startStreaming()).catch(()=>{environmentReady=false;environmentError=true;notify('校园建筑载入失败，返回大厅后可重试')})
  }
 }
 const pos=new T.Vector3(),prev=new T.Vector3(),dir=new T.Vector3(),focus=new T.Vector3(),probe=new T.Vector3(),desiredCamera=new T.Vector3();
 const walker=createWalker(T);scene.add(walker.group);
 function walkFor(point){const walk=data.visits?.[point.id]?.walk;return Array.isArray(walk)&&walk.length>=5?walk:FALLBACK_WALK}
 const spawnWalk=walkFor({id:SPAWN});
 const img=new Image();img.src=asset('assets/world/overhead.webp');const mini=$('minimap'),ctx=mini.getContext('2d');
 let mode='',cameraMode=0,yaw=0,pitch=0,running=false,paused=false,intro=-1,last=0,elapsed=0,uiTime=0,lastArea='',danger=false,lastBoundarySound=-100,stickX=0,stickY=0,frame=0,keys=new Set(),lookTouch=null;
 const feet=new T.Vector3(),delta=new T.Vector3();
 let walking=true,grounded=false,crouching=false,vy=0,eyeHeight=1.62,stepDistance=0,stride=0,footfall=0,jumpHeld=false,flightAirborne=false;
 let arrival=0,dragStart=null,lastSpace=-1000;
 // 跳跃/上升按钮：单击跳跃，600ms 内再次点击 = 起飞（切换自由飞行）。
 let jumpTaps=0,jumpTapTimer=0;
 function handleJumpTap(){
  jumpTaps++;
  clearTimeout(jumpTapTimer);
  jumpTapTimer=setTimeout(()=>{jumpTaps=0},600);
  if(jumpTaps>=2){jumpTaps=0;clearTimeout(jumpTapTimer);if(mode==='tour'&&intro<0&&walking)changeLocomotion()}
 }
 const bodyOptions={...BODY};
 const FLY_BASE=18,FLY_SPRINT=45,FLY_LIFT=16,FLY_MIN_Y=-40,FLY_MAX_Y=320;
 function inputLabels(){
  $('modeLabel').textContent=(walking?'漫步校园 · 步行 · ':'自由飞行 · ')+(cameraMode?'第三人称':'第一人称');
  document.body.classList.toggle('is-flying',!walking);
  $('hintBar').textContent=walking?'WASD 行走　·　空格跳跃　·　R 疾跑　·　Shift 潜行　·　E 开门　·　V 视角　·　F 飞行':'WASD 平移　·　空格上升　·　Shift/C 下降　·　R 加速　·　V 视角　·　F 步行';
  const pad=$('touchkeys')?.querySelectorAll('button');
  if(pad&&pad.length===3){pad[0].textContent=walking?'跳':'升';pad[1].textContent=walking?'蹲':'降';pad[2].dataset.key=walking?'KeyR':'ShiftLeft';pad[2].textContent='速'}
  const toggle=document.querySelector('[data-action="locomotion"]');
  if(toggle){toggle.setAttribute('aria-pressed',String(!walking));toggle.title=walking?'切换自由飞行（F）':'切换步行（F）'}
 }
 let idleTimer=0,previousYaw=NaN,previousPitch=NaN,lastRevision=-1,lastCameraMode=-1,previousTime=-1;
 let currentRatio=1,lastW=0,lastH=0,lastRange=0,monitorTime=0,monitorFrames=0,adaptive=1;
 let nextFrame=0,spareMs=0,frameCPU=8;
 function config(){const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight;
  const ratio=Math.min(devicePixelRatio,settings.quality==='high'?1.65:1.15)*(settings.quality==='low'?.67:settings.quality==='high'?1:adaptive);
  const resized=w!==lastW||h!==lastH||ratio!==currentRatio;
  if(resized){renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();lastW=w;lastH=h;currentRatio=ratio}
  const range=intro>=0?Math.max(settings.distance,2200):settings.distance;
  if(lastRange!==range){scene.fog.near=range*.47;scene.fog.far=range*1.02;lastRange=range}
  world.update(pos.x,pos.z,range,pos.y,cam,mode,settings.quality==='high'?1.55:settings.quality==='low'?.52:adaptive*1.18,spareMs);
  return resized
 }
 function orient(v){yaw=Math.atan2(-v.x,-v.z);pitch=Math.asin(clamp(v.y,-1,1))}
 function vector(){return dir.set(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch))}
 function setCamera(){vector();
  walker.group.visible=mode==='tour'&&walking&&cameraMode===1&&intro<0;
  if(walker.group.visible){walker.group.position.copy(pos);walker.group.position.y-=eyeHeight;walker.group.rotation.y=yaw;walker.pose(stride,pitch,crouching)}
  if(cameraMode===0||intro>=0){cam.position.copy(pos);cam.rotation.set(pitch,yaw,0,'YXZ')}
  else{desiredCamera.copy(pos).addScaledVector(dir,-7);desiredCamera.y+=3;
   for(let n=1;n<=20;n++){probe.lerpVectors(pos,desiredCamera,n/20);probe.y-=.12;
    if(!world.bodyClear(probe,{radius:.11,height:.22})){desiredCamera.lerpVectors(pos,desiredCamera,(n-1)/20);break}}
   cam.position.copy(desiredCamera);cam.lookAt(focus.copy(pos).addScaledVector(dir,18))}
  if(daylight)daylight.sky.position.copy(cam.position);cam.updateMatrixWorld()
 }
 function begin(){
  stop();walking=true;crouching=false;grounded=false;vy=0;eyeHeight=1.62;jumpHeld=false;environmentError=false;
  mode='tour';running=true;paused=false;last=performance.now();lastArea='';uiTime=0;elapsed=0;danger=false;lastBoundarySound=-100;
  $('game').hidden=false;$('cross').hidden=false;inputLabels()
 }
 // 把脚放到 (x,z) 附近的地面高度上；refine 之后再用地形碰撞盒微调。
 function standAt(waypoint,token){
  const [x,y,z,dx,dz]=waypoint,ground=world.heightAt(x,z);
  feet.set(x,Number.isFinite(ground)?ground:y,z);
  pos.copy(feet);pos.y+=eyeHeight;
  orient(focus.set(dx||0,0,dz||-1).normalize());
  grounded=false;vy=0;crouching=false;stride=stepDistance=0;previousYaw=NaN;
  drawUI();setCamera();config();
  refineStand(x,y,z,token)
 }
 async function refineStand(x,y,z,token){
  try{await world.prepareBody(x,z)}catch{}
  if(token!==arrival||!running)return;
  if(Math.hypot(pos.x-x,pos.z-z)>4)return;
  let height=null;
  for(const offset of [0,.25,.5,1,-.25,-.5,1.5,-1]){probe.set(x,y+offset+.0001,z);if(world.bodyClear(probe)){height=probe.y;break}}
  if(height===null)height=Math.max(world.heightAt(x,z),y)+.05;
  if(Math.abs(feet.y-height)>.02){feet.set(x,height,z);pos.copy(feet);pos.y+=eyeHeight;grounded=false;vy=0;previousYaw=NaN;wake()}
 }
 function landSpawn(){const token=++arrival;lastArea='';standAt(spawnWalk,token)}
 function spawnEye(){const [x,y,z]=spawnWalk,ground=world.heightAt(x,z);return [x,Number.isFinite(ground)?ground:y,z]}
 async function startTour(point,options={}){
  const fly=Boolean(options.fly);
  begin();cameraMode=0;
  if(point){await teleport(point)}
  else if(settings.intro&&!fly&&!matchMedia('(prefers-reduced-motion: reduce)').matches){intro=0;animateIntro(0);$('skip').hidden=false}
  else landSpawn();
  if(fly){setFlying(true,{lift:point?24:18,silent:true})}
  startLoop()
 }
 function animateIntro(t){
  const k=1-Math.pow(1-clamp(t/4.2,0,1),2);
  const [sx,sy,sz]=spawnEye(),[dx,dz]=[spawnWalk[3]||0,spawnWalk[4]||-1];
  // 云层下降到南门上空，最后正好停在出生点的视高，避免从高空直接切到地面。
  pos.set(470-(470-sx)*k,600-(600-sy)*k,360-(360-sz)*k);
  focus.set(-200+(sx+dx*300+200)*k,23+(sy-23)*k,-245+(sz+dz*300+245)*k);
  orient(focus.sub(pos).normalize());
  $('mist').style.opacity=String(Math.pow(1-k,2))
 }
 function endIntro(){
  if(intro<0)return;
  intro=-1;$('skip').hidden=true;$('mist').style.opacity='0';
  landSpawn()
 }
 // 自由飞行：无重力，但保留实体碰撞体积（不能穿墙/穿地形）；仅受校园边界与高度范围约束。
 function setFlying(value,options={}){
  if(mode!=='tour'||intro>=0)return;
  value=Boolean(value);
  if(value!==walking)return;
  if(value){
   walking=false;crouching=false;vy=0;grounded=false;eyeHeight=1.62;jumpHeld=keys.has('Space');flightAirborne=false;
   if(options.lift)pos.y=Math.min(FLY_MAX_Y,pos.y+options.lift);
  }else{
   walking=true;vy=0;grounded=false;crouching=false;jumpHeld=keys.has('Space');flightAirborne=false;
   feet.copy(pos);feet.y-=eyeHeight;
   let clear=false;
   for(let i=0;i<=32;i++){probe.copy(feet);probe.y+=i;if(world.bodyClear(probe,{height:1.8,radius:.3})){feet.copy(probe);clear=true;break}}
   if(!clear)feet.y=Math.max(feet.y,world.heightAt(pos.x,pos.z));
   pos.copy(feet);pos.y+=1.62;
  }
  previousYaw=NaN;inputLabels();drawUI();setCamera();wake();
  
 }
 function changeLocomotion(){setFlying(walking)}
 async function teleport(p){
  const token=++arrival;
  intro=-1;$('skip').hidden=true;$('mist').style.opacity='0';
  const waypoint=walkFor(p);
  await world.prepareBody(waypoint[0],waypoint[2]);if(token!==arrival)return;
  let height=null;
  for(const offset of [0,.25,.5,1,-.25,-.5,1.5,-1]){probe.set(waypoint[0],waypoint[1]+offset+.0001,waypoint[2]);if(world.bodyClear(probe)){height=probe.y;break}}
  if(height===null)height=Math.max(world.heightAt(waypoint[0],waypoint[2]),waypoint[1])+.05;
  feet.set(waypoint[0],height,waypoint[2]);
  await world.prepareVisit(feet.x,feet.y+1.62,feet.z);if(token!==arrival)return;
  pos.copy(feet);pos.y+=1.62;orient(focus.set(waypoint[3],0,waypoint[4]).normalize());
  eyeHeight=1.62;crouching=false;vy=0;grounded=false;stride=stepDistance=0;
  inputLabels();previousYaw=NaN;lastArea=p.id;onArea(p);region(p.name);drawUI();setCamera();config()
 }
 function region(name){$('miniPlace').textContent=name;$('area').textContent=name;$('area').classList.remove('arrived');void $('area').offsetWidth;$('area').classList.add('arrived')}
 function checkRegion(){if(!data.landmarks.length)return;const near=data.landmarks.reduce((a,b)=>((b.x-pos.x)**2+(b.z-pos.z)**2<(a.x-pos.x)**2+(a.z-pos.z)**2?b:a));
  if(Math.hypot(near.x-pos.x,near.z-pos.z)<125&&near.id!==lastArea){lastArea=near.id;region(near.name);onArea(near)}}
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
  const f=clamp(axis('KeyW','KeyS')-stickY,-1,1),s=clamp(axis('KeyD','KeyA')+stickX,-1,1);
  const turn=axis('ArrowLeft','ArrowRight');yaw+=turn*dt*1.52;
  pitch=clamp(pitch+axis('ArrowUp','ArrowDown')*dt*1.14,-1.32,1.32);
  vector();prev.copy(pos);
  const sprint=keys.has('KeyR'),shift=keys.has('ShiftLeft')||keys.has('ShiftRight');
  if(walking){
   const wantCrouch=shift||keys.has('KeyC');
   feet.copy(pos);feet.y-=eyeHeight;
   if(wantCrouch)crouching=true;
   else if(!crouching||world.bodyClear(feet,{height:1.8,radius:.3}))crouching=false;
   bodyOptions.height=crouching?1.5:1.8;bodyOptions.stepHeight=BODY.stepHeight;
   eyeHeight=crouching?1.27:1.62;
   const norm=Math.max(1,Math.hypot(f,s)),speed=crouching?1.35:sprint?5.62:4.32;
   delta.set(-Math.sin(yaw)*f+Math.cos(yaw)*s,0,-Math.cos(yaw)*f-Math.sin(yaw)*s).multiplyScalar(speed*dt/norm);
   if(keys.has('Space')&&grounded&&!jumpHeld){vy=8.2;grounded=false}
   jumpHeld=keys.has('Space');vy=Math.max(-65,vy-29*dt);delta.y=vy*dt;
   const moved=world.moveBody(feet,delta,bodyOptions);
   if(moved.ready){grounded=moved.grounded;if(moved.hitY)vy=0;pos.copy(feet);pos.y+=eyeHeight}
   else{vy=0;grounded=false}
   if(grounded){const traveled=Math.hypot(pos.x-prev.x,pos.z-prev.z);stepDistance+=traveled;stride+=traveled*2.2;
    if(stepDistance>1.75){stepDistance%=1.75;sound('stone'+(1+(footfall++%3)))}}
   pos.y=Math.min(420,pos.y);
  }else{
   // 自由飞行：无重力，但保留实体碰撞体积（不能穿墙/穿地形）。
   const lift=Number(keys.has('Space'))-Number(shift||keys.has('KeyC'));
   const norm=Math.max(1,Math.hypot(f,s)),speed=sprint?FLY_SPRINT:FLY_BASE;
   delta.set(-Math.sin(yaw)*f+Math.cos(yaw)*s,0,-Math.cos(yaw)*f-Math.sin(yaw)*s).multiplyScalar(speed*dt/norm);
   delta.y=lift*FLY_LIFT*dt;
   feet.copy(pos);feet.y-=eyeHeight;
   bodyOptions.height=BODY.height;bodyOptions.stepHeight=0;
   const moved=world.moveBody(feet,delta,bodyOptions);
   if(moved.ready){
    pos.copy(feet);pos.y+=eyeHeight;pos.y=clamp(pos.y,FLY_MIN_Y,FLY_MAX_Y);
    if(!moved.grounded)flightAirborne=true;
    // 飞行中（离地过）落回地面/方块上时自动切回步行模式；刚在地面按 F 起飞的瞬间不会误触发。
    if(flightAirborne&&moved.grounded&&lift<=0){setFlying(false,{silent:true});return}
   }
   else{pos.y=clamp(pos.y+delta.y,FLY_MIN_Y,FLY_MAX_Y)}
   vy=0;grounded=false;
  }
  const wall=world.boundaryDistance(pos.x,pos.z);if(wall<3){pos.x=prev.x;pos.z=prev.z}
  const near=wall<30;$('danger').style.opacity=near?String(clamp(1-wall/40,.3,1)):'0';$('boundary').style.display=near?'block':'none';if(near&&!danger&&elapsed-lastBoundarySound>7){sound('boundary');lastBoundarySound=elapsed}danger=near
 }
 function stamp(){return (renderer.info.render.triangles/10000).toFixed(1)+' 万三角形　'+renderer.info.render.calls+' 次绘制'}
 function renderSettings(){
  const changed=daylight?.set(settings.time);document.getElementById('timeValue').textContent=timeText(settings.time);
  if(running){setCamera();config();renderer.render(scene,cam);lastRevision=world.revision;drawUI()}
  return changed
 }
 function tick(now){
  if(!running||paused||document.hidden)return;
  const period=settings.fpsLimit?1000/settings.fpsLimit:0;
  if(period && now+.6<nextFrame){frame=requestAnimationFrame(tick);return}
  nextFrame=period?(nextFrame>0&&now-nextFrame<period?nextFrame+period:now+period):0;
  const cpuStart=performance.now();
  const raw=Math.max(0,(now-last)/1000);last=now;elapsed+=raw;
  const idle=mode==='tour'&&intro<0&&grounded&&!keys.size&&!stickX&&!stickY;
  const changedView=previousYaw!==yaw||previousPitch!==pitch||lastCameraMode!==cameraMode||previousTime!==settings.time;
  if(!idle){monitorTime+=raw;monitorFrames++;if(monitorTime>1.5){
   const fps=monitorFrames/monitorTime;$('perfHud').textContent=Math.round(fps)+' FPS　平均帧间隔 '+(1000/fps).toFixed(1)+' ms　'+stamp();
   const target=settings.fpsLimit||60;
   spareMs=fps>=target*.92?clamp(1000/target-frameCPU-3,0,8):0;
   if(fps<target*.72)adaptive=Math.max(.5,adaptive-.10);else if(fps>target*.92)adaptive=Math.min(1,adaptive+.025);monitorFrames=monitorTime=0}}
  if(intro>=0){intro+=raw;animateIntro(intro);if(intro>=4.2)endIntro()}
  else if(!idle){const activeDt=Math.min(raw,.25),steps=Math.max(1,Math.ceil(activeDt/.035));for(let i=0;i<steps&&!paused;i++)move(activeDt/steps)}
  const changedDay=daylight?.set(settings.time);$('timeValue').textContent=timeText(settings.time);
  if(!idle||changedView)setCamera();
  const resized=config();
  if(!idle||changedView||changedDay||resized||lastRevision!==world.revision){renderer.render(scene,cam);lastRevision=world.revision}
  previousYaw=yaw;previousPitch=pitch;lastCameraMode=cameraMode;previousTime=settings.time;
  if(elapsed>uiTime){if(intro<0)checkRegion();drawUI();uiTime=elapsed+(idle?.5:.12)}
  if(idle)$('perfHud').textContent='静止 · 按需绘制　'+stamp();
  frameCPU=.92*frameCPU+.08*(performance.now()-cpuStart);
  if(paused)return;
  if(idle&&!world.transitioning)idleTimer=setTimeout(()=>{idleTimer=0;frame=requestAnimationFrame(tick)},155);
  else frame=requestAnimationFrame(tick)
 }
 function wake(){if(!running||paused)return;if(idleTimer){clearTimeout(idleTimer);idleTimer=0;last=performance.now();frame=requestAnimationFrame(tick)}}
 function startLoop(){nextFrame=0;spareMs=0;monitorFrames=monitorTime=0;previousYaw=NaN;lastRevision=-1;last=performance.now();setCamera();config();drawUI();renderer.render(scene,cam);requestAnimationFrame(()=>{if(running)streamEnvironment()});frame=requestAnimationFrame(tick);canvas.focus({preventScroll:true})}
 function pause(value){if(paused===value)return;nextFrame=0;paused=value;if(value&&document.pointerLockElement===canvas)document.exitPointerLock();keys.clear();stickX=stickY=0;lookTouch=null;last=performance.now();clearTimeout(idleTimer);idleTimer=0;cancelAnimationFrame(frame);if(!value&&running){previousYaw=NaN;canvas.focus({preventScroll:true});frame=requestAnimationFrame(tick)}}
 function stop(){arrival++;running=false;clearTimeout(idleTimer);idleTimer=0;cancelAnimationFrame(frame);mode='';intro=-1;keys.clear();$('game').hidden=true;$('skip').hidden=true;$('mist').style.opacity='0';$('danger').style.opacity='0';$('boundary').style.display='none'}
 function changeCamera(){if(mode!=='tour')return;cameraMode=1-cameraMode;wake();inputLabels();notify($('modeLabel').textContent)}
 function interact(){if(mode!=='tour'||intro>=0)return;
  if(!walking){notify('自由飞行时无法开关门，落地后按 F 切回步行');return}
  feet.copy(pos);feet.y-=eyeHeight;
  const changed=world.toggleDoor(pos,vector(),5,feet);
  if(changed){sound(changed==='closed'?'close1':'open1');previousYaw=NaN;wake()}
  else notify('靠近门，将准星对准门扇后使用')
 }
 function look(dx,dy){if(paused||intro>=0)return;const k=.0024*settings.sensitivity;wake();yaw-=dx*k;pitch=clamp(pitch-dy*k,-1.32,1.32)}
 canvas.addEventListener('contextmenu',e=>{e.preventDefault();if(!paused)interact()});
 canvas.addEventListener('pointerdown',e=>{if(!running||paused||e.button!==0)return;canvas.focus();wake();
  if(document.pointerLockElement===canvas)return;
  dragStart={x:e.clientX,y:e.clientY};lookTouch=e.pointerId;canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{if(e.pointerId===lookTouch&&document.pointerLockElement!==canvas)look(e.movementX,e.movementY)});
 canvas.addEventListener('pointerup',e=>{if(e.pointerType==='mouse'&&dragStart&&Math.hypot(e.clientX-dragStart.x,e.clientY-dragStart.y)<4){try{canvas.requestPointerLock?.()?.catch(()=>{})}catch{}}dragStart=null});
 document.addEventListener('mousemove',e=>{if(document.pointerLockElement===canvas)look(e.movementX,e.movementY)});
 canvas.addEventListener('lostpointercapture',()=>lookTouch=null);
 const joy=$('stick'),nub=joy.firstElementChild;
 function touchMove(e){wake();const b=joy.getBoundingClientRect();stickX=clamp((e.clientX-b.left-b.width/2)/(b.width*.26),-1,1);stickY=clamp((e.clientY-b.top-b.height/2)/(b.height*.26),-1,1);nub.style.transform='translate('+stickX*(b.width*.235)+'px,'+stickY*(b.height*.235)+'px)'}
 joy.addEventListener('pointerdown',e=>{stickTouch=e.pointerId;joy.setPointerCapture(e.pointerId);touchMove(e)});
 joy.addEventListener('pointermove',e=>{if(e.pointerId===stickTouch)touchMove(e)});joy.addEventListener('lostpointercapture',()=>{stickTouch=null;stickX=stickY=0;nub.style.transform=''});
 document.querySelectorAll('[data-key]').forEach(b=>{b.onpointerdown=e=>{try{b.setPointerCapture(e.pointerId)}catch{};
  if(b.dataset.key==='Space')handleJumpTap();
  pressKey(b.dataset.key,true);wake()};b.onlostpointercapture=()=>pressKey(b.dataset.key,false)});
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();stop();onError('图形设备暂时不可用，请刷新后重新进入。')});
  function pressKey(code,down){
  if(paused)return;
  if(down&&code==='Space'&&!keys.has(code)&&mode==='tour'&&intro<0){
   const now=performance.now();
   if(now-lastSpace<400){if(walking)changeLocomotion();lastSpace=-1000}else lastSpace=now
  }
  if(down)keys.add(code);else keys.delete(code);
  wake()
 }
 return {world,renderSettings,startTour,teleport,interact,pause,stop,changeCamera,changeLocomotion,setFlying,skip:()=>{if(intro>=0)endIntro()},get intro(){return intro>=0},get mode(){return mode},get flying(){return !walking},get position(){return pos},key:pressKey}
}
