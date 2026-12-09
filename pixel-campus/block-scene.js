/** Close-range client block models, instanced by template face and streamed per Minecraft chunk. */
import {asset} from './assets.js';
const vshader=`
attribute vec4 blockFace;
uniform sampler2D templates;
uniform vec2 templateSize,mapOrigin,mapSize;
varying vec2 vUv,vSurface;
varying vec3 vNormal,vWorld;
varying float vEmission;
#include <fog_pars_vertex>
vec4 sampleFace(float i){return texture2D(templates,(vec2(mod(i,templateSize.x),floor(i/templateSize.x))+.5)/templateSize);}
void main(){
 float index=blockFace.w*8.+position.x*2.;
 vec4 a=sampleFace(index),b=sampleFace(index+1.);
 vEmission=floor(blockFace.y/512.)/15.;
 float waterEdge=floor(blockFace.x/32.);
 if(waterEdge>0.)a.y=max(a.y,waterEdge/9.);
 vec4 pos=vec4(vec3(mod(blockFace.x,32.),mod(blockFace.y,512.),blockFace.z)+a.xyz,1.);
 vUv=vec2(a.w,b.w);vNormal=b.xyz;
 vWorld=(modelMatrix*pos).xyz;vSurface=(vWorld.xz-mapOrigin)/mapSize;
 vec4 mvPosition=modelViewMatrix*pos;gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
}`;
const fshader=`
uniform sampler2D detailAtlas,lightMap,shadowMapDay;
uniform vec2 detailCenter,detailFeather;
uniform vec3 lightDirection,skyLight,directLight;
uniform vec4 shadowWeights;
uniform float floorY,translucent,detailFade,night;
varying vec2 vUv,vSurface;varying vec3 vNormal,vWorld;
varying float vEmission;
#include <common>
#include <fog_pars_fragment>
void main(){
 float radial=smoothstep(detailFeather.y,detailFeather.x,length(vWorld.xz-detailCenter));
 float fade=detailFade*radial;
 if(fade<=.001)discard;
 if(fade<1.&&fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))))>=fade)discard;
 vec4 diffuse=texture2D(detailAtlas,vUv);
 if(diffuse.a < .025 || (translucent < .5 && diffuse.a < .4))discard;
 float h=vWorld.y-floorY;
 vec4 horizon=texture2D(shadowMapDay,vSurface)*255.;
 vec3 localLight=texture2D(lightMap,vSurface).rgb;
 float shade=dot(smoothstep(vec4(-1.5),vec4(3.),horizon-h),shadowWeights);
 float sun=max(0.,dot(vNormal,lightDirection))*(1.-shade*.87);
 float ao=localLight.g*smoothstep(-14.,0.,h-localLight.b*255.);
 vec3 lighting=skyLight*(.87+.13*vNormal.y)*(1.-ao*.27)+directLight*sun;
 if(vEmission>.01){
  float mcLight=pow(vEmission,1.25);
  vec3 warmGlow=mcLight*mix(vec3(1.06,.98,.86),vec3(1.30,1.12,.85),night);
  lighting=max(lighting,warmGlow);
 }
 gl_FragColor=vec4(pow(max(diffuse.rgb*lighting,vec3(0.)),vec3(2.2)),translucent>.5?diffuse.a:1.);
 #include <fog_fragment>
 #include <colorspace_fragment>
}`;
function templateTexture(T,catalog){
    const w=512,h=Math.ceil(catalog.quads.length*8/w),data=new Float32Array(w*h*4);
    const [cols,rows]=catalog.atlas;
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
    catalog.quads.forEach((q,i)=>{
        a.fromArray(q,2);b.fromArray(q,5).sub(a);c.fromArray(q,11).sub(a);b.cross(c).normalize();
        const tx=q[1]%cols,tz=Math.floor(q[1]/cols);
        for(let k=0;k<4;k++){
            const j=(i*8+k*2)*4;
            data.set([q[2+k*3]/256,q[3+k*3]/256,q[4+k*3]/256,(18*tx+1+q[14+k*2]/16)/(18*cols),
                b.x,b.y,b.z,(18*tz+1+q[15+k*2]/16)/(18*rows)],j);
        }
    });
    const tex=new T.DataTexture(data,w,h,T.RGBAFormat,T.FloatType);tex.needsUpdate=true;
    return tex;
}
export function createBlockScene(T,scene,catalog,store,config,uniforms,atlas,mask){
    const catalogMsg={states:catalog.states,models:catalog.models,quads:catalog.quads,fluids:catalog.fluids};
    const workerCount=Math.min(4,Math.max(2,Math.floor((globalThis.navigator?.hardwareConcurrency||4)/2)));
    const workers=Array.from({length:workerCount},()=>{
        const w=new Worker(asset('block-worker.js'));
        w.postMessage({catalog:catalogMsg});
        return {worker:w,busy:false,job:null};
    });
    const templates=templateTexture(T,catalog);
    const materials=[false,true].map(blend=>new T.ShaderMaterial({
        fog:true,transparent:blend,depthWrite:!blend,side:blend?T.DoubleSide:T.FrontSide,forceSinglePass:true,
        vertexShader:vshader,fragmentShader:fshader,
        uniforms:{...uniforms,templates:{value:templates},templateSize:{value:new T.Vector2(templates.image.width,templates.image.height)},
            detailAtlas:{value:atlas},detailFade:{value:1},translucent:{value:blend?1:0}}
    }));
    const cells=new Map(),group=new T.Group();group.name='原版近景及室内';scene.add(group);
    const minCX=Math.floor(config.minX/16),maxCX=Math.ceil(config.maxX/16),minCZ=Math.floor(config.minZ/16),maxCZ=Math.ceil(config.maxZ/16);
    const gridWidth=(config.maxX-config.minX)/16,gridDepth=(config.maxZ-config.minZ)/16;
    let ticket=0,destroyed=false,revision=0,baseX,baseZ,baseBand,baseRadius,wanted=new Map();
    const visitors=new Map(),fading=new Set(),inflight=new Set(),box=new T.Box3();
    let lastViewRevision=-1,lastSort=-Infinity,lastFade=-Infinity;

    function setMask(cx,cz,low=0,high=0,alpha=0){
        const u=cx-config.minX/16,v=cz-config.minZ/16;if(u<0||v<0||u>=gridWidth||v>=gridDepth)return;
        const idx=(v*gridWidth+u)*4;
        mask.image.data[idx]=128+low/16;mask.image.data[idx+1]=128+high/16;mask.image.data[idx+2]=Math.round(alpha*255);mask.needsUpdate=true;
    }
    function geometry(data,cx,cz,low,high,material){
        if(!data.length)return null;
        const g=new T.InstancedBufferGeometry();
        g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,2,0,0,3,0,0],3));
        g.setIndex([0,1,2,0,2,3]);g.setAttribute('blockFace',new T.InstancedBufferAttribute(data,4));
        g.instanceCount=data.length/4;
        const h=high-low;g.boundingSphere=new T.Sphere(new T.Vector3(8,h/2,8),Math.hypot(9,h/2+1,9));
        const mesh=new T.Mesh(g,material);mesh.position.set(cx*16,low,cz*16);
        mesh.onBeforeRender=()=>{material.uniforms.detailFade.value=mesh.userData.fade;material.uniformsNeedUpdate=true};
        mesh.updateMatrix();mesh.matrixAutoUpdate=false;group.add(mesh);return mesh;
    }
    function remove(k){
        const old=cells.get(k);if(!old)return;
        for(const m of old.meshes){group.remove(m);m.geometry.dispose();}
        setMask(old.cx,old.cz);fading.delete(k);cells.delete(k);revision++;
    }
    function advance(now){
        if(!fading.size||now-lastFade<16)return;
        lastFade=now;
        for(const key of fading){
            const c=cells.get(key);
            if(!c){fading.delete(key);continue;}
            const elapsed=Math.min(1,(now-c.start)/420);
            const t=elapsed*elapsed*(3-2*elapsed);
            c.fade=c.from+(c.to-c.from)*t;
            const alpha=Math.round(c.fade*255)/255;
            for(const mesh of c.meshes)mesh.userData.fade=alpha;
            setMask(c.cx,c.cz,c.low,c.high,alpha);
            if(elapsed>=1){
                fading.delete(key);
                if(c.to===0)remove(key);
            }
        }
        revision++;
    }
    function transition(k,c,to,now){
        if(c.to===to)return;
        c.from=c.fade;c.to=to;c.start=now;fading.add(k);
    }
    const retry=new Map();
    async function dispatch(slot){
        if(slot.busy||destroyed)return;
        const now=performance.now(),available=k=>!inflight.has(k)&&now>=(retry.get(k)||0);
        const next=[...wanted].find(([k])=>cells.get(k)?.dirty&&available(k)) ||
            [...wanted].find(([k])=>cells.get(k)?.band!==baseBand&&available(k));
        if(!next)return;
        const [key,[cx,cz]]=next,band=baseBand;
        const low=Math.max(catalog.minY,(band-3)*16),high=Math.min(catalog.maxY,(band+4)*16);
        slot.busy=true;inflight.add(key);
        slot.job={key,cx,cz,band,low,high,id:++ticket};
        try{
            const voxels=await store.padded(cx,cz,low,high);
            if(destroyed||!wanted.has(key)||slot.job.invalid){
                inflight.delete(key);slot.busy=false;slot.job=null;pump();return;
            }
            const seeds=store.borderLights(cx,cz,low,high);
            const xfer=seeds?[voxels.buffer,seeds.buffer]:[voxels.buffer];
            slot.worker.postMessage({voxels,seeds,ticket:slot.job.id},xfer);
        }catch(error){
            retry.set(key,now+5000);visitors.get(key)?.reject(error);visitors.delete(key);
            inflight.delete(key);slot.busy=false;slot.job=null;pump();
        }
    }
    function pump(){
        if(destroyed)return;
        for(const slot of workers)if(!slot.busy)dispatch(slot);
    }
    for(const slot of workers){
        slot.worker.onmessage=({data})=>{
            if(destroyed||!slot.job||data.ticket!==slot.job.id)return;
            const {key,cx,cz,band,low,high,invalid}=slot.job;
            if(wanted.has(key)&&baseBand===band&&!invalid){
                const meshes=[geometry(data.solid,cx,cz,low,high,materials[0]),geometry(data.blend,cx,cz,low,high,materials[1])].filter(Boolean);
                const previous=cells.get(key);
                const fade=visitors.has(key)?1:(previous?.fade??0);
                remove(key);
                const now=performance.now();
                const cell={cx,cz,band,low,high,meshes,fade,from:fade,to:fade,start:now,kept:now};
                for(const mesh of meshes)mesh.userData.fade=fade;
                cells.set(key,cell);setMask(cx,cz,low,high,fade);transition(key,cell,1,now);revision++;
                visitors.get(key)?.resolve();visitors.delete(key);retry.delete(key);
            }
            inflight.delete(key);slot.job=null;slot.busy=false;
            if(visitors.size)pump();
            else if(globalThis.requestIdleCallback)requestIdleCallback(pump,{timeout:16});
            else setTimeout(pump,0);
        };
        slot.worker.onerror=()=>{
            if(slot.job)inflight.delete(slot.job.key);
            for(const visitor of visitors.values())visitor.reject(Error('附近方块模型加载失败'));
            visitors.clear();slot.busy=false;slot.job=null;
        };
    }
    function update(x,z,y,active,detail=.8,view,immediate=false,targetRadius=0,groundY=y,roofY=y){
        const now=performance.now();advance(now);
        const cx=Math.floor(x/16),cz=Math.floor(z/16);
        // Anchor the vertical slice to ground/rooftop level when flying overhead so buildings
        // are never sliced horizontally or rebuilt mid-flight.
        const anchorY=Math.min(y,Math.max(groundY+24,roofY-12));
        const band=Math.min(catalog.maxY/16-1,Math.max(catalog.minY/16,Math.floor(anchorY/16)));
        const radius=targetRadius>0
            ? Math.max(4,Math.min(32,Math.round(targetRadius)))
            : (detail>=1.4?12:detail>=1?10:detail>=.75?9:detail>=.6?6:4);
        uniforms.detailCenter.value.set(x,z);
        const outer=Math.max(48,radius*16-4),inner=Math.max(24,outer-28);
        uniforms.detailFeather.value.set(inner,outer);
        if(radius!==baseRadius)store.setCacheLimit?.(Math.max(96,Math.min(360,Math.ceil((radius/4+2)**2*3.5))));
        if(!(immediate&&cells.size)&&now-lastSort<150&&cx===baseX&&cz===baseZ&&baseBand===band&&baseRadius===radius&&!!wanted.size===active&&lastViewRevision===(view?.revision??-1)){if(retry.size)pump();return}
        baseX=cx;baseZ=cz;baseBand=band;baseRadius=radius;lastViewRevision=view?.revision??-1;lastSort=now;
        const items=[],ahead=[];
        if(active){
            const low=Math.max(catalog.minY,(band-3)*16),high=Math.min(catalog.maxY,(band+4)*16);
            const r2=radius*radius+1;
            for(let j=-radius;j<=radius;j++){
                const zz=cz+j;if(zz<minCZ||zz>=maxCZ)continue;
                for(let i=-radius;i<=radius;i++){
                    if(i*i+j*j>r2)continue;
                    const xx=cx+i;if(xx<minCX||xx>=maxCX)continue;
                    const dist=Math.hypot(xx*16+8-x,zz*16+8-z);
                    box.min.set(xx*16-1,low,zz*16-1);box.max.set(xx*16+17,high,zz*16+17);
                    const row=[xx+','+zz,[xx,zz],dist];
                    if(Math.abs(i)<=1&&Math.abs(j)<=1||view?.current.intersectsBox(box))items.push(row);
                    else if(view?.turning&&view.predicted.intersectsBox(box))ahead.push(row);
                }
            }
        }
        items.sort((a,b)=>a[2]-b[2]);
        items.push(...ahead.sort((a,b)=>a[2]-b[2]).slice(0,Math.min(20,Math.max(8,radius))));
        wanted=new Map(items.map(([k,c])=>[k,c]));
        for(const [key,c] of cells){
            if(!active){if(immediate)remove(key);else transition(key,c,0,now);continue}
            if(wanted.has(key)){c.kept=now;transition(key,c,1,now)}
            else if(now-c.kept>2600)transition(key,c,0,now)
        }
        pump();
    }
    function invalidate(edits){
        const dirty=new Set();
        for(const [x,y,z] of edits)for(const [dx,dz] of [[0,0],[-1,0],[1,0],[0,-1],[0,1]])dirty.add(Math.floor((x+dx)/16)+','+Math.floor((z+dz)/16));
        for(const k of dirty){
            for(const slot of workers)if(slot.job?.key===k)slot.job.invalid=true;
            const cell=cells.get(k);if(cell)cell.dirty=true;retry.delete(k);
        }
        pump();
    }
    function readyAt(x,z,y,detail,targetRadius=0,groundY=y,roofY=y){
        update(x,z,y,true,detail,null,false,targetRadius,groundY,roofY);
        const key=Math.floor(x/16)+','+Math.floor(z/16);
        if(cells.get(key)?.band===baseBand&&!cells.get(key).dirty)return Promise.resolve();
        return new Promise((resolve,reject)=>{visitors.set(key,{resolve,reject});retry.delete(key);pump()});
    }
    function dispose(){
        destroyed=true;for(const slot of workers)slot.worker.terminate();
        for(const k of cells.keys())remove(k);
        scene.remove(group);materials.forEach(m=>m.dispose());templates.dispose();atlas.dispose();
    }
    return {update,readyAt,invalidate,dispose,get hasCells(){return cells.size>0},get loading(){return inflight.size>0},get transitioning(){return fading.size>0},get revision(){return revision;}};
}
