export const vertex = `
attribute vec4 originFace;
attribute vec4 sizeTile;
attribute vec4 tintStyle;
uniform float blockStep;
uniform vec2 mapOrigin,mapSize,atlasSize;
varying vec4 vColor,vTileGrid;
varying vec3 vWorld,vNormal;
varying vec2 vSurface;
#include <fog_pars_vertex>
void main(){
 float axis=floor(originFace.w*.5),sgn=mod(originFace.w,2.)*2.-1.;
 vec2 q=position.xy;if(sgn<0.)q.x=1.-q.x;
 float pad=blockStep>1.5?.015:.004;
 vec2 size=q*sizeTile.xy+(q*2.-1.)*pad;float front=step(0.,sgn);vec3 offset;
 if(axis<.5){offset=vec3(front,size.x,size.y);vNormal=vec3(sgn,0,0);}
 else if(axis<1.5){offset=vec3(size.y,front,size.x);vNormal=vec3(0,sgn,0);}
 else{offset=vec3(size.x,size.y,front);vNormal=vec3(0,0,sgn);}
 vec4 local=vec4((originFace.xyz+offset)*blockStep,1);
 vWorld=(modelMatrix*local).xyz;vSurface=(vWorld.xz-mapOrigin)/mapSize;
 vec2 uv=axis<.5?vec2(vWorld.z,-vWorld.y):(axis<1.5?vWorld.xz:vec2(vWorld.x,-vWorld.y));
 vTileGrid=vec4(sizeTile.zw*32.+8.,uv);vColor=tintStyle;
 vec4 mvPosition=modelViewMatrix*local;gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
}`;
export const fragment = `
uniform sampler2D atlas,roofMap,lightMap,shadowMapDay,detailMask;
uniform vec2 atlasSize,mapSize,detailCenter,detailFeather;
uniform float floorY,blockStep,night;
uniform bool hasLocalModels,lodLeaving;
uniform float lodFade;
uniform vec3 lightDirection,skyLight,directLight;
uniform vec4 shadowWeights;
varying vec4 vColor,vTileGrid;
varying vec3 vWorld,vNormal;
varying vec2 vSurface;
#include <common>
#include <fog_pars_fragment>
void main(){
 if(lodFade<1.){
  float noise=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy)+vec2(17.,31.),vec2(.06711056,.00583715))));
  if(lodLeaving ? noise<lodFade : noise>=lodFade)discard;
 }
 if(hasLocalModels){
  vec2 baseUv=vSurface-vNormal.xz*.01/mapSize;
  vec3 bands=texture2D(detailMask,baseUv).rgb;
  float band=floor((vWorld.y-vNormal.y*.01)/16.)+128.;
  if(band>=bands.x*255.-.25 && band<bands.y*255.-.25 && bands.z>.001){
   // Keep a 0.45-block low-poly underlap behind chunk edges (polygonOffset prevents z-fighting)
   // so T-junctions and non-full blocks never expose a white sky hairline seam.
   vec2 collar=.45/mapSize;
   float cover=min(
    min(texture2D(detailMask,baseUv+vec2(collar.x,0.)).b,texture2D(detailMask,baseUv-vec2(collar.x,0.)).b),
    min(texture2D(detailMask,baseUv+vec2(0.,collar.y)).b,texture2D(detailMask,baseUv-vec2(0.,collar.y)).b)
   );
   float radial=smoothstep(detailFeather.y,detailFeather.x,length(vWorld.xz-detailCenter));
   float eff=min(bands.z,cover)*radial;
   if(eff>=.995)discard;
   if(eff>.001){
    float noise=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    if(noise<eff)discard;
   }
  }
 }
 vec3 base=vColor.rgb;float style=floor(vColor.a*255.+.5);
 vec3 localLight=texture2D(lightMap,vSurface).rgb;
 float h=vWorld.y-floorY, roof=localLight.b*255.;
 if(blockStep<1.5){
  vec2 grid=vTileGrid.zw;
  vec2 texUV=(vTileGrid.xy+fract(grid)*16.)/atlasSize;
  float detail=1.-smoothstep(.05,.52,max(fwidth(grid.x),fwidth(grid.y)));
  base=mix(base,texture2D(atlas,texUV).rgb,detail);
 }else if(vNormal.y>.5){
  base=mix(base,texture2D(roofMap,vSurface).rgb,smoothstep(-3.-blockStep,-blockStep,h-roof));
 }
 vec4 horizon=texture2D(shadowMapDay,vSurface)*255.;
 float shade=dot(smoothstep(vec4(-1.5),vec4(3.0),horizon-h),shadowWeights);
 float sun=max(0.,dot(vNormal,lightDirection))*(1.-shade*.87);
 float ao=localLight.g*smoothstep(-14.,0.,h-roof);
 vec3 lighting=skyLight*(.87+.13*vNormal.y)*(1.-ao*.27)+directLight*sun;
 vec3 lit=base*lighting;
 if(style==4. && vNormal.y>.5){
  vec3 eye=normalize(cameraPosition-vWorld);
  float fres=pow(1.-max(eye.y,0.),3.);
  lit=mix(lit,skyLight*vec3(.64,.83,.93),.15+.54*fres);
  float glint=pow(max(0.,dot(reflect(-lightDirection,vNormal),eye)),110.);
  lit+=directLight*glint*(1.-shade);
 }
 if(style==3.)lit+=base*vec3(.32,.21,.085)*night;
 if(style==6.)lit=max(lit,base*mix(vec3(.96,.93,.86),vec3(1.18,1.08,.92),night));
 gl_FragColor=vec4(pow(max(lit,vec3(0)),vec3(2.2)),1.);
 #include <fog_fragment>
 #include <colorspace_fragment>
}`;
