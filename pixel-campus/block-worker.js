/** Build instance lists off the render thread. Faces reference shared vanilla templates. */
let states,models,quads,fluids;
self.onmessage = ({data}) => {
    if(data.catalog){
        ({states,models,quads,fluids}=data.catalog);return;
    }
    const {voxels,ticket}=data,solids=[],blends=[];
    const h=voxels.length/(18*18);
    const offsets=[-h,h,-1,1,-18*h,18*h];
    const neighbours=new Uint16Array(6);
    for(let z=1;z<=16;z++)for(let x=1;x<=16;x++){
        const column=(z*18+x)*h;
        for(let y=1;y<h-1;y++){
            const i=column+y,id=voxels[i];if(!id)continue;
            const state=states[id],faces=models[state[0]],liquid=fluids[state[6]];
            if(!faces.length&&!liquid)continue;
            for(let d=0;d<6;d++)neighbours[d]=voxels[i+offsets[d]];
            if(state[2]&&!liquid&&neighbours.every(n=>states[n][2]))continue;
            const out=state[4]?blends:solids;
            for(const index of faces){
                const side=quads[index][0];
                if(side>=0){
                    const n=neighbours[side],other=states[n];
                    if(other[2] || (n && other[3]===state[3] && (state[4] || id===n&&faces.length===6)))continue;
                }
                out.push(x-1,y-1+state[5]*512,z-1,index);
            }
            if(liquid){
                const submerged=states[neighbours[3]][6]>=0;
                const depth=submerged?9:liquid[0];
                for(const index of liquid[submerged?2:1]){
                    const side=quads[index][0],other=states[neighbours[side]];
                    if(other[2])continue;
                    let below=0;
                    if(other[6]>=0){
                        if(side===2||side===3)continue;
                        below=states[voxels[i+offsets[side]+1]][6]>=0?9:fluids[other[6]][0];
                        if(below>=depth)continue;
                    }
                    blends.push(x-1+32*below,y-1,z-1,index);
                }
            }
        }
    }
    const a=Uint16Array.from(solids),b=Uint16Array.from(blends);
    self.postMessage({ticket,solid:a,blend:b},[a.buffer,b.buffer]);
};
