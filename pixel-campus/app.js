import {timeText} from './daylight.js';
import {icons} from './icons.js';
import {audio} from './sound.js';
import {buildTour} from './tour.js';
import {bindMap} from './map-controls.js';
import {asset} from './assets.js';

const $=id=>document.getElementById(id);
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function save(key,val){try{localStorage.setItem(key,JSON.stringify(val))}catch{}}
const settings=Object.assign({music:.38,sfx:.72,muted:false,distance:1450,quality:'auto',sensitivity:1,intro:true,stats:false,time:15.5},read('sit.settings',{}));
if(![0,30,60,120].includes(settings.fpsLimit))settings.fpsLimit=60;
const visited=new Set(read('sit.visited',[]));
const scenes=[['lakeside','亲水平台'],['knowledge','知识之门'],['teaching','教学区']];
const params=new URLSearchParams(location.search),hashParams=new URLSearchParams(location.hash.replace(/^#/,''));
function query(name){let value=params.get(name);if(value===null)value=hashParams.get(name);return value}
const embedded=params.get('embed')==='1'||window.parent!==window;
let sceneIndex=0,game=null,building=null,data=null,dataLoading=null,panelID='',toastTimer=0,busy=false,lastFocus=null,selected=null,fromPause=false;
const content=$('panelContent'),deck=$('backdrop');
let mapControls;
function sync(){audio.setVolumes(settings.music,settings.sfx);audio.setMuted(settings.muted);const btn=document.querySelector('[data-action="mute"]');btn.firstElementChild.dataset.i=settings.muted?'muted':'volume';btn.setAttribute('aria-pressed',String(settings.muted));icons(btn);save('sit.settings',settings)}
function notify(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').classList.add('on');toastTimer=setTimeout(()=>$('toast').classList.remove('on'),2450)}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function readAsset(name){
 const r=await fetch(asset('assets/'+name+'.json'));if(!r.ok)throw Error('未能读取校园资料');return r.json()
}
async function getData(){if(data)return data;if(!dataLoading)dataLoading=Promise.all([readAsset('landmarks'),readAsset('visit-points')]).then(([landmarks,visits])=>data={...landmarks,visits}).catch(e=>{dataLoading=null;throw e});return dataLoading}
function loading(txt,p){$('loader').hidden=false;$('loadingText').textContent=txt;document.querySelector('.load-track b').style.width=Math.round(p*100)+'%'}
async function engine(){if(game)return game;
 if(!building)building=(async()=>{loading('正在载入奉贤校区',.05);try{game=await buildTour({data:await getData(),settings,progress:p=>loading('正在载入奉贤校区',p),notify,sound:t=>audio.play(t),onArea:p=>{if(!visited.has(p.id)){visited.add(p.id);save('sit.visited',[...visited])}},onError:m=>{goHome();notify(m)}});
 // 供宿主页面（LiveAtlas）或调试脚本查询实景状态
 window.pixelCampus={get state(){return {mode:game?.mode||'',flying:Boolean(game?.flying),intro:Boolean(game?.intro),embedded,pressed:Number(game?.pressed)||0}}};
 return game}finally{building=null;$('loader').hidden=true}})();return building
}
function panel(id,title,code,html,wide=false){mapControls?.dispose();mapControls=null;if(deck.hidden)lastFocus=document.activeElement;panelID=id;deck.hidden=false;deck.classList.toggle('time-panel',id==='time');deck.firstElementChild.classList.toggle('wide',wide);$('panelTitle').textContent=title;$('panelCode').textContent=code;content.innerHTML=html;icons(content);game?.pause(true);
 document.querySelectorAll('.nav').forEach(b=>b.classList.toggle('active',b.dataset.action===id));deck.querySelector('[data-action="close"]').focus({preventScroll:true})}
function hide(resume=true){mapControls?.dispose();mapControls=null;deck.hidden=true;panelID='';document.querySelectorAll('.nav').forEach(b=>b.classList.toggle('active',b.dataset.action==='home'));if(resume&&game?.mode)game.pause(false);else if(resume)lastFocus?.focus?.({preventScroll:true})}
function close(){if(fromPause&&panelID!=='pause'){fromPause=false;pausePanel();return}hide();fromPause=false}
function goHome(){if(embedded)return;fromPause=false;game?.stop();hide(false);$('lobby').hidden=false;$('game').hidden=true;$('toast').classList.remove('on');document.querySelector('.brand').focus({preventScroll:true})}
async function orientMobile(force=false){
 if(!force&&!matchMedia('(pointer:coarse)').matches)return;
 try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen({navigationUI:'hide'});await screen.orientation?.lock?.('landscape')}catch{}
}
function enter(){fromPause=false;hide(false);$('lobby').hidden=true;$('game').hidden=false;audio.start()}
async function startTour(point,fly=false){
 // 旋转只作为可选提示（#rotate），不再自动请求全屏 / 锁定横屏，避免在 LiveAtlas iframe 内强制改变宿主方向。
 const e=await engine();enter();
 const timer=setTimeout(()=>loading(point?'正在载入'+point.name:'正在载入附近方块',.7),220);
 try{await e.startTour(point,{fly})}catch(error){goHome();throw error}finally{clearTimeout(timer);$('loader').hidden=true}
}
async function goToPlace(point=selected,fly=false){
 if(!point)return;
 if(game?.mode!=='tour')return startTour(point,fly);
 // 传送需要区块就绪，期间暂停渲染循环，避免相机位置与目标区块互相抢占流式加载。
 game.pause(true);
 const timer=setTimeout(()=>loading('正在载入'+point.name,.7),220);
 try{await game.teleport(point);if(fly)game.setFlying(true,{lift:18,silent:true});fromPause=false;hide()}finally{clearTimeout(timer);$('loader').hidden=true}
}
function pausePanel(){if(embedded||!game?.mode)return;fromPause=false;
 panel('pause','校园暂停','PAUSED','<button class="primary widebtn" data-action="close">继续游览</button><div class="row-buttons"><button class="secondary" data-action="settings">游戏设置</button><button class="secondary" data-action="help">操作指南</button><button class="secondary" data-action="home">返回大厅</button></div>')}
async function records(){
 const d=await getData().catch(()=>null);
 const lookup=new Map((d?.landmarks||[]).map(p=>[p.id,p]));
 const recent=[...visited].slice(-6).reverse();
 const rows=recent.map(id=>{const p=lookup.get(id);const tag=p&&p.category!==p.name?p.category:'已探访';return '<div class="statrow"><span>'+esc(p?.name||id)+'</span><b>'+esc(tag)+'</b></div>'}).join('');
 panel('records','探访记录','VISIT LOG','<p class="dialog-msg">已探访 '+visited.size+' / 42 处校园地标</p>'+(recent.length?'<p class="audio-source">最近到访</p>'+rows:'<p class="fine">在校园中走近任意地标，就会记录到探访簿。</p>'))
}
function timeControls(){return '<label class="setting-row"><span class="time-label">校园时间</span><input type="range" min="0" max="23.75" step=".25" data-setting="time" aria-label="校园时间" value="'+settings.time+'"><output>'+timeText(settings.time)+'</output></label><div class="time-presets">'+[[6,'清晨'],[12,'正午'],[17.75,'黄昏'],[22,'星夜']].map(([h,n])=>'<button data-hour="'+h+'">'+n+'</button>').join('')+'</div>'}
function setHour(hour){settings.time=Number(hour);save('sit.settings',settings);game?.renderSettings();const t=content.querySelector('[data-setting="time"]');if(t){t.value=settings.time;t.nextElementSibling.value=timeText(settings.time)}}
function settingsPanel(){
 const sliders=[['music','背景音乐',0,100,1,Math.round(settings.music*100),'%'],['sfx','音效音量',0,100,1,Math.round(settings.sfx*100),'%'],['distance','渲染视距',450,2400,50,settings.distance,' 格'],['sensitivity','转向灵敏度',50,170,5,Math.round(settings.sensitivity*100),'%']];
 panel('settings','游戏设置','SETTINGS',timeControls()+sliders.map(([id,n,min,max,step,v,s])=>'<label class="setting-row"><span>'+n+'</span><input type="range" aria-label="'+n+'" data-setting="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'"><output>'+v+s+'</output></label>').join('')+
 '<label class="setting-row"><span>帧率上限</span><select id="fpsLimit">'+[30,60,120,0].map(n=>'<option value="'+n+'" '+(settings.fpsLimit===n?'selected':'')+'>'+(n?n+' FPS':'无上限')+'</option>').join('')+'</select></label>'+
 '<label class="setting-row"><span>画面精度</span><select id="quality">'+[['auto','自适应'],['high','高清'],['low','省电']].map(([v,n])=>'<option value="'+v+'" '+(settings.quality===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+
 '<label class="setting-row"><span>显示性能数据</span><input type="checkbox" id="statsSetting" '+(settings.stats?'checked':'')+'></label><div class="row-buttons"><button class="secondary" data-action="full">切换全屏</button></div>')
}
function help(){const rows=[['移动 / 疾跑','W A S D','R'],['转向','鼠标 / 拖动','方向键'],['步行 / 自由飞行','F','双击空格'],['跳跃 / 上升','空格'],['潜行 / 下降','Shift','C'],['自由飞行加速','R'],['开关门','E','右键'],['校园地图 / 切换视角','M','V'],['暂停','Esc']];
 panel('help','操作指南','CAMPUS CONTROLS',rows.map(([label,...keys])=>'<div class="help-row"><span>'+label+'</span><div>'+keys.map(k=>'<kbd>'+k+'</kbd>').join(' ')+'</div></div>').join('')+'')}
function mapTargets(place,index){
 const [x,y,width,height]=place.labelRect;
 const name=esc(place.name);
 return '<button class="marker" data-place="'+index+'" aria-label="'+name+'" title="'+name+'" style="left:'+place.u*100+'%;top:'+place.v*100+'%"></button>'+
  '<button class="map-label-hit" data-place="'+index+'" tabindex="-1" aria-hidden="true" title="'+name+'" style="left:'+x*100+'%;top:'+y*100+'%;width:'+width*100+'%;height:'+height*100+'%"></button>'
}
async function mapPanel(){const d=await getData();if(!selected)selected=d.landmarks.find(p=>p.id==='library')||d.landmarks[0];
 panel('map','校园传送地图','CAMPUS ATLAS','<div class="map-layout"><div class="atlas-viewport"><div class="map-stage"><img draggable="false" src="'+asset(d.map.image)+'" alt="奉贤校区带标注的校园总平面图">'+d.landmarks.map(mapTargets).join('')+'</div></div><div class="atlas-side"><label class="map-zoom">缩放 <input id="mapZoom" type="range" min="100" max="500" step="5" value="100"><output>100%</output></label><input class="map-search" id="search" placeholder="搜索建筑或地点" aria-label="搜索地标"><div class="landmark-list"></div><div class="map-details"></div></div></div>',true);
 if(game?.mode){const p=game.position,el=document.createElement('span');el.className='playerdot';el.title='当前位置';el.style.left=(p.x-d.map.minX)/(d.map.maxX-d.map.minX)*100+'%';el.style.top=(p.z-d.map.minZ)/(d.map.maxZ-d.map.minZ)*100+'%';content.querySelector('.map-stage').append(el)}
 mapControls=bindMap(content,d.map);drawList();selectPlace(selected);
}
function drawList(){let q=$('search').value.trim();const list=content.querySelector('.landmark-list');list.innerHTML=data.landmarks.map((p,i)=>(p.name+p.category).includes(q)?'<button data-place="'+i+'" class="'+(p.id===selected.id?'selected':'')+'">'+esc(p.name)+'</button>':'').join('')||'<span class="fine">没有找到这个地点</span>'}
function selectPlace(p){selected=p;content.querySelectorAll('[data-place]').forEach(b=>b.classList.toggle('selected',data.landmarks[+b.dataset.place].id===p.id));
 content.querySelector('.map-details').innerHTML='<h3>'+esc(p.name)+'</h3><small>X '+p.x+'　Z '+p.z+'</small><p>'+esc(p.description)+'</p><button class="primary widebtn" data-action="teleport">传送到这里</button>'}
function slide(delta){sceneIndex=(sceneIndex+delta+3)%3;const [file,name]=scenes[sceneIndex];$('sceneImage').style.backgroundImage='url("'+asset('assets/'+file+'.webp')+'")';$('sceneIndex').textContent='0'+(sceneIndex+1);$('sceneName').textContent=name}
async function action(a){
 // 嵌入 LiveAtlas 实景视图：不提供大厅/暂停/地图面板（侧栏已有地标）/主动返回大厅入口，其余快捷功能保留。
 if(embedded&&['home','tour','pause','map'].includes(a))return;
 switch(a){
 case 'home':goHome();break;
 case 'tour':await startTour();break;
 case 'records':await records();break;
 case 'map':await mapPanel();break;
 case 'teleport':await goToPlace();break;
 case 'time':panel('time','校园时刻','TIME OF DAY',timeControls());break;
 case 'settings':case 'help':if(panelID==='pause')fromPause=true;a==='settings'?settingsPanel():help();break;
 case 'close':close();break;
 case 'pause':pausePanel();break;
 case 'camera':game?.changeCamera();break;
 case 'locomotion':game?.changeLocomotion();break;
 case 'interact':game?.interact();break;
 case 'skip':game?.skip();break;
 case 'next':case 'previous':slide(a==='next'?1:-1);break;
 case 'mute':settings.muted=!settings.muted;sync();notify(settings.muted?'声音已关闭':'声音已开启');break;
 case 'full':if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();break;
 case 'orient':await orientMobile(true);break
 }}
async function handle(fn){if(busy)return;busy=true;try{await fn()}catch(e){console.error(e);if(!embedded&&!game?.mode){$('lobby').hidden=false;$('game').hidden=true}notify('未能完成操作 · '+(e.message||'请重试'))}finally{busy=false;$('loader').hidden=true}}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(!b.disabled){audio.start();if(b.dataset.action!=='mute')audio.play('click')}if(b.dataset.hour!==undefined){setHour(b.dataset.hour);return}if(b.dataset.place!==undefined){selectPlace(data.landmarks[+b.dataset.place]);if(b.closest('.landmark-list'))mapControls.center(selected.u,selected.v);return}if(b.dataset.action==='exitEmbed'){if(window.parent!==window)window.parent.postMessage({type:'pixel-campus:close'},'*');return}if(b.dataset.action)handle(()=>action(b.dataset.action))});
content.addEventListener('input',e=>{const t=e.target;if(t.id==='search'){drawList();return}const k=t.dataset.setting;if(k==='time'){setHour(t.value);return}if(k){settings[k]=k==='distance'?+t.value:+t.value/100;t.nextElementSibling.value=t.value+(k==='distance'?' 格':'%');sync();if(k==='distance')game?.renderSettings()}});
content.addEventListener('change',e=>{const t=e.target;if(t.id==='fpsLimit'){settings.fpsLimit=Number(t.value);sync()}if(t.id==='statsSetting'){settings.stats=t.checked;sync()}if(t.id==='quality'){settings.quality=t.value;sync()}});
deck.addEventListener('click',e=>{if(e.target===deck)close()});
const controlKeys=new Set(['KeyW','KeyA','KeyS','KeyD','KeyC','ShiftLeft','ShiftRight','KeyR','Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);
document.addEventListener('keydown',e=>{if(busy)return;if(panelID){if(e.code==='KeyM'&&panelID==='map'&&e.target.tagName!=='INPUT'){e.preventDefault();close();return}if(e.code==='Escape'){e.preventDefault();close()}if(e.code==='Tab'){const tabs=[...deck.querySelectorAll('button:not(:disabled),input,select,[tabindex="0"]')].filter(b=>b.offsetParent);if(tabs.length&&((e.shiftKey&&document.activeElement===tabs[0])||(!e.shiftKey&&document.activeElement===tabs.at(-1)))){e.preventDefault();tabs[e.shiftKey?tabs.length-1:0].focus()}}return}
 if(!game?.mode)return;if(controlKeys.has(e.code))e.preventDefault();if(e.code==='Space'&&game.intro){game.skip();return}if(e.code==='Escape'){if(!embedded)pausePanel();return}if(!e.repeat&&e.code==='KeyM'){if(!embedded)handle(mapPanel);return}if(!e.repeat&&e.code==='KeyV')game.changeCamera();if(!e.repeat&&e.code==='KeyF')game.changeLocomotion();if(!e.repeat&&e.code==='KeyE')game.interact();if(controlKeys.has(e.code))game.key(e.code,true)});
document.addEventListener('keyup',e=>{if(controlKeys.has(e.code))game?.key(e.code,false)});
function pauseIfActive(){if(embedded)return;if(game?.mode&&!panelID&&!busy)pausePanel()}
let hadLock=false;
document.addEventListener('pointerlockchange',()=>{const locked=document.pointerLockElement===$('view');if(hadLock&&!locked)pauseIfActive();hadLock=locked});
window.addEventListener('blur',pauseIfActive);document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseIfActive()});
function linkTarget(d,place,x,z){
 if(place){const found=d.landmarks.find(p=>p.id===place);if(found)return found}
 if(Number.isFinite(x)&&Number.isFinite(z)){let best=null,dist=Infinity;for(const p of d.landmarks){const d2=(p.x-x)**2+(p.z-z)**2;if(d2<dist){dist=d2;best=p}}return best}
 return null
}
async function initDeepLink(){
 // 嵌入模式（LiveAtlas 实景视图 / 全屏 iframe）：永不显示大厅，直接进入 3D；
 // 页面内不再显示「返回地图」按钮，退出交互完全交给 LiveAtlas 左上角按钮。
 if(embedded){
  document.body.classList.add('embed','embedded','in-atlas');
  $('backToAtlas').hidden=true;
  $('lobby').hidden=true;$('game').hidden=true;
 }
 const place=(query('place')||'').trim();
 const fly=query('fly')==='1'||query('mode')==='fly';
 const rawX=query('x'),rawZ=query('z');
 const x=rawX!==null&&rawX.trim()!==''?Number(rawX):NaN;
 const z=rawZ!==null&&rawZ.trim()!==''?Number(rawZ):NaN;
 const linked=!!place||(Number.isFinite(x)&&Number.isFinite(z));
 if(!linked&&!fly&&!embedded)return;
 let target=null,d=null;
 try{d=await getData();target=linkTarget(d,place,x,z)}catch(e){console.warn('深链数据读取失败',e)}
 if(!target&&!fly){
  if(!embedded){notify('未找到对应的校园地标');return}
  // 嵌入视图未带深链参数时，从默认地标（南门 → 图书馆 → 首个地标）步行进入。
  target=d?(d.landmarks.find(p=>p.id==='south-gate')||d.landmarks.find(p=>p.id==='library')||d.landmarks[0]):null;
  if(!target){
   try{await startTour(null,false)}catch(e){console.error(e);notify('未能进入校园实景 · '+(e.message||'请重试'))}
   return
  }
 }
 try{await startTour(target,fly)}catch(e){console.error(e);goHome();notify('未能打开该地标 · '+(e.message||'请重试'))}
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
   const fly=msg.fly===true||msg.fly==='1'||msg.mode==='fly';
   const target=linkTarget(d,place,Number.isFinite(x)?x:NaN,Number.isFinite(z)?z:NaN);
   if(!target){notify('未找到对应的校园地标');return}
   selected=target;await goToPlace(target,fly);
  });
  if(entryRequest)scheduleEntry();
 },120)
}
window.addEventListener('message',e=>{
 const msg=e.data;if(!msg||typeof msg!=='object'||msg.type!=='pixel-campus:enter')return;
 entryRequest=msg;scheduleEntry()
});
icons();sync();getData().catch(()=>{});
// 触屏动作按钮只有「跳/蹲」两个（不提供疾跑按钮），随步行/自由飞行切换图标与 aria 文案。
setInterval(()=>{
 const pad=$('touchkeys')?.querySelectorAll('button');
 if(!pad||pad.length!==2||!game?.mode)return;
 const fly=game.flying;
 document.body.classList.toggle('is-flying',Boolean(fly));
 const labels=fly?['上升','下降']:['跳跃','潜行'];
 pad.forEach((button,index)=>{
  if(button.getAttribute('aria-label')!==labels[index]){
   button.setAttribute('aria-label',labels[index]);
   button.title=labels[index]
  }
 })
},350);
// 移动端横屏强制入口：竖屏时全屏阻断，点「开启横屏」进入全屏并锁定横屏；横屏后自动隐藏并尝试全屏。
function setupLandscapeGate(){
 if(!matchMedia('(pointer:coarse)').matches)return;
 const gate=$('rotate');
 if(!gate)return;
 // 横屏后若还没全屏：给一个可点的「全屏」按钮；任意触屏（用户手势）也会自动尝试全屏。
 const fsHint=document.createElement('button');
 fsHint.id='fullscreenHint';fsHint.type='button';fsHint.textContent='全屏';fsHint.hidden=true;
 document.body.appendChild(fsHint);
 const portrait=()=>matchMedia('(orientation:portrait)').matches;
 async function goFullscreen(){
  try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen({navigationUI:'hide'})}catch{}
  try{await screen.orientation?.lock?.('landscape')}catch{}
  update();
 }
 function update(){
  const active=!!game?.mode;
  const showGate=active&&portrait();
  gate.hidden=!showGate;
  gate.style.setProperty('display',showGate?'flex':'none','important');
  fsHint.hidden=!(active&&!portrait()&&!document.fullscreenElement);
 }
 gate.addEventListener('click',()=>goFullscreen());
 fsHint.addEventListener('click',goFullscreen);
 const onOrientationChange=()=>{update();if(!portrait()&&game?.mode&&!document.fullscreenElement)goFullscreen()};
 window.addEventListener('orientationchange',onOrientationChange);
 matchMedia('(orientation:portrait)').addEventListener?.('change',onOrientationChange);
 document.addEventListener('fullscreenchange',()=>{
  update();
  // 全屏后再次尝试锁定横屏（部分浏览器只允许在全屏下锁定方向）
  if(document.fullscreenElement)screen.orientation?.lock?.('landscape')?.catch?.(()=>{});
 });
 // 浏览器只允许在用户手势内进入全屏：横屏下第一次触摸屏幕时自动全屏
 document.addEventListener('pointerdown',()=>{if(game?.mode&&!portrait()&&!document.fullscreenElement)goFullscreen()},{capture:true});
 setInterval(update,600);
}
setupLandscapeGate();
initDeepLink().catch(e=>{console.warn('深链打开失败',e);goHome()});
