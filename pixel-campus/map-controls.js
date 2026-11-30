// Anchor zoom to a point on the campus map, including when the image is letterboxed.
export function bindMap(panel,map){
 const view=panel.querySelector('.atlas-viewport'),stage=view.firstElementChild;
 const slider=panel.querySelector('#mapZoom'),output=slider.nextElementSibling;
 let scale=1,width=0,height=0,x=0,y=0,drag=null;
 function constrain(v,size,available){
  return size<=available?(available-size)/2:Math.max(available-size,Math.min(0,v))
 }
 function layout(){
  const base=Math.min(view.clientWidth/map.width,view.clientHeight/map.height);
  width=base*map.width*scale;height=base*map.height*scale;
  x=constrain(x,width,view.clientWidth);y=constrain(y,height,view.clientHeight);
  Object.assign(stage.style,{width:width+'px',height:height+'px',transform:'translate('+x+'px,'+y+'px)'});
  slider.value=Math.round(scale*100);output.value=slider.value+'%'
 }
 function zoom(value,px,py){
  const u=(px-x)/width,v=(py-y)/height,next=Math.max(1,Math.min(5,value));
  x=px-u*width*next/scale;y=py-v*height*next/scale;scale=next;layout()
 }
 slider.oninput=()=>zoom(+slider.value/100,view.clientWidth/2,view.clientHeight/2);
 view.addEventListener('wheel',e=>{
  e.preventDefault();const rect=view.getBoundingClientRect();
  zoom(scale*Math.exp(-Math.sign(e.deltaY)*.15),e.clientX-rect.left,e.clientY-rect.top)
 },{passive:false});
 // Capture after a small movement so labels remain clickable and can also start a pan.
 view.ondragstart=e=>e.preventDefault();
 let blockClick=false;
 function cancelDraggedClick(e){if(blockClick){blockClick=false;e.preventDefault();e.stopPropagation()}}
 view.addEventListener('click',cancelDraggedClick,true);
 view.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  blockClick=false;drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,x,y,panning:false};
 };
 view.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
  if(!drag.panning&&Math.hypot(dx,dy)<4)return;
  if(!drag.panning){drag.panning=true;view.setPointerCapture(e.pointerId)}
  x=drag.x+dx;y=drag.y+dy;layout();e.preventDefault()
 };
 function endDrag(){if(drag?.panning)blockClick=true;drag=null}
 view.onpointerup=endDrag;view.onpointercancel=endDrag;view.onlostpointercapture=endDrag;
 view.onpointerleave=()=>{if(!drag?.panning)drag=null};
 const observer=new ResizeObserver(layout);observer.observe(view);layout();
 return {center(u,v){x=view.clientWidth/2-u*width;y=view.clientHeight/2-v*height;layout()},dispose(){observer.disconnect()}}
}
