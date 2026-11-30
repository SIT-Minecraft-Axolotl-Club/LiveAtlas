import {asset} from './assets.js';

const playlist=['sweden','dry_hands','wet_hands','living_mice','haggstrom','subwoofer_lullaby'];
const music=new Audio(), boundary=new Audio();
music.preload='none';
boundary.preload='none';
boundary.src=asset('assets/audio/paimon-boundary.wav');

let queue=[],currentTrack='',started=false,muted=false,musicVolume=.38,effectVolume=.72;
const failedTracks=new Set();

function nextTrack(){
 if(!queue.length){
  queue=playlist.filter(track=>!failedTracks.has(track));
  for(let i=queue.length-1;i>0;i--){
   const j=Math.floor(Math.random()*(i+1));
   [queue[i],queue[j]]=[queue[j],queue[i]];
  }
  // Do not repeat the last song at the join between two shuffled rounds.
  if(queue.length>1&&queue[0]===currentTrack)[queue[0],queue[1]]=[queue[1],queue[0]];
 }
 currentTrack=queue.shift()||'';
 if(currentTrack)music.src=asset('assets/audio/'+currentTrack+'.mp3');
}
function sync(){
 music.volume=musicVolume;
 boundary.volume=effectVolume;
 if(muted||document.hidden){music.pause();boundary.pause();}
 else if(started&&musicVolume>0){
  if(!currentTrack)nextTrack();
  if(currentTrack&&music.paused)music.play().catch(()=>{});
 }else music.pause();
 if(master)master.gain.value=muted?0:1;
 if(fxBus)fxBus.gain.value=effectVolume*.4;
}
music.addEventListener('ended',()=>{nextTrack();sync()});
music.addEventListener('error',()=>{
 if(!currentTrack)return;
 failedTracks.add(currentTrack);
 nextTrack();sync();
});

const effectNames={click:'click.wav'};
for(const name of ['stone1','stone2','stone3','grass1','grass2','grass3','open1','close1'])effectNames[name]=name+'.wav';
const effects=new Map();
let ctx,fxBus,master;
async function loadEffect(type){
 if(!effects.has(type))effects.set(type,(async()=>{
  const response=await fetch(asset('assets/audio/'+effectNames[type]));
  if(!response.ok)throw Error('音效读取失败');
  return ctx.decodeAudioData(await response.arrayBuffer());
 })().catch(error=>{effects.delete(type);throw error}));
 return effects.get(type);
}
async function start(){
 started=true;sync();
 try{
  if(!ctx){ctx=new AudioContext();master=ctx.createGain();fxBus=ctx.createGain();fxBus.connect(master);master.connect(ctx.destination);sync()}
  if(ctx.state!=='running')await ctx.resume();
 }catch{}
}
async function play(type){
 if(muted||!started||document.hidden||effectVolume===0)return;
 if(type==='boundary'){boundary.currentTime=0;boundary.play().catch(()=>{});return}
 if(!ctx||!effectNames[type])return;
 try{
  const buffer=await loadEffect(type);
  if(muted||document.hidden||effectVolume===0)return;
  const source=ctx.createBufferSource(),gain=ctx.createGain();
  source.buffer=buffer;gain.gain.value=/^(stone|grass)/.test(type)?.52:1;
  source.connect(gain);gain.connect(fxBus);source.start();
  source.onended=()=>{source.disconnect();gain.disconnect()};
 }catch{}
}
document.addEventListener('visibilitychange',()=>{
 if(!started)return;
 if(document.hidden)ctx?.suspend().catch(()=>{});else ctx?.resume().catch(()=>{});
 sync();
});
export const audio={start,play,setVolumes(musicLevel,effectLevel){musicVolume=musicLevel;effectVolume=effectLevel;sync()},setMuted(value){muted=value;sync()}};
