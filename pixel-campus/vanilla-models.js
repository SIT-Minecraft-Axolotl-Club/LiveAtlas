import {asset} from './assets.js';
const cache = new Map();
const powderShape = [
  '    ##', '   ###', '  ### ', ' #####', '######', ' #### ',
];
function fallbackTexture(T,name) {
  const outline = name === 'powder-outline';
  const spark = name === 'firework-sparks';
  const powder = name === 'powder' || outline;
  const size = powder ? (outline ? 18 : 16) : 1;
  const width = spark ? 64 : size, height = spark ? 8 : size;
  const rgba = new Uint8Array(width*height*4);
  const solid = {axolotl:[255,166,195], steve:[172,132,100], elytra:[128,127,151], firework:[234,89,74]};
  function hasPowder(x,y) {
    const i = Math.floor((x-2)/2), j = Math.floor((y-2)/2);
    return i >= 0 && i < 6 && j >= 0 && j < 6 && powderShape[j][i] === '#';
  }
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    let rgb = solid[name];
    if (powder) {
      if (outline) {
        const i=x-1,j=y-1;
        if (hasPowder(i,j) || !(hasPowder(i-1,j)||hasPowder(i+1,j)||hasPowder(i,j-1)||hasPowder(i,j+1))) continue;
        rgb = [255,238,154];
      } else {
        if (!hasPowder(x,y)) continue;
        rgb = (x+y)%5 < 3 ? [90,93,102] : [148,151,156];
      }
    } else if (spark) {
      if (Math.abs(x%8-3.5)+Math.abs(y-3.5) > 3.7-Math.floor(x/8)*.32) continue;
      rgb = [255,249,225];
    }
    rgba.set([...(rgb || [255,255,255]),255],(y*width+x)*4);
  }
  const map = new T.DataTexture(rgba,width,height);
  map.flipY = true; map.colorSpace = T.SRGBColorSpace; map.needsUpdate = true;
  return map;
}
export function material(T,name) {
  if (cache.has(name)) return cache.get(name);
  const fallback = fallbackTexture(T,name);
  const mat = new T.MeshLambertMaterial({map:fallback,alphaTest:.35,side:T.DoubleSide});
  cache.set(name,mat);
  const mapUniform = {value:fallback};
  mat.userData.mapUniform = mapUniform;
  mat.userData.ready = new Promise(resolve => {
    new T.TextureLoader().load(asset('assets/minecraft/'+name+'.png'),texture => {
      texture.colorSpace = T.SRGBColorSpace;
      texture.magFilter = T.NearestFilter;
      texture.minFilter = name.startsWith('powder') || name === 'firework-sparks' ?
        T.NearestFilter : T.NearestMipmapLinearFilter;
      mat.map = mapUniform.value = texture;
      mat.needsUpdate = true;
      fallback.dispose();
      resolve();
    },undefined,() => resolve());
  });
  return mat;
}
export async function prepareRaceTextures(T) {
  const names = ['powder','powder-outline','axolotl','elytra','steve','firework','firework-sparks'];
  const loaded = Promise.all(names.map(name => material(T,name).userData.ready));
  // Keep the aircraft and targets usable on a stalled connection. Successful
  // requests still replace their fallback pixels after this bound expires.
  let timer;
  try {
    await Promise.race([loaded,new Promise(resolve => { timer = setTimeout(resolve,2500); })]);
  } finally { clearTimeout(timer); }
}
export function cube(T,[w,h,d],[u,v],sheetH=64){
 const g=new T.BoxGeometry(w||.02,h||.02,d||.02),uv=g.attributes.uv;
 const faces=[[u+d+w,v+d,d,h],[u,v+d,d,h],[u+d,v,w,d],[u+d+w,v,w,d],[u+2*d+w,v+d,w,h],[u+d,v+d,w,h]];
 faces.forEach(([x,y,dx,dy],face)=>{for(let j=0;j<4;j++){
  const inset=.012;uv.setXY(face*4+j,(x+(j%2?dx-inset:inset))/64,1-(y+(j<2?inset:dy-inset))/sheetH)
 }});return g
}
function combine(T,pieces){
 const pos=[],normal=[],uv=[],idx=[];for(const g of pieces){
  const off=pos.length/3;for(const v of g.attributes.position.array)pos.push(v);for(const v of g.attributes.normal.array)normal.push(v);for(const v of g.attributes.uv.array)uv.push(v);for(const i of g.index.array)idx.push(i+off);g.dispose()
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('normal',new T.Float32BufferAttribute(normal,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeBoundingSphere();return g
}
export function createSteve(T){
 const root=new T.Group(),pieces=[];
 function body(dim,uv,x,y,z,pitch){const g=cube(T,dim,uv);g.scale(.066,.066,.066);g.rotateX(pitch);g.translate(x,y,z);pieces.push(g)}
 body([8,8,8],[0,0],0,.11,-.65,.1);body([8,12,4],[16,16],0,0,-.01,-Math.PI/2);
 body([4,12,4],[0,16],.137,-.015,.75,-Math.PI/2);body([4,12,4],[16,48],-.137,-.015,.75,-Math.PI/2);
 body([4,12,4],[40,16],.40,.01,-.28,-Math.PI/2);body([4,12,4],[32,48],-.40,.01,-.28,-Math.PI/2);
 root.add(new T.Mesh(combine(T,pieces),material(T,'steve')));
 const wings=[];for(const sign of [-1,1]){
  const g=cube(T,[10,20,2],[22,0],32);g.translate(0,-8,0);g.scale(.068,.068,.068);g.rotateX(-Math.PI/2);g.translate(sign*.28,0,0);
  const m=new T.Mesh(g,material(T,'elytra'));m.position.set(sign*.09,.20,-.27);m.rotation.y=sign*.61;wings.push(m);root.add(m)
 }
 const rocket=new T.Mesh(new T.PlaneGeometry(.58,.92),material(T,'firework'));rocket.position.set(.44,.18,-.57);rocket.rotation.set(-.9,.2,.25);root.add(rocket);
 root.userData.animate=(t,boost)=>{const a=(boost?.25:.12)+.02*Math.sin(t*3);wings[0].rotation.z=-a;wings[1].rotation.z=a};
 return root
}
export function axolotlModel(T,headOnly=false){
 const parts=[];function add(dim,uv,at,rotate=0){const g=cube(T,dim,uv);g.rotateY(rotate);g.translate(...at);parts.push(g)}
 // Cut the actual opaque texels of the vanilla gills into double-sided planes.
 // This avoids the side/end faces of a zero-depth cuboid sampling adjacent UVs.
 function gill(rows,u,v,cx,cy){
  const w=rows[0].length,h=rows.length;
  rows.forEach((row,j)=>{
   for(let i=0;i<w;i++)if(row[i]==='#'){
    const tile=new T.PlaneGeometry(1,1),uv=tile.attributes.uv;
    for(let k=0;k<4;k++)uv.setXY(k,(u+i+.5)/64,1-(v+j+.5)/64);
    tile.translate(cx+i+.5-w/2,cy+h/2-j-.5,1.4);parts.push(tile);
   }
  });
 }
 const left=['#..','##.','.##','..#','#..','##.','.##'];
 add([8,5,5],[0,1],[0,0,0]);
 gill(left,0,40,-5.5,1);gill(left.map(row=>[...row].reverse().join('')),11,40,5.5,1);
 gill(['#......#','##....##','.##..##.'],3,37,0,4);
 if(!headOnly){add([8,4,10],[0,11],[0,-.5,7.5]);add([0,5,12],[2,19],[0,0,18]);add([0,5,9],[2,17],[0,.4,7.5]);
  for(const side of [-1,1])for(const z of [4,11])add([3,5,0],[2,13],[side*4.2,-2.8,z],side*.5)}
 return {geometry:combine(T,parts),material:material(T,'axolotl')}
}
export function powderModel(T) {
  const geometry = new T.PlaneGeometry(3.6,3.6);
  function billboard(name, scale, outline) {
    const map = material(T,name).userData.mapUniform;
    return new T.ShaderMaterial({
      uniforms: { map, spriteScale:{value:scale} },
      // Only the one-pixel contour is drawn over occluding walls.
      depthTest: !outline, depthWrite: !outline, transparent: outline,
      vertexShader: `
        uniform float spriteScale;
        varying vec2 itemUv;
        void main() {
          itemUv = uv;
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.,0.,0.,1.);
          // Keep a distant pickup legible while preserving its world-space position.
          float size = clamp(-center.z * .0065, 1.2, 3.);
          center.xy += position.xy * spriteScale * size;
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: `
        uniform sampler2D map;
        varying vec2 itemUv;
        void main() {
          vec4 texel = texture2D(map, itemUv);
          if (texel.a < .4) discard;
          gl_FragColor = texel;
          #include <colorspace_fragment>
        }
      `,
    });
  }
  return {geometry, material:billboard('powder',1,false), outline:billboard('powder-outline',18/16,true)};
}

