// Collision boxes and player positions use world coordinates, with Y at the feet.
const EPS=1e-6;
const axes=['x','y','z'];
const defaults={radius:.30,height:1.80,stepHeight:.60};

function overlaps(a,b,c,d){return a<d-EPS&&b>c+EPS}
function limits(p,r,h){return [p.x-r,p.y,p.z-r,p.x+r,p.y+h,p.z+r]}
function blocked(bounds,box){
 return overlaps(bounds[0],bounds[3],box[0],box[3])&&overlaps(bounds[1],bounds[4],box[1],box[4])&&overlaps(bounds[2],bounds[5],box[2],box[5])
}
function along(p,axis,delta,boxes,r,h){
 if(!delta)return 0;
 const a=limits(p,r,h),b=(axis+1)%3,c=(axis+2)%3;
 for(const box of boxes){
  if(!overlaps(a[b],a[b+3],box[b],box[b+3])||!overlaps(a[c],a[c+3],box[c],box[c+3]))continue;
  if(delta>0&&a[axis+3]<=box[axis]+EPS)delta=Math.min(delta,Math.max(0,box[axis]-a[axis+3]));
  else if(delta<0&&a[axis]>=box[axis+3]-EPS)delta=Math.max(delta,Math.min(0,box[axis+3]-a[axis]));
 }
 p[axes[axis]]+=delta;return delta
}
function sideways(p,dx,dz,boxes,r,h){
 if(Math.abs(dx)>=Math.abs(dz)){along(p,0,dx,boxes,r,h);along(p,2,dz,boxes,r,h)}
 else{along(p,2,dz,boxes,r,h);along(p,0,dx,boxes,r,h)}
}
function standing(p,boxes,r,h){
 const a=limits(p,r,h);
 return boxes.some(b=>Math.abs(b[4]-p.y)<.0002&&overlaps(a[0],a[3],b[0],b[3])&&overlaps(a[2],a[5],b[2],b[5]))
}
function supported(x,y,z,boxes,r,drop){
 const a=[x-r,y-drop,z-r,x+r,y+drop,z+r];
 return boxes.some(b=>b[4]<=y+drop+.0005&&blocked(a,b))
}
function clampEdge(x,y,z,dx,dz,boxes,r,drop){
 let sx=dx,sz=dz;
 if(sx&&!supported(x+sx,y,z,boxes,r,drop)){
  let lo=0,hi=sx;
  for(let i=0;i<6;i++){const mid=(lo+hi)*.5;if(supported(x+mid,y,z,boxes,r,drop))lo=mid;else hi=mid}
  sx=lo;
 }
 if(sz&&!supported(x+sx,y,z+sz,boxes,r,drop)){
  let lo=0,hi=sz;
  for(let i=0;i<6;i++){const mid=(lo+hi)*.5;if(supported(x+sx,y,z+mid,boxes,r,drop))lo=mid;else hi=mid}
  sz=lo;
 }
 return [sx,sz];
}
export function createBodyMotion(query,ensure){
 function bodyClear(p,options={}){
  const {radius:r,height:h}={...defaults,...options};
  const a=limits(p,r,h),boxes=query(...a);
  if(!boxes){ensure(p.x,p.z);return false}
  return !boxes.some(b=>blocked(a,b))
 }
 function moveBody(position,delta,options={}){
  const {radius:r,height:h,stepHeight:step,sneak=false}={...defaults,...options};
  const {x,y,z}=position,dy=delta.y||0;
  let dx=delta.x||0,dz=delta.z||0;
  const queryLow=Math.min(y,y+dy)-(sneak?Math.max(.05,step+.05):.001);
  const boxes=query(Math.min(x,x+dx)-r-EPS,queryLow,Math.min(z,z+dz)-r-EPS,
    Math.max(x,x+dx)+r+EPS,Math.max(y,y+dy)+h+step+EPS,Math.max(z,z+dz)+r+EPS);
  if(!boxes){ensure(x+dx,z+dz);return {ready:false,grounded:false,hitX:false,hitY:false,hitZ:false,stepped:0}}
  if(sneak&&dy<=EPS&&(dx||dz)&&standing(position,boxes,r,h)){
   [dx,dz]=clampEdge(x,y,z,dx,dz,boxes,r,Math.max(.05,step));
  }
  const p={x,y,z},travelY=along(p,1,dy,boxes,r,h),at=p.y;
  sideways(p,dx,dz,boxes,r,h);
  const normalProgress=(p.x-x)**2+(p.z-z)**2;
  let stepped=0;
  if(step>0&&dy<=EPS&&normalProgress+EPS<dx*dx+dz*dz&&(standing(position,boxes,r,h)||dy<travelY-EPS)){
   const up={x,y:at,z};
   along(up,1,step,boxes,r,h);sideways(up,dx,dz,boxes,r,h);
   along(up,1,at-up.y,boxes,r,h);
   if((up.x-x)**2+(up.z-z)**2>normalProgress+EPS&&standing(up,boxes,r,h)){Object.assign(p,up);stepped=Math.max(0,p.y-at)}
  }
  position.x=p.x;position.y=p.y;position.z=p.z;
  return {ready:true,grounded:standing(p,boxes,r,h),hitX:Math.abs((delta.x||0)-(p.x-x))>EPS,
    hitY:Math.abs(travelY-dy)>EPS,hitZ:Math.abs((delta.z||0)-(p.z-z))>EPS,stepped}
 }
 return {bodyClear,moveBody}
}

