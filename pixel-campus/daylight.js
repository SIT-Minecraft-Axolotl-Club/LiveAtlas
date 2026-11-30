import * as T from './vendor/three.module.js';
import {asset} from './assets.js';

const frames = [
 // hour, sky, azimuth, elevation, shadow channel, ambient RGB, direct RGB, horizon, night strength
 [0,'night',145,42,2,[.23,.29,.40],[.11,.14,.22],0x35445f,1],
 [4.5,'night',12,12,0,[.24,.29,.41],[.07,.09,.15],0x4c5773,.95],
 [6,'dawn',12,13,0,[.53,.55,.64],[.68,.38,.19],0xd6b3a3,.19],
 [8.2,'day',26,26,0,[.65,.73,.81],[.53,.43,.29],0xc8cec8,0],
 [12,'day',86,65,1,[.67,.74,.82],[.53,.50,.41],0xc8d8e5,0],
 [15.5,'day',145,42,2,[.64,.70,.79],[.61,.52,.37],0xcbd5da,0],
 [17.7,'dusk',186,13,3,[.54,.55,.63],[.84,.49,.25],0xdfb49e,.06],
 [19.3,'dusk',193,2,3,[.36,.39,.52],[.23,.11,.065],0x9b899b,.56],
 [21,'night',174,24,3,[.24,.30,.40],[.10,.13,.19],0x43536c,1],
 [24,'night',145,42,2,[.23,.29,.40],[.11,.14,.22],0x35445f,1]
];
const solarU={day:.600,dawn:.625,dusk:.605,night:.423};
const quadChannels=[new T.Vector4(1,0,0,0),new T.Vector4(0,1,0,0),new T.Vector4(0,0,1,0),new T.Vector4(0,0,0,1)];
const lerp=(a,b,t)=>a+(b-a)*t;
export function timeText(hour){const m=Math.round(hour*60)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')}

export async function createDaylight(scene,hemi,sun,ground,world){
 const loader=new T.TextureLoader(),tex={};
 await Promise.all(Object.keys(solarU).map(async key=>{const t=await loader.loadAsync(asset('assets/sky/'+key+'.webp'));t.wrapS=T.RepeatWrapping;t.magFilter=T.LinearFilter;tex[key]=t}));
 const u={skyA:{value:tex.day},skyB:{value:tex.day},offset:{value:new T.Vector2()},mixAB:{value:0},twilight:{value:1},horizon:{value:new T.Color()}};
 const sky=new T.Mesh(new T.SphereGeometry(4600,48,24),new T.ShaderMaterial({side:T.BackSide,depthWrite:false,uniforms:u,
  vertexShader:'varying vec2 uvSky;void main(){uvSky=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`varying vec2 uvSky;uniform sampler2D skyA,skyB;uniform vec2 offset;uniform float mixAB,twilight;uniform vec3 horizon;
  void main(){float latitude=uvSky.y-.5;float v=clamp(latitude*2.,.015,1.);
  vec3 a=texture2D(skyA,vec2(uvSky.x+offset.x,v)).rgb;vec3 b=texture2D(skyB,vec2(uvSky.x+offset.y,v)).rgb;
  vec3 color=sqrt(mix(a*a,b*b,mixAB))*twilight;gl_FragColor=vec4(mix(horizon,color,smoothstep(-.008,.055,latitude)),1.);}`}));
 sky.renderOrder=9;scene.add(sky);
 const direction=new T.Vector3(),ambient=new T.Vector3(),direct=new T.Vector3(),weights=new T.Vector4(),fog=new T.Color(),endFog=new T.Color();
 let previous=-1;
 function set(hour){
  if(hour===previous)return false;previous=hour;
  const i=frames.findIndex((s,i)=>i>0&&hour<=s[0]);const a=frames[Math.max(0,i-1)],b=frames[i<0?frames.length-1:i];
  let t=(hour-a[0])/(b[0]-a[0]);t=Math.min(1,Math.max(0,t));t=t*t*(3-2*t);
  const az=lerp(a[2],b[2],t)*Math.PI/180,el=lerp(a[3],b[3],t)*Math.PI/180;
  direction.set(Math.cos(az)*Math.cos(el),Math.sin(el),Math.sin(az)*Math.cos(el));
  ambient.fromArray(a[5]).lerp(new T.Vector3(...b[5]),t);direct.fromArray(a[6]).lerp(new T.Vector3(...b[6]),t);
  weights.copy(quadChannels[a[4]]).lerp(quadChannels[b[4]],t);
  fog.setHex(a[7]).lerp(endFog.setHex(b[7]),t);const night=lerp(a[8],b[8],t);
  world.setLight(direction,ambient,direct,weights,night);
  u.skyA.value=tex[a[1]];u.skyB.value=tex[b[1]];u.mixAB.value=t;
  const exposure=f=>f[0]===19.3?.57:f[1]==='night'?.84:1;
  u.twilight.value=lerp(exposure(a),exposure(b),t);
  const orientation=.5-az/(2*Math.PI);u.offset.value.set(solarU[a[1]]-orientation,solarU[b[1]]-orientation);
  u.horizon.value.copy(fog).convertLinearToSRGB();scene.fog.color.copy(fog);scene.background.copy(fog);
  ground.material.color.copy(fog).multiplyScalar(.82);hemi.color.setRGB(ambient.x,ambient.y,ambient.z,T.SRGBColorSpace);hemi.intensity=2.15;hemi.groundColor.setRGB(ambient.x*.61,ambient.y*.59,ambient.z*.58,T.SRGBColorSpace);
  sun.position.copy(direction).multiplyScalar(800);sun.color.setRGB(direct.x,direct.y,direct.z,T.SRGBColorSpace);sun.intensity=3.5;
  return true
 }
 return {sky,set}
}

