/** Build instance lists off the render thread with exact O(V) bucketed 3D block-light BFS. */
let states,models,quads,fluids;
let lightBuf=new Uint8Array(0);
const buckets=Array.from({length:16},()=>[]);
self.onmessage = ({data}) => {
    if(data.catalog){
        ({states,models,quads,fluids}=data.catalog);return;
    }
    const {voxels,seeds,ticket}=data,solids=[],blends=[];
    const h=voxels.length/(18*18);
    const colStride=18*h;
    const offsets=[-h,h,-1,1,-colStride,colStride];
    const neighbours=new Uint16Array(6);

    if(lightBuf.length<voxels.length)lightBuf=new Uint8Array(voxels.length);
    lightBuf.fill(0,0,voxels.length);
    let hasLight=false;
    for(let i=0;i<voxels.length;i++){
        const id=voxels[i];if(!id)continue;
        const emit=states[id][5];
        if(emit>0){lightBuf[i]=emit;buckets[emit].push(i);hasLight=true;}
    }
    if(seeds){
        for(let s=0;s<seeds.length;s+=4){
            const bi=(seeds[s+2]*18+seeds[s])*h+seeds[s+1];
            const lvl=seeds[s+3];
            if(lvl>lightBuf[bi]&&!states[voxels[bi]][2]){lightBuf[bi]=lvl;buckets[lvl].push(bi);hasLight=true;}
        }
    }
    if(hasLight){
        const maxH=h-1;
        for(let lvl=15;lvl>=2;lvl--){
            const cur=buckets[lvl],next=buckets[lvl-1],nextLvl=lvl-1;
            for(let k=0;k<cur.length;k++){
                const idx=cur[k];
                if(lightBuf[idx]!==lvl)continue;
                const y=idx%h,colIdx=(idx-y)/h,x=colIdx%18,z=(colIdx-x)/18;
                if(x>0){const ni=idx-h;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
                if(x<17){const ni=idx+h;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
                if(y>0){const ni=idx-1;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
                if(y<maxH){const ni=idx+1;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
                if(z>0){const ni=idx-colStride;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
                if(z<17){const ni=idx+colStride;if(lightBuf[ni]<nextLvl&&!states[voxels[ni]][2]){lightBuf[ni]=nextLvl;next.push(ni);}}
            }
            cur.length=0;
        }
        buckets[1].length=0;
    }

    for(let z=1;z<=16;z++)for(let x=1;x<=16;x++){
        const column=(z*18+x)*h;
        for(let y=1;y<h-1;y++){
            const i=column+y,id=voxels[i];if(!id)continue;
            const state=states[id],faces=models[state[0]],liquid=fluids[state[6]];
            if(!faces.length&&!liquid)continue;
            for(let d=0;d<6;d++)neighbours[d]=voxels[i+offsets[d]];
            if(state[2]&&!liquid&&neighbours.every(n=>states[n][2]))continue;
            const out=state[4]?blends:solids;
            const selfEmit=state[5];
            for(const index of faces){
                const side=quads[index][0];
                let faceLight=selfEmit;
                if(side>=0){
                    const n=neighbours[side],other=states[n];
                    if(other[2] || (n && other[3]===state[3] && (state[4] || id===n&&faces.length===6)))continue;
                    if(hasLight){const nl=lightBuf[i+offsets[side]];if(nl>faceLight)faceLight=nl;}
                }else if(hasLight){
                    const nl=lightBuf[i];if(nl>faceLight)faceLight=nl;
                }
                out.push(x-1,y-1+faceLight*512,z-1,index);
            }
            if(liquid){
                const submerged=states[neighbours[3]][6]>=0;
                const depth=submerged?9:liquid[0];
                const baseLight=hasLight?Math.max(selfEmit,lightBuf[i]):selfEmit;
                for(const index of liquid[submerged?2:1]){
                    const side=quads[index][0],other=states[neighbours[side]];
                    if(other[2])continue;
                    let below=0;
                    if(other[6]>=0){
                        if(side===2||side===3)continue;
                        below=states[voxels[i+offsets[side]+1]][6]>=0?9:fluids[other[6]][0];
                        if(below>=depth)continue;
                    }
                    const wl=hasLight?Math.max(baseLight,lightBuf[i+offsets[side]]):baseLight;
                    blends.push(x-1+32*below,y-1+wl*512,z-1,index);
                }
            }
        }
    }
    const a=Uint16Array.from(solids),b=Uint16Array.from(blends);
    self.postMessage({ticket,solid:a,blend:b},[a.buffer,b.buffer]);
};
