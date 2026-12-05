import {vertex,fragment} from './terrain-shader.js';
import {createStream} from './world-stream.js';
import {createStateStore} from './block-store.js';
import {createBlockScene} from './block-scene.js';
import {createBodyMotion} from './body-motion.js';
import {asset} from './assets.js';

async function resource(path) {
    const result = await fetch(asset('assets/world/'+path));
    if (!result.ok) throw new Error(`校园地图资源加载失败 (${result.status}, ${path})`);
    return result;
}

async function unpacked(path) {
    const response = await resource(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Some static hosts decompress .gz on the HTTP transport.
    if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
    const body = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(body).arrayBuffer());
}

// Evaluate both frusta at the same camera position. Extrapolate only short,
 // continuous turns, so teleports never queue an entire sweep of campus.
export function createViewForecast(T){
    const current=new T.Frustum(),predicted=new T.Frustum(),projection=new T.Matrix4();
    const pose=new T.Matrix4(),previous=new T.Quaternion(),rotation=new T.Quaternion();
    const future=new T.Quaternion(),scale=new T.Vector3(1,1,1),lastPosition=new T.Vector3();
    const state={current,predicted,turning:false,revision:0};
    let last=-Infinity,lastFov,lastAspect;
    return (camera,now)=>{
        const dt=now-last;
        if(dt<55&&state.revision)return state;
        const angle=previous.angleTo(camera.quaternion);
        const moved=lastPosition.distanceTo(camera.position);
        const turning=dt<300&&moved<32&&angle>.006&&angle<1;
        if(moved<.35&&angle<.004&&!state.turning&&!turning&&camera.fov===lastFov&&camera.aspect===lastAspect){
            last=now;return state
        }
        current.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
        if(turning){
            rotation.copy(previous).invert().multiply(camera.quaternion);
            future.identity().slerp(rotation,Math.min(.62/angle,140/Math.max(dt,1))).premultiply(camera.quaternion);
            pose.compose(camera.position,future,scale).invert();
            predicted.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,pose))
        }
        state.turning=turning;state.revision++;last=now;lastFov=camera.fov;lastAspect=camera.aspect;
        lastPosition.copy(camera.position);previous.copy(camera.quaternion);return state
    }
}

