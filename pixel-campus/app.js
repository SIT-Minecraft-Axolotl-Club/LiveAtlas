import {timeText} from './daylight.js';
import {icons} from './icons.js';
import {audio} from './sound.js';
import {buildTour} from './tour.js';
import {asset} from './assets.js';

const $=id=>document.getElementById(id);
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function save(key,val){try{localStorage.setItem(key,JSON.stringify(val))}catch{}}
const defaultDetail=matchMedia('(pointer:coarse)').matches?96:192;
const settings=Object.assign({music:.38,sfx:.72,muted:false,distance:1450,detailRadius:defaultDetail,quality:'auto',sensitivity:1,stats:false,time:15.5},read('sit.settings',{}));
settings.detailRadius=Math.min(512,Math.max(64,Math.round((Number(settings.detailRadius)||defaultDetail)/16)*16));
if(![0,30,60,120].includes(settings.fpsLimit))settings.fpsLimit=60;
const params=new URLSearchParams(location.search),hashParams=new URLSearchParams(location.hash.replace(/^#/,''));
function query(name){let value=params.get(name);if(value===null)value=hashParams.get(name);return value}
const embedded=params.get('embed')==='1'||window.parent!==window;
let game=null,building=null,data=null,dataLoading=null,panelID='',toastTimer=0,busy=false,lastFocus=null;
const content=$('panelContent'),deck=$('backdrop');
let syncLandscapeGate=()=>{};

function sync(){audio.setVolumes(settings.music,settings.sfx);audio.setMuted(settings.muted);save('sit.settings',settings)}
function notify(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').classList.add('on');toastTimer=setTimeout(()=>$('toast').classList.remove('on'),2450)}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function readAsset(name){
 const r=await fetch(asset('assets/'+name+'.json'));if(!r.ok)throw Error('未能读取校园资料');return r.json()
}
async function getData(){
 if(data)return data;
 if(!dataLoading)dataLoading=Promise.all([readAsset('landmarks'),readAsset('visit-points')]).then(([landmarks,visits])=>data={...landmarks,visits}).catch(e=>{dataLoading=null;throw e});
 return dataLoading;
}
function loading(txt,p){$('loader').hidden=false;$('loadingText').textContent=txt;document.querySelector('.load-track b').style.width=Math.round(p*100)+'%'}
function postToHost(payload){if(embedded&&window.parent!==window)window.parent.postMessage(payload,'*')}
function exitToMap(){
 const p=game?.positioned?game.position:null;
 const msg={type:'pixel-campus:close'};
 if(p&&Number.isFinite(p.x)&&Number.isFinite(p.z)){msg.x=Math.round(p.x);msg.z=Math.round(p.z)}
 postToHost(msg);
}

async function engine(){
 if(game)return game;
 if(!building)building=(async()=>{
  loading('正在载入奉贤校区',.05);
  try{
   game=await buildTour({
    data:await getData(),
    settings,
    progress:p=>loading('正在载入奉贤校区',p),
    notify,
    sound:t=>audio.play(t),
    onError:m=>{notify(m)},
    onReady:()=>postToHost({type:'pixel-campus:ready'}),
    onPosition:(x,z)=>postToHost({type:'pixel-campus:position',x,z}),
   });
   // 供宿主页面（LiveAtlas）或验收脚本查询实景状态
   window.pixelCampus={get state(){
    const p=game?.positioned?game.position:null,c=game?.positioned?game.cameraPosition:null;
    return {mode:game?.mode||'',flying:Boolean(game?.flying),embedded,pressed:Number(game?.pressed)||0,
     x:p?p.x:NaN,y:p?p.y:NaN,z:p?p.z:NaN,camY:c?c.y:NaN};
   }};
   return game;
  }finally{building=null;$('loader').hidden=true}
 })();
 return building;
}

function panel(id,title,html){
 if(deck.hidden)lastFocus=document.activeElement;
 panelID=id;deck.hidden=false;deck.classList.toggle('time-panel',id==='time');
 document.body.classList.add('panel-open');
 $('panelTitle').textContent=title;
 content.innerHTML=html;icons(content);
 // 校园时刻面板保持实景实时渲染，拖动时间滑块时可直接预览云层与昼夜变化。
 if(id!=='time')game?.pause(true);else game?.clearKeys();
 deck.querySelector('[data-action="close"]').focus({preventScroll:true});
}
function hide(resume=true){
 deck.hidden=true;deck.classList.remove('time-panel');panelID='';
 document.body.classList.remove('panel-open');
 if(resume&&game?.mode)game.pause(false);else if(resume)lastFocus?.focus?.({preventScroll:true});
}
function close(){hide()}

async function orientMobile(force=false){
 if(!force&&!matchMedia('(pointer:coarse)').matches)return;
 try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen({navigationUI:'hide'});await screen.orientation?.lock?.('landscape')}catch{}
}
async function startTour(point,options={}){
 const opts=typeof options==='boolean'?{fly:options}:options;
 const e=await engine();
 hide(false);$('game').hidden=false;audio.start();syncLandscapeGate();
 const label=opts.exact?'正在载入目标位置':point?'正在载入'+point.name:'正在载入附近方块';
 const timer=setTimeout(()=>loading(label,.7),220);
 try{await e.startTour(point,opts);syncLandscapeGate()}finally{clearTimeout(timer);$('loader').hidden=true}
}
async function goToPlace(point,fly=false){
 if(!point)return;
 if(game?.mode!=='tour')return startTour(point,{fly});
 game.pause(true);
 const timer=setTimeout(()=>loading('正在载入'+point.name,.7),220);
 try{await game.teleport(point);if(fly)game.setFlying(true,{lift:18});hide()}finally{clearTimeout(timer);$('loader').hidden=true}
}
async function goToExact(x,z,fallbackPoint,fly=true){
 if(game?.mode!=='tour')return startTour(fallbackPoint,{fly,exact:true,x,z});
 game.pause(true);
 const timer=setTimeout(()=>loading('正在载入目标位置',.7),220);
 try{
  const ok=await game.teleportExact(x,z,{fly});
  if(!ok){
   if(fallbackPoint){await game.teleport(fallbackPoint);if(fly)game.setFlying(true,{lift:18})}
   notify(fallbackPoint?'该位置超出校园实景范围，已传送至最近地标：'+fallbackPoint.name:'该位置超出校园实景范围');
  }
  hide();
 }finally{clearTimeout(timer);$('loader').hidden=true}
}

function timeControls(){
 return '<label class="setting-row"><span class="time-label">校园时间</span><input type="range" min="0" max="23.75" step=".25" data-setting="time" aria-label="校园时间" value="'+settings.time+'"><output>'+timeText(settings.time)+'</output></label><div class="time-presets">'+[[6,'清晨'],[12,'正午'],[15.5,'午后'],[17.75,'黄昏'],[0,'午夜']].map(([h,n])=>'<button data-hour="'+h+'">'+n+'</button>').join('')+'</div>';
}
function setHour(hour){
 settings.time=Number(hour);save('sit.settings',settings);game?.renderSettings();
 const t=content.querySelector('[data-setting="time"]');
 if(t){t.value=settings.time;t.nextElementSibling.value=timeText(settings.time)}
}
function settingsPanel(){
 const sliders=[['music','背景音乐',0,100,1,Math.round(settings.music*100),'%'],['sfx','音效音量',0,100,1,Math.round(settings.sfx*100),'%'],['distance','渲染视距',450,2400,50,settings.distance,' 格'],['detailRadius','高精模型距离',64,512,16,settings.detailRadius,' 格'],['sensitivity','转向灵敏度',50,170,5,Math.round(settings.sensitivity*100),'%']];
 const canFullscreen=Boolean(document.documentElement.requestFullscreen&&document.fullscreenEnabled!==false);
 panel('settings','设置',timeControls()+sliders.map(([id,n,min,max,step,v,s])=>'<label class="setting-row"><span>'+n+'</span><input type="range" aria-label="'+n+'" data-setting="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'"><output>'+v+s+'</output></label>').join('')+
 '<label class="setting-row"><span>静音</span><input type="checkbox" id="muteSetting" '+(settings.muted?'checked':'')+'></label>'+
 '<label class="setting-row"><span>帧率上限</span><select id="fpsLimit">'+[30,60,120,0].map(n=>'<option value="'+n+'" '+(settings.fpsLimit===n?'selected':'')+'>'+(n?n+' FPS':'无上限')+'</option>').join('')+'</select></label>'+
 '<label class="setting-row"><span>画面精度</span><select id="quality">'+[['auto','自适应'],['high','高清'],['low','省电']].map(([v,n])=>'<option value="'+v+'" '+(settings.quality===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+
 '<label class="setting-row"><span>显示性能数据</span><input type="checkbox" id="statsSetting" '+(settings.stats?'checked':'')+'></label>'+(canFullscreen?'<div class="row-buttons"><button class="secondary" data-action="full">切换全屏</button></div>':''));
}
function help(){
 const rows=[
  ['移动 / 疾跑','W A S D','R','双击 W'],
  ['转向','鼠标 / 拖动','方向键'],
  ['步行 / 自由飞行','F','双击空格'],
  ['跳跃 / 上升','空格'],
  ['潜行 / 下降','Shift','C'],
  ['自由飞行加速','R'],
  ['开关门','E','右键'],
  [embedded?'返回地图':'地标传送','M'],
 ];
 panel('help','操作指南',rows.map(([label,...keys])=>'<div class="help-row"><span>'+label+'</span><div>'+keys.map(k=>'<kbd>'+k+'</kbd>').join(' ')+'</div></div>').join(''));
}

// 独立打开 /campus/ 时，按 M 或点击左上小地图打开轻量化地标快捷传送列表。
async function placesPanel(){
 const d=await getData();
 panel('places','地标传送','<input class="place-search" id="placeSearch" type="search" placeholder="搜索建筑、学院或地标..." aria-label="搜索校园地标"><div class="place-list" id="placeList"></div>');
 drawPlaces('');
 const input=$('placeSearch');
 input?.focus({preventScroll:true});
}
function drawPlaces(queryText){
 const list=$('placeList');if(!list||!data)return;
 const q=queryText.trim().toLowerCase();
 const items=data.landmarks.map((p,i)=>({p,i})).filter(({p})=>!q||(p.name+p.category+(p.description||'')).toLowerCase().includes(q));
 list.innerHTML=items.length
  ? items.map(({p,i})=>'<button class="place-item" data-place="'+i+'"><strong>'+esc(p.name)+'</strong><small>'+esc(p.category)+' · X '+p.x+' Z '+p.z+'</small></button>').join('')
  : '<p class="fine">没有找到匹配的校园地标</p>';
}

async function action(a){
 switch(a){
 case 'map':
  if(embedded)exitToMap();
  else await placesPanel();
  break;
 case 'time':if(panelID==='time')close();else panel('time','校园时刻',timeControls());break;
 case 'settings':settingsPanel();break;
 case 'help':help();break;
 case 'close':close();break;
 case 'locomotion':game?.changeLocomotion();break;
 case 'interact':game?.interact();break;
 case 'full':if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();break;
 case 'orient':await orientMobile(true);break;
 }
}
async function handle(fn){if(busy)return;busy=true;try{await fn()}catch(e){console.error(e);notify('未能完成操作 · '+(e.message||'请重试'))}finally{busy=false;$('loader').hidden=true}}

document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(!b.disabled){audio.start();audio.play('click')}
 if(b.dataset.hour!==undefined){setHour(b.dataset.hour);return}
 if(b.dataset.place!==undefined){const target=data?.landmarks?.[+b.dataset.place];if(target)handle(()=>goToPlace(target));return}
 if(b.dataset.action)handle(()=>action(b.dataset.action));
});
content.addEventListener('input',e=>{
 const t=e.target;
 if(t.id==='placeSearch'){drawPlaces(t.value);return}
 const k=t.dataset.setting;
 if(k==='time'){setHour(t.value);return}
 if(k){const isBlocks=k==='distance'||k==='detailRadius';settings[k]=isBlocks?+t.value:+t.value/100;t.nextElementSibling.value=t.value+(isBlocks?' 格':'%');sync();if(isBlocks)game?.renderSettings()}
});
content.addEventListener('change',e=>{
 const t=e.target;
 if(t.id==='fpsLimit'){settings.fpsLimit=Number(t.value);sync()}
 if(t.id==='statsSetting'){settings.stats=t.checked;sync();game?.renderSettings()}
 if(t.id==='muteSetting'){settings.muted=t.checked;sync()}
 if(t.id==='quality'){settings.quality=t.value;sync()}
});
deck.addEventListener('click',e=>{if(e.target===deck)close()});

const controlKeys=new Set(['KeyW','KeyA','KeyS','KeyD','KeyC','ShiftLeft','ShiftRight','KeyR','Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);
document.addEventListener('keydown',e=>{
 if(busy)return;
 if(panelID){
  if(e.code==='KeyM'&&panelID==='places'&&e.target.tagName!=='INPUT'){e.preventDefault();close();return}
  if(e.code==='Escape'){e.preventDefault();close()}
  if(e.code==='Tab'){
   const tabs=[...deck.querySelectorAll('button:not(:disabled),input,select,[tabindex="0"]')].filter(b=>b.offsetParent);
   if(tabs.length&&((e.shiftKey&&document.activeElement===tabs[0])||(!e.shiftKey&&document.activeElement===tabs.at(-1)))){e.preventDefault();tabs[e.shiftKey?tabs.length-1:0].focus()}
  }
  return;
 }
 if(!game?.mode)return;
 if(controlKeys.has(e.code))e.preventDefault();
 if(!e.repeat&&e.code==='KeyM'&&!e.ctrlKey&&!e.altKey&&!e.metaKey){e.preventDefault();handle(()=>action('map'));return}
 if(!e.repeat&&e.code==='KeyF')game.changeLocomotion();
 if(!e.repeat&&e.code==='KeyE')game.interact();
 if(controlKeys.has(e.code))game.key(e.code,true);
});
document.addEventListener('keyup',e=>{if(controlKeys.has(e.code))game?.key(e.code,false)});
window.addEventListener('blur',()=>game?.clearKeys());
document.addEventListener('visibilitychange',()=>{if(document.hidden)game?.clearKeys()});

function linkTarget(d,place,x,z){
 if(place){const found=d.landmarks.find(p=>p.id===place);if(found)return found}
 if(Number.isFinite(x)&&Number.isFinite(z)){let best=null,dist=Infinity;for(const p of d.landmarks){const d2=(p.x-x)**2+(p.z-z)**2;if(d2<dist){dist=d2;best=p}}return best}
 return null;
}

async function boot(){
 if(embedded)document.body.classList.add('embed');
 const miniBtn=document.querySelector('.mini');
 if(miniBtn){
  const label=embedded?'返回地图（M）':'地标传送（M）';
  miniBtn.title=label;miniBtn.setAttribute('aria-label',label);
 }
 const place=(query('place')||'').trim();
 const exact=query('exact')==='1';
 const fly=query('fly')==='1'||query('mode')==='fly'||exact;
 const rawX=query('x'),rawZ=query('z');
 const x=rawX!==null&&rawX.trim()!==''?Number(rawX):NaN;
 const z=rawZ!==null&&rawZ.trim()!==''?Number(rawZ):NaN;
 let target=null,d=null;
 try{d=await getData();target=linkTarget(d,place,x,z)}catch(e){console.warn('地标资料读取失败',e)}
 if(!target&&d){
  target=d.landmarks.find(p=>p.id==='south-gate')||d.landmarks.find(p=>p.id==='library')||d.landmarks[0]||null;
 }
 try{
  if(exact&&Number.isFinite(x)&&Number.isFinite(z))await startTour(target,{fly,exact:true,x,z});
  else await startTour(target,{fly});
 }catch(e){console.error(e);notify('未能载入校园实景 · '+(e.message||'请刷新重试'))}
}

let entryRequest=null,entryTimer=0;
function scheduleEntry(){
 if(entryTimer)return;
 entryTimer=setTimeout(async()=>{
  entryTimer=0;
  if(!entryRequest)return;
  if(busy){scheduleEntry();return}
  const msg=entryRequest;entryRequest=null;
  await handle(async()=>{
   const d=await getData(),place=String(msg.place||msg.id||'');
   const x=Number(msg.x),z=Number(msg.z);
   const exact=msg.exact===true||msg.exact==='1';
   const fly=msg.fly===true||msg.fly==='1'||msg.mode==='fly'||exact;
   const target=linkTarget(d,place,Number.isFinite(x)?x:NaN,Number.isFinite(z)?z:NaN);
   if(exact&&Number.isFinite(x)&&Number.isFinite(z)){
    await goToExact(x,z,target,fly);
    return;
   }
   if(!target){notify('未找到对应的校园地标');return}
   await goToPlace(target,fly);
  });
  if(entryRequest)scheduleEntry();
 },120);
}
window.addEventListener('message',e=>{
 if(embedded&&e.source!==window.parent)return;
 const msg=e.data;if(!msg||typeof msg!=='object'||msg.type!=='pixel-campus:enter')return;
 entryRequest=msg;scheduleEntry();
});

// 移动端横屏强制入口：竖屏时全屏阻断，点「开启横屏」进入全屏并锁定横屏；横屏后隐藏并在支持全屏的浏览器提供全屏入口。
function setupLandscapeGate(){
 if(!matchMedia('(pointer:coarse)').matches)return;
 const gate=$('rotate');
 if(!gate)return;
 const canFullscreen=Boolean(document.documentElement.requestFullscreen&&document.fullscreenEnabled!==false);
 const fsHint=document.createElement('button');
 fsHint.id='fullscreenHint';fsHint.type='button';fsHint.textContent='全屏';fsHint.hidden=true;
 document.body.appendChild(fsHint);
 const portrait=()=>matchMedia('(orientation:portrait)').matches;
 let autoFullscreenTried=false;
 async function goFullscreen(){
  if(canFullscreen&&!document.fullscreenElement){
   try{await document.documentElement.requestFullscreen({navigationUI:'hide'})}catch{}
  }
  try{await screen.orientation?.lock?.('landscape')}catch{}
  update();
 }
 function update(){
  const active=Boolean(game?.mode||!$('game').hidden);
  const showGate=active&&portrait();
  gate.hidden=!showGate;
  gate.style.display=showGate?'flex':'none';
  fsHint.hidden=!(active&&!portrait()&&canFullscreen&&!document.fullscreenElement);
 }
 syncLandscapeGate=update;
 gate.addEventListener('click',()=>goFullscreen());
 fsHint.addEventListener('click',goFullscreen);
 const onOrientationChange=()=>{update();if(!portrait()&&game?.mode&&canFullscreen&&!document.fullscreenElement&&!autoFullscreenTried){autoFullscreenTried=true;goFullscreen()}};
 window.addEventListener('orientationchange',onOrientationChange);
 window.addEventListener('resize',update);
 matchMedia('(orientation:portrait)').addEventListener?.('change',onOrientationChange);
 document.addEventListener('fullscreenchange',()=>{
  update();
  if(document.fullscreenElement)screen.orientation?.lock?.('landscape')?.catch?.(()=>{});
 });
 document.addEventListener('pointerdown',()=>{
  if(!autoFullscreenTried&&game?.mode&&!portrait()&&canFullscreen&&!document.fullscreenElement){
   autoFullscreenTried=true;goFullscreen();
  }
 },{capture:true});
 update();
}

icons();sync();setupLandscapeGate();
boot();
