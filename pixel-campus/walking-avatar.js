import {cube,material} from './vanilla-models.js';

export function createWalker(T){
 const group=new T.Group(),skin=material(T,'steve');
 function limb(size,uv,offset,pivot){
  const shape=cube(T,size,uv);
  shape.scale(1/16,1/16,1/16);
  shape.translate(...offset);
  const mesh=new T.Mesh(shape,skin);mesh.position.set(...pivot);group.add(mesh);return mesh
 }
 const head=limb([8,8,8],[0,0],[0,.25,0],[0,1.5,0]);
 limb([8,12,4],[16,16],[0,-.375,0],[0,1.5,0]);
 const leftArm=limb([4,12,4],[32,48],[0,-.375,0],[-.375,1.5,0]);
 const rightArm=limb([4,12,4],[40,16],[0,-.375,0],[.375,1.5,0]);
 const leftLeg=limb([4,12,4],[16,48],[0,-.375,0],[-.125,.75,0]);
 const rightLeg=limb([4,12,4],[0,16],[0,-.375,0],[.125,.75,0]);
 return {group,pose(stride,tilt,crouch){
  const swing=Math.sin(stride)*.62;leftArm.rotation.x=rightLeg.rotation.x=swing;
  rightArm.rotation.x=leftLeg.rotation.x=-swing;head.rotation.x=tilt*.7;
  group.scale.y=crouch?.84:1
 }}
}