export async function loadWorld(THREE, scene, onProgress = () => {}) {
    const config = await (await resource('world.json')).json();
    const {minX,maxX,minZ,maxZ,minY,map,polygon} = config;
    onProgress(.25);
    const loader = new THREE.TextureLoader();
    const imageTexture = async (path, filter) => {
        const texture = await loader.loadAsync(asset('assets/world/'+path));
        texture.flipY = false;
        texture.magFilter = filter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.anisotropy = 2;
        return texture;
    };
    const heights = await unpacked('heights.bin.gz');
    const width = maxX - minX;
    const depth = maxZ - minZ;
    if (heights.length !== width*depth) throw new Error('地图高度文件不完整');
    const mask = new THREE.DataTexture(new Uint8Array(width*depth/64),width/16,depth/16,THREE.RGBAFormat);
    mask.needsUpdate=true;
    const uniforms = {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        mapOrigin:{value:new THREE.Vector2(minX,minZ)},mapSize:{value:new THREE.Vector2(width,depth)},
        lodFade:{value:1},lodLeaving:{value:false},floorY:{value:minY},roofMap:{value:null},lightMap:{value:null},shadowMapDay:{value:null},
        detailMask:{value:mask},hasLocalModels:{value:false},atlas:{value:null},atlasSize:{value:new THREE.Vector2()},
        lightDirection:{value:new THREE.Vector3(-.5,.8,.2).normalize()},skyLight:{value:new THREE.Vector3(.7,.74,.8)},
        directLight:{value:new THREE.Vector3(.57,.48,.35)},shadowWeights:{value:new THREE.Vector4(0,0,1,0)},night:{value:0}
    };
    const materials=[1,4,2].map(blockStep=>new THREE.ShaderMaterial({
        fog:true,vertexShader:vertex,fragmentShader:fragment,uniforms:{...uniforms,blockStep:{value:blockStep}}
    }));
    let stream,closeScene,store,catalog,loadingShell,loadingStore,loadingDetail,lastView,disposed=false;
    const forecast=createViewForecast(THREE);
    let nextDetailTry=0,nearby=false;
    function startStreaming(){
        if(!loadingShell)loadingShell=Promise.all([
            unpacked('distant.bin.gz'),imageTexture('surface.webp',THREE.NearestFilter),imageTexture('light.png',THREE.LinearFilter),
            imageTexture('sunlight.png',THREE.LinearFilter),imageTexture('blocks.png',THREE.NearestFilter),
            resource('materials.json').then(r=>r.json()),resource('detail-counts.json').then(r=>r.json())
        ]).then(([distant,roof,light,shadow,atlas,atlasInfo,counts])=>{
            if(disposed){[roof,light,shadow,atlas].forEach(t=>t.dispose());return}
            atlas.generateMipmaps=false;atlas.minFilter=THREE.NearestFilter;
            uniforms.roofMap.value=roof;uniforms.lightMap.value=light;uniforms.shadowMapDay.value=shadow;
            uniforms.atlas.value=atlas;uniforms.atlasSize.value.set(atlasInfo.columns*32,atlasInfo.rows*32);
            stream=createStream(THREE,scene,{config,distant,materials,atlasInfo,counts,unpacked});
            if(lastView)stream.update(...lastView)
        }).catch(error=>{loadingShell=null;throw error});
        return loadingShell
    }
    function getStore(){
        if(!loadingStore)loadingStore=unpacked('detail/catalog.gz').then(bytes=>{
            catalog=JSON.parse(new TextDecoder().decode(bytes));store=createStateStore(catalog,config,unpacked);
            return store
        }).catch(error=>{loadingStore=null;throw error});
        return loadingStore
    }
    async function prepareBody(x,z){const state=store||await getStore();await state.prepare(x,z)}
    const motion=createBodyMotion((...bounds)=>store?store.query(...bounds):null,(x,z)=>{prepareBody(x,z).catch(()=>{})});
    function loadDetail(){
        if(loadingDetail||performance.now()<nextDetailTry)return loadingDetail;
        loadingDetail=Promise.all([getStore(),imageTexture('detail/atlas.png',THREE.NearestFilter)]).then(([,atlas])=>{
            if(disposed){atlas.dispose();return}
            atlas.generateMipmaps=false;atlas.minFilter=THREE.NearestFilter;
            closeScene=createBlockScene(THREE,scene,catalog,store,config,uniforms,atlas,mask);
        }).catch(error=>{loadingDetail=null;nextDetailTry=performance.now()+5000;throw error});
        return loadingDetail
    }
    async function prepareVisit(x,y,z){
        await startStreaming();
        await loadDetail();if(!closeScene)throw Error('附近方块模型尚未就绪，请稍后重试');
        await closeScene.readyAt(x,z,y,1)
    }
    function update(x,z,range,y,camera,mode,detail,spareMs=0){
        const view=forecast(camera,performance.now());
        lastView=[x,z,range,y,camera,mode,detail,view,spareMs];
        if(!stream)return;
        stream.update(...lastView);
        nearby=mode==='tour'&&y<Math.max(heightAt(x,z),heightAt(x+32,z),heightAt(x-32,z),heightAt(x,z+32),heightAt(x,z-32))+(nearby?88:78);
        if(nearby&&!closeScene)loadDetail()?.catch(()=>{});
        closeScene?.update(x,z,y,nearby,detail,view,false);
        uniforms.hasLocalModels.value=mode==='tour'&&!!closeScene?.hasCells
    }
    function toggleDoor(origin,dir,reach,feet){
        const edits=store?.toggleDoor(origin,dir,reach,feet);
        if(!edits?.length)return false;
        closeScene?.invalidate(edits);return catalog.doors[edits[0][3]][3]?'open':'closed'
    }
    function aimDoor(origin,dir,reach=5){return store?store.aimDoor(origin,dir,reach):null}
    function isFluid(x,y,z){return store?store.isFluid(x,y,z):false}
    function setLight(direction,ambient,direct,shadow,night){
        uniforms.lightDirection.value.copy(direction);
        uniforms.skyLight.value.copy(ambient);uniforms.directLight.value.copy(direct);
        uniforms.shadowWeights.value.copy(shadow);uniforms.night.value=night;
    }
    function heightAt(x,z) {
        const i = Math.min(width-1,Math.max(0,Math.floor(x)-minX));
        const j = Math.min(depth-1,Math.max(0,Math.floor(z)-minZ));
        return minY + heights[j*width+i];
    }
    function boundaryDistance(x,z) {
        let inside=false;
        let squared=Infinity;
        for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
            const [ax,az]=polygon[j], [bx,bz]=polygon[i];
            if ((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax) inside=!inside;
            const dx=bx-ax, dz=bz-az;
            const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));
            squared=Math.min(squared,(x-ax-t*dx)**2+(z-az-t*dz)**2);
        }
        return Math.sqrt(squared)*(inside?1:-1);
    }
    function dispose() {
        disposed=true;stream?.dispose();closeScene?.dispose();store?.dispose();mask.dispose();
        materials.forEach(m=>m.dispose());['atlas','roofMap','lightMap','shadowMapDay'].forEach(k=>uniforms[k].value?.dispose());
    }
    onProgress(1);
    return {heightAt,boundaryDistance,update,startStreaming,prepareBody,prepareVisit,toggleDoor,aimDoor,isFluid,...motion,
        get transitioning(){return !!stream?.transitioning||!!closeScene?.transitioning},get revision(){return (stream?.revision||0)+(closeScene?.revision||0)},setLight,dispose,bounds:{minX,maxX,minZ,maxZ},polygon,
        mapToWorld:(u,v)=>({x:(u*map.width-map.cx)/map.scale,z:(v*map.height-map.cz)/map.scale}),
        worldToMap:(x,z)=>({u:(x*map.scale+map.cx)/map.width,v:(z*map.scale+map.cz)/map.height})};
}
