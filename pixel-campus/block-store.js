/** Height-resolved Anvil columns, cached in 64-block bundles around the visitor. */
export function createStateStore(catalog, config, unpacked) {
    const {size,minY,maxY,states,shapes,doors} = catalog;
    const files = new Set(catalog.bundles), cache = new Map(), overrides = new Map();
    const key = (x,z) => Math.floor((x-config.minX)/size)+'_'+Math.floor((z-config.minZ)/size);
    const column = (x,z) => (((z-config.minZ)%size+size)%size)*size+((x-config.minX)%size+size)%size;
    const voxelKey = (x,y,z) => x+','+y+','+z;
    let destroyed=false,cacheLimit=96;
    function setCacheLimit(limit){cacheLimit=Math.max(80,Math.min(360,Math.round(limit)||96));}
    async function load(k) {
        if (!files.has(k)) return;
        let item=cache.get(k);
        if (item) {item.used=performance.now();return item.promise;}
        item={used:performance.now(),offsets:null,runs:null,promise:null};
        cache.set(k,item);
        item.promise=unpacked('detail/'+k+'.gz').then(bytes=>{
            if(destroyed)return;
            item.offsets=new Uint32Array(bytes.buffer,bytes.byteOffset,size*size+1);
            item.runs=new Uint16Array(bytes.buffer,bytes.byteOffset+(size*size+1)*4);
            if(item.offsets.at(-1)*2!==item.runs.length)throw Error('校园方块数据不完整');
        }).catch(err=>{cache.delete(k);throw err;});
        if(cache.size>cacheLimit){
            const stale=[...cache].filter(([,v])=>v.runs).sort((a,b)=>a[1].used-b[1].used);
            const keep=Math.max(60,Math.floor(cacheLimit*.78));
            for(const [id] of stale.slice(0,Math.max(0,cache.size-keep)))cache.delete(id);
        }
        return item.promise;
    }
    function prepare(x,z,radius=5) {
        const keys=new Set();
        for(const dx of [-radius,0,radius])for(const dz of [-radius,0,radius])keys.add(key(x+dx,z+dz));
        return Promise.all([...keys].map(load));
    }
    function findRun(item,col,y){
        let l=item.offsets[col],r=item.offsets[col+1];
        while(l+1<r){
            const m=(l+r)>>1;
            if(item.runs[m*2]<=y-minY)l=m;else r=m;
        }
        return l;
    }
    function at(x,y,z) {
        if(y<minY||y>=maxY)return 0;
        if(overrides.size){const edited=overrides.get(voxelKey(x,y,z));if(edited!==undefined)return edited;}
        const k=key(x,z),item=cache.get(k);
        if(!item?.runs)return files.has(k)?-1:0;
        const col=column(x,z);return item.runs[findRun(item,col,y)*2+1];
    }
    function query(x1,y1,z1,x2,y2,z2){
        const result=[];
        for(let z=Math.floor(z1);z<=Math.floor(z2);z++)for(let x=Math.floor(x1);x<=Math.floor(x2);x++)
        for(let y=Math.max(minY,Math.floor(y1)-1);y<=Math.min(maxY-1,Math.floor(y2));y++){
            const id=at(x,y,z);if(id<0)return null;if(!id)continue;
            for(const box of shapes[states[id][1]]){
                const a=box[0]+x,b=box[1]+y,c=box[2]+z,d=box[3]+x,e=box[4]+y,f=box[5]+z;
                if(d>=x1&&e>=y1&&f>=z1&&a<=x2&&b<=y2&&c<=z2)result.push([a,b,c,d,e,f]);
            }
        }
        return result;
    }
    // Padding supplies neighbour occlusion across native chunk boundaries.
    async function padded(cx,cz,low=minY,high=maxY) {
        const sx=cx*16-1,sz=cz*16-1;
        await prepare(sx+9,sz+9,15);
        const h=high-low+2,out=new Uint16Array(18*18*h),first=low-1;
        for(let z=0;z<18;z++)for(let x=0;x<18;x++){
            const wx=sx+x,wz=sz+z,item=cache.get(key(wx,wz));if(!item?.runs)continue;
            const col=column(wx,wz),start=findRun(item,col,Math.max(minY,first)),end=item.offsets[col+1],base=(z*18+x)*h;
            for(let i=start;i<end;i++){
                const from=item.runs[i*2]+minY;if(from>=high+1)break;
                const id=item.runs[i*2+1];if(!id)continue;
                const stop=i+1<end?item.runs[i*2+2]+minY:maxY;
                out.fill(id,base+Math.max(0,from-first),base+Math.min(h,stop-first));
            }
        }
        for(const [k,id] of overrides){
            const [x,y,z]=k.split(',').map(Number);
            if(x>=sx&&z>=sz&&x<sx+18&&z<sz+18&&y>=first&&y<first+h)out[((z-sz)*18+x-sx)*h+y-first]=id;
        }
        return out;
    }
    function borderLights(cx,cz,low=minY,high=maxY){
        const sx=cx*16-1,sz=cz*16-1,first=low-1,h=high-low+2,seeds=[];
        for(let z=-6;z<24;z++)for(let x=-6;x<24;x++){
            if(x>=0&&x<18&&z>=0&&z<18)continue;
            const wx=sx+x,wz=sz+z,item=cache.get(key(wx,wz));if(!item?.runs)continue;
            const bx=x<0?0:x>17?17:x,bz=z<0?0:z>17?17:z,dxz=Math.abs(x-bx)+Math.abs(z-bz);
            const col=column(wx,wz),start=findRun(item,col,Math.max(minY,first)),end=item.offsets[col+1];
            for(let i=start;i<end;i++){
                const from=item.runs[i*2]+minY;if(from>=high+1)break;
                const id=item.runs[i*2+1];if(!id)continue;
                const lvl=states[id][5]-dxz;if(lvl<=1)continue;
                const stop=i+1<end?item.runs[i*2+2]+minY:maxY;
                const y0=Math.max(0,from-first),y1=Math.min(h,stop-first);
                for(let y=y0;y<y1;y++)seeds.push(bx,y,bz,lvl);
            }
        }
        return seeds.length?new Uint16Array(seeds):null;
    }
    function rayBox(o,d,b){
        let lo=0,hi=Infinity;
        for(let i=0;i<3;i++){
            if(Math.abs(d[i])<1e-8){if(o[i]<b[i]||o[i]>b[i+3])return Infinity;continue;}
            let a=(b[i]-o[i])/d[i],c=(b[i+3]-o[i])/d[i];
            if(a>c)[a,c]=[c,a];lo=Math.max(lo,a);hi=Math.min(hi,c);if(hi<lo)return Infinity;
        }
        return lo;
    }
    function toggleDoor(origin,direction,reach=5,bodyFeet) {
        const o=[origin.x,origin.y,origin.z],len=Math.hypot(direction.x,direction.y,direction.z)||1;
        const d=[direction.x/len,direction.y/len,direction.z/len];
        let hit=null,nearest=reach+.00001;
        const end=o.map((v,i)=>v+reach*d[i]),low=o.map((v,i)=>Math.floor(Math.min(v,end[i]))),high=o.map((v,i)=>Math.floor(Math.max(v,end[i])));
        for(let z=low[2];z<=high[2];z++)for(let y=low[1]-1;y<=high[1];y++)for(let x=low[0];x<=high[0];x++){
            const id=at(x,y,z);if(id<0)return false;if(!id)continue;
            for(const b of shapes[states[id][1]]){
                const t=rayBox(o,d,[x+b[0],y+b[1],z+b[2],x+b[3],y+b[4],z+b[5]]);
                if(t<nearest){nearest=t;hit=[x,y,z,id];}
            }
        }
        if(!hit||!doors[hit[3]])return false;
        const [x,y,z,id]=hit,[upper,facing,hinge,open]=doors[id],base=y-upper;
        const leaves=[[x,z]],family=states[id][3];
        for(const sign of [-1,1]){
            const xx=x+(['north','south'].includes(facing)?sign:0),zz=z+(['east','west'].includes(facing)?sign:0);
            const other=at(xx,base,zz),part=doors[other];
            if(part&&states[other][3]===family&&part[1]===facing&&part[2]!==hinge){leaves.push([xx,zz]);break;}
        }
        const edits=[];
        for(const [xx,zz] of leaves)for(const yy of [base,base+1]){
            const old=at(xx,yy,zz),part=doors[old];if(!part||states[old][3]!==family||part[3]!==open)continue;
            const next=part[4];if(next==null)return false;
            if(bodyFeet){
                const f=bodyFeet;
                for(const b of shapes[states[next][1]])if(f.x+.30>xx+b[0]&&f.x-.30<xx+b[3]&&f.y+1.80>yy+b[1]&&f.y<yy+b[4]&&f.z+.30>zz+b[2]&&f.z-.30<zz+b[5])return false;
            }
            edits.push([xx,yy,zz,next]);
        }
        for(const [xx,yy,zz,next] of edits)overrides.set(voxelKey(xx,yy,zz),next);
        return edits;
    }
    function isFluid(x,y,z){
        const id=at(Math.floor(x),Math.floor(y),Math.floor(z));
        return id>0&&states[id][6]>=0;
    }
    function aimDoor(origin,direction,reach=5){
        const o=[origin.x,origin.y,origin.z],len=Math.hypot(direction.x,direction.y,direction.z)||1;
        const d=[direction.x/len,direction.y/len,direction.z/len];
        let hit=null,nearest=reach+.00001;
        const end=o.map((v,i)=>v+reach*d[i]),low=o.map((v,i)=>Math.floor(Math.min(v,end[i]))),high=o.map((v,i)=>Math.floor(Math.max(v,end[i])));
        for(let z=low[2];z<=high[2];z++)for(let y=low[1]-1;y<=high[1];y++)for(let x=low[0];x<=high[0];x++){
            const id=at(x,y,z);if(id<0)return null;if(!id)continue;
            for(const b of shapes[states[id][1]]){
                const t=rayBox(o,d,[x+b[0],y+b[1],z+b[2],x+b[3],y+b[4],z+b[5]]);
                if(t<nearest){nearest=t;hit=[x,y,z,id,b];}
            }
        }
        if(!hit||!doors[hit[3]])return null;
        const [x,y,z,id,b]=hit,[upper,,,open]=doors[id],base=y-upper;
        return {box:[x+b[0],base,z+b[2],x+b[3],base+2,z+b[5]],open:Boolean(open)};
    }
    return {prepare,query,padded,borderLights,toggleDoor,aimDoor,isFluid,at,setCacheLimit,dispose(){destroyed=true;cache.clear();overrides.clear();}};
}
