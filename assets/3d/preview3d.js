import * as THREE from "../vendor/three.module.min.js";
import {GLTFLoader} from "./loaders/GLTFLoader.js";
import {DecalGeometry} from "./geometries/DecalGeometry.js";
import {uvToCanvasY} from "./uv-texture-coordinates.js";
const host=document.getElementById("threePreview"),canvas=document.getElementById("canvas"),fileInput=document.getElementById("modelFile"),colorInput=document.getElementById("garmentColor"),sizeInput=document.getElementById("printSize"),status=document.getElementById("threeStatus");
const materialSelect=document.getElementById("materialSelect");
const scene=new THREE.Scene();scene.background=new THREE.Color("#202a38");
const camera=new THREE.PerspectiveCamera(35,1,.01,1000),renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;host.replaceChildren(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff,0x697386,2));const key=new THREE.DirectionalLight(0xffffff,3);key.position.set(-3,5,5);scene.add(key);const fill=new THREE.DirectionalLight(0xc8d8ff,1.4);fill.position.set(4,1,3);scene.add(fill);
let root=null,meshes=[],materials=[],decals=[],garmentSurfaceMeshes=[],printTargets=[],lastModelBuffer=null,lastModelName="",target=new THREE.Vector3(),distance=4,yaw=-.25,pitch=.08,down=null,drag=false,lx=0,ly=0;
const ray=new THREE.Raycaster(),pointer=new THREE.Vector2();
const say=s=>{status.dataset.message=s;status.textContent=window.printStudioTranslate?window.printStudioTranslate(s):s};
window.addEventListener("printstudio:languagechange",()=>{if(status.dataset.message)status.textContent=window.printStudioTranslate?window.printStudioTranslate(status.dataset.message):status.dataset.message});
function resize(){let w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
function frame(){camera.position.set(target.x+distance*Math.sin(yaw)*Math.cos(pitch),target.y+distance*Math.sin(pitch),target.z+distance*Math.cos(yaw)*Math.cos(pitch));camera.lookAt(target);renderer.render(scene,camera);requestAnimationFrame(frame)}
function removePrints(showMessage=true){
  const textures=new Set();
  decals.forEach(d=>{
    scene.remove(d);
    d.geometry.dispose();
    if(d.material.map)textures.add(d.material.map);
    d.material.dispose();
  });
  textures.forEach(t=>t.dispose());
  const count=decals.length;
  decals=[];
  if(showMessage)say(count?"Se han eliminado "+count+" estampado(s). El modelo y el lienzo 2D se mantienen.":"No hay estampados que eliminar.");
}
function clear(){
  removePrints(false);
  garmentSurfaceMeshes.forEach(mesh=>{scene.remove(mesh);mesh.geometry?.dispose()});
  garmentSurfaceMeshes=[];printTargets=[];
  if(root){
    scene.remove(root);
    const geometries=new Set(),modelMaterials=new Set(),textures=new Set();
    root.traverse(o=>{
      if(!o.isMesh)return;
      if(o.geometry)geometries.add(o.geometry);
      (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{
        if(!m)return;
        modelMaterials.add(m);
        for(const key in m)if(m[key]?.isTexture)textures.add(m[key]);
      });
    });
    geometries.forEach(g=>g.dispose());
    modelMaterials.forEach(m=>m.dispose());
    textures.forEach(t=>t.dispose());
  }
  root=null;meshes=[];materials=[];
}
function fit(){
  if(!root)return;
  root.updateMatrixWorld(true);
  const b=new THREE.Box3().setFromObject(root),s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
  const max=Math.max(s.x,s.y,s.z)||1;
  yaw=-.25;pitch=.08;target.copy(c);distance=max*2.7;
  camera.near=Math.max(max/1000,.001);camera.far=Math.max(max*100,10);camera.updateProjectionMatrix();
}
function materialLabel(value){const raw=String(value||"Malla");return window.printStudioTranslateMaterial?window.printStudioTranslateMaterial(raw):raw;}
 function isolateMeshMaterials(){
  meshes.forEach(mesh=>{
   const source=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   const isolated=source.map(mat=>mat?mat.clone():mat);
   mesh.material=Array.isArray(mesh.material)?isolated:isolated[0];
  });
 }
 function populateMaterials(){
  materials=[];materialSelect.innerHTML="";
  const all=document.createElement("option");all.value="-1";all.textContent=materialLabel("Todos los materiales");materialSelect.appendChild(all);
  meshes.forEach(mesh=>{
   const list=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   list.forEach((mat,slot)=>{
    if(!mat)return;
    const entry={material:mat,meshName:mesh.name||"Malla",materialName:mat.name||("Material "+(slot+1)),mesh,slot};
    materials.push(entry);
    const op=document.createElement("option");op.value=String(materials.length-1);
    op.textContent=materialLabel(entry.meshName)+" · "+materialLabel(entry.materialName);
    op.title="GLB: "+entry.meshName+" · "+entry.materialName;
    materialSelect.appendChild(op);
   });
  });
  // Al cargar un GLB, aplicar el color a toda la prenda por defecto.
  // El usuario puede elegir una pieza concreta desde el desplegable.
  materialSelect.value="-1";
 }
window.addEventListener("printstudio:languagechange",()=>{if(root)populateMaterials()});
function selectedMaterialEntries(){const idx=Number(materialSelect.value);return idx<0?materials:materials[idx]?[materials[idx]]:[]}
function namedGarmentMeshes(){return meshes.filter(mesh=>/^cloth_(tshirt|t_shirt|shirt|hoodie|sweatshirt)$/i.test((mesh.name||"").trim()))}
function garmentMaterialEntries(){const garmentSet=new Set(namedGarmentMeshes());return materials.filter(entry=>garmentSet.has(entry.mesh))}
function syncMaterialColor(){const garmentEntries=garmentMaterialEntries(),entries=garmentEntries.length?garmentEntries:selectedMaterialEntries();const entry=entries.find(x=>x.material?.color);if(entry)colorInput.value=entry.material.userData?.printStudioGarmentColor||("#"+entry.material.color.getHexString())}
function syncMaterialControls(){const garmentEntries=garmentMaterialEntries();if(garmentEntries.length){colorInput.disabled=false;colorInput.title="El color se aplica solo a la malla de la prenda identificada; las demás partes del personaje permanecen intactas.";return false}const entries=selectedMaterialEntries();const texturedAtlas=Boolean(root&&materials.length===1&&entries.length===1&&entries[0].material?.map);const hasSafeMask=Boolean(entries[0]?.material?.userData?.printStudioTextileMask);colorInput.disabled=texturedAtlas&&!hasSafeMask;colorInput.title=colorInput.disabled?"No se ha podido identificar una zona textil segura en este GLB.":"El cambio se aplica al material o a la máscara textil detectada; piel y cabello permanecen protegidos.";return texturedAtlas&&!hasSafeMask}
function neutralizeGarmentTexture(entry){
 const material=entry.material,mesh=entry.mesh,sourceMap=material.userData.printStudioOriginalMap||(material.userData.printStudioOriginalMap=material.map);
 if(!sourceMap?.image||!mesh?.geometry?.attributes?.uv)return false;
 if(material.userData.printStudioNeutralMap){material.map=material.userData.printStudioNeutralMap;return true}
 const image=sourceMap.image,w=image.width||image.videoWidth,h=image.height||image.videoHeight;if(!w||!h)return false;
 const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
 const pixels=ctx.getImageData(0,0,w,h),data=pixels.data,uv=mesh.geometry.attributes.uv,index=mesh.geometry.index,position=mesh.geometry.attributes.position,faceCount=(index?index.count:position.count)/3;
 const mask=document.createElement("canvas");mask.width=w;mask.height=h;const mc=mask.getContext("2d");mc.fillStyle="#fff";
 const vertexAt=(face,corner)=>index?index.getX(face*3+corner):face*3+corner;
 for(let face=0;face<faceCount;face++){const a=vertexAt(face,0),b=vertexAt(face,1),c=vertexAt(face,2);mc.beginPath();mc.moveTo(uv.getX(a)*w,uvToCanvasY(uv.getY(a),h));mc.lineTo(uv.getX(b)*w,uvToCanvasY(uv.getY(b),h));mc.lineTo(uv.getX(c)*w,uvToCanvasY(uv.getY(c),h));mc.closePath();mc.fill()}
 const maskData=mc.getImageData(0,0,w,h).data;
 let luminanceSum=0,luminanceCount=0;
 for(let i=0;i<data.length;i+=4){if(maskData[i+3]===0)continue;const gray=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];luminanceSum+=gray;luminanceCount++}
 if(!luminanceCount)return false;
 const meanLuminance=luminanceSum/luminanceCount;
 // Neutralize the source hue and remap its low blue-texture brightness to a bright,
 // neutral textile value. The remaining variation preserves folds and fabric shading.
 for(let i=0;i<data.length;i+=4){
  if(maskData[i+3]===0)continue;
  const gray=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
  const shade=Math.max(.76,Math.min(1,(.98+(gray-meanLuminance)/180)));
  const value=Math.round(shade*255);
  data[i]=data[i+1]=data[i+2]=value;
 }
 ctx.putImageData(pixels,0,0);const neutral=sourceMap.clone();neutral.image=canvas;neutral.needsUpdate=true;neutral.colorSpace=THREE.SRGBColorSpace;material.userData.printStudioNeutralMap=neutral;material.map=neutral;material.needsUpdate=true;return true
}
function isTextilePixel(r,g,b){
 const hi=Math.max(r,g,b),lo=Math.min(r,g,b),sat=hi?((hi-lo)/hi):0,lum=.2126*r+.7152*g+.0722*b;
 return sat<.18&&lum>28&&lum<220;
}
function buildTextileSurface(sourceMesh,material){
 const sourceMap=material?.userData?.printStudioOriginalMap||material?.map;
 if(!sourceMap?.image)return null;
 const image=sourceMap.image,w=image.width||image.videoWidth,h=image.height||image.videoHeight;
 if(!w||!h)return null;
 const sampleCanvas=document.createElement("canvas");sampleCanvas.width=w;sampleCanvas.height=h;
 const sampleContext=sampleCanvas.getContext("2d",{willReadFrequently:true});sampleContext.drawImage(image,0,0,w,h);
 const pixels=sampleContext.getImageData(0,0,w,h).data,geometry=sourceMesh.geometry,pos=geometry.attributes.position,uv=geometry.attributes.uv,norm=geometry.attributes.normal;
 if(!pos||!uv)return null;
 const index=geometry.index,faceCount=(index?index.count:pos.count)/3,positions=[],normals=[],uvs=[],maskCanvas=document.createElement("canvas");maskCanvas.width=w;maskCanvas.height=h;const maskContext=maskCanvas.getContext("2d");maskContext.fillStyle="#fff";
 const vertexAt=(face,corner)=>index?index.getX(face*3+corner):face*3+corner;
 const sampleIsTextile=vertex=>{
  const u=uv.getX(vertex),v=uv.getY(vertex),x=Math.max(0,Math.min(w-1,Math.floor(u*w))),y=Math.max(0,Math.min(h-1,Math.floor(uvToCanvasY(v,h)))),p=(y*w+x)*4;
  return isTextilePixel(pixels[p],pixels[p+1],pixels[p+2]);
 };
 let selectedFaces=0;
 for(let face=0;face<faceCount;face++){
  const a=vertexAt(face,0),b=vertexAt(face,1),d=vertexAt(face,2);
  const ua=uv.getX(a),va=uv.getY(a),ub=uv.getX(b),vb=uv.getY(b),ud=uv.getX(d),vd=uv.getY(d);
  const allCornersTextile=sampleIsTextile(a)&&sampleIsTextile(b)&&sampleIsTextile(d);
  const centerU=(ua+ub+ud)/3,centerV=(va+vb+vd)/3,cx=Math.max(0,Math.min(w-1,Math.floor(centerU*w))),cy=Math.max(0,Math.min(h-1,Math.floor((1-centerV)*h))),cp=(cy*w+cx)*4;
  const centerTextile=isTextilePixel(pixels[cp],pixels[cp+1],pixels[cp+2]);
  // Conservative boundary rule: require all three UV corners and the triangle center to be textile.
  if(!allCornersTextile||!centerTextile)continue;
  selectedFaces++;
  maskContext.beginPath();maskContext.moveTo(ua*w,uvToCanvasY(va,h));maskContext.lineTo(ub*w,uvToCanvasY(vb,h));maskContext.lineTo(ud*w,uvToCanvasY(vd,h));maskContext.closePath();maskContext.fill();
  for(const vertex of [a,b,d]){
   positions.push(pos.getX(vertex),pos.getY(vertex),pos.getZ(vertex));
   if(norm)normals.push(norm.getX(vertex),norm.getY(vertex),norm.getZ(vertex));
   uvs.push(uv.getX(vertex),uv.getY(vertex));
  }
 }
 if(selectedFaces<500)return null;
 const garmentGeometry=new THREE.BufferGeometry();
 garmentGeometry.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
 if(normals.length)garmentGeometry.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));else garmentGeometry.computeVertexNormals();
 garmentGeometry.setAttribute("uv",new THREE.Float32BufferAttribute(uvs,2));
 garmentGeometry.computeBoundingSphere();
 const garmentMesh=new THREE.Mesh(garmentGeometry,material);garmentMesh.name=(sourceMesh.name||"model")+"_textile_surface";
 garmentMesh.matrixAutoUpdate=false;garmentMesh.matrix.copy(sourceMesh.matrix);garmentMesh.matrixWorld.copy(sourceMesh.matrixWorld);garmentMesh.frustumCulled=false;
 material.userData.printStudioTextileMask=maskContext.getImageData(0,0,w,h).data;
 return {mesh:garmentMesh,faceCount:selectedFaces};
}
function recolorTexturedGarment(material,hex){
 const sourceMap=material.userData.printStudioOriginalMap||(material.userData.printStudioOriginalMap=material.map);
 if(!sourceMap?.image){say("No se pudo acceder a la textura del modelo para recolorear la ropa.");return false}
 const image=sourceMap.image,w=image.width||image.videoWidth,h=image.height||image.videoHeight;
 if(!w||!h){say("La textura del modelo todavía no está disponible.");return false}
 const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
 const pixels=ctx.getImageData(0,0,w,h),data=pixels.data,mask=material.userData.printStudioTextileMask,target=new THREE.Color(hex);
 const tr=Math.round(target.r*255),tg=Math.round(target.g*255),tb=Math.round(target.b*255);
 let changed=0;
 for(let i=0;i<data.length;i+=4){
  const r=data[i],g=data[i+1],b=data[i+2],hi=Math.max(r,g,b),lum=.2126*r+.7152*g+.0722*b;
  // Recolorear exclusivamente dentro de los mismos triángulos UV aceptados para la superficie textil.
  if(mask&&mask[i/4]>0){
   const shade=Math.max(.24,Math.min(1.22,.34+(lum/255)*.88));
   data[i]=Math.min(255,tr*shade);data[i+1]=Math.min(255,tg*shade);data[i+2]=Math.min(255,tb*shade);changed++;
  }
 }
 if(!changed){say("No se detectaron zonas de tela recoloreables en la textura de este GLB.");return false}
 ctx.putImageData(pixels,0,0);
 const next=sourceMap.clone();next.image=canvas;next.needsUpdate=true;next.colorSpace=THREE.SRGBColorSpace;
 const previous=material.userData.printStudioGeneratedMap;
 material.map=next;material.userData.printStudioGeneratedMap=next;material.userData.printStudioGarmentColor=hex;material.needsUpdate=true;
 if(previous&&previous!==next)previous.dispose();
 say("Color de ropa aplicado mediante máscara de textura: "+Math.round(changed/(w*h)*100)+"% del atlas. Piel y cabello conservan su textura original.");
 return true;
}
function recolor(hex){if(!root)return;const garmentEntries=garmentMaterialEntries();if(garmentEntries.length){const c=new THREE.Color(hex);let applied=0;garmentEntries.forEach(entry=>{const m=entry.material;if(!m?.color)return;if(m.map&&!neutralizeGarmentTexture(entry))return;m.color.copy(c);m.userData.printStudioGarmentColor=hex;m.needsUpdate=true;applied++});if(applied)say("Color aplicado únicamente a la prenda: "+garmentEntries.map(entry=>entry.mesh.name).join(", ")+".");else say("No se pudo preparar la textura de la prenda para cambiar su color.");return}const entries=selectedMaterialEntries();const onlyOneTexturedMaterial=materials.length===1&&entries.length===1&&Boolean(entries[0].material?.map);if(onlyOneTexturedMaterial){if(!recolorTexturedGarment(entries[0].material,hex)){colorInput.disabled=true;return}colorInput.disabled=false;return}const c=new THREE.Color(hex);entries.forEach(entry=>{const m=entry.material;if(m.color){m.color.copy(c);m.needsUpdate=true}})}
function printArtwork(){return typeof window.createPrintTextureCanvas==="function"?window.createPrintTextureCanvas():canvas}
function tex(){let artwork=printArtwork(),t=new THREE.CanvasTexture(artwork);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=renderer.capabilities.getMaxAnisotropy();t.needsUpdate=true;return t}
function place(x,y){
 if(!root)return;
 root.updateMatrixWorld(true);
 const r=renderer.domElement.getBoundingClientRect();
 if(!r.width||!r.height)return;
 pointer.set((x-r.left)/r.width*2-1,-((y-r.top)/r.height*2-1));
 ray.setFromCamera(pointer,camera);
 if(!printTargets.length){say("Este modelo no tiene una zona textil identificable con suficiente seguridad para estampar.");return}
 const hits=ray.intersectObjects(printTargets,false);
 if(!hits.length){say("Haz clic sobre la superficie del producto.");return}
 const h=hits[0];
 if(!h.face){say("No se pudo determinar la superficie. Prueba otra zona del modelo.");return}
 if(!h.object.geometry.attributes.normal)h.object.geometry.computeVertexNormals();
 const n=h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize();
 const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),n);
 const e=new THREE.Euler().setFromQuaternion(q),baseSize=Number(sizeInput.value||.7),artwork=printArtwork(),v=baseSize*(Number(artwork.printScale)||1);
 try{
  const g=new DecalGeometry(h.object,h.point.clone().addScaledVector(n,.002),e,new THREE.Vector3(v,v*(artwork.height/artwork.width),Math.max(.04,v*.3)));
  if(!g.attributes.position||g.attributes.position.count===0){g.dispose();say("No se pudo proyectar en esa zona. Prueba una superficie más plana.");return}
  // Un solo estampado activo: un nuevo clic sustituye la posición anterior.
  // Así evitamos que los clics repetidos acumulen copias superpuestas.
  const hadPreviousPrint=decals.length>0;
  removePrints(false);
  const m=new THREE.MeshBasicMaterial({map:tex(),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4,side:THREE.DoubleSide});
  const d=new THREE.Mesh(g,m);scene.add(d);decals.push(d);
  say(hadPreviousPrint?"Estampado reposicionado: se sustituyó la colocación anterior.":"Estampado colocado con el arte transparente, sin el fondo del lienzo.");
 }catch(err){console.error(err);say("No se pudo proyectar en esa superficie. Prueba otra zona del modelo.")}
}
function update(){if(!decals.length){say("Primero carga un GLB y haz clic en la superficie para colocar el estampado.");return}const oldTextures=new Set();const t=tex();decals.forEach(d=>{if(d.material.map)oldTextures.add(d.material.map);d.material.map=t;d.material.needsUpdate=true});oldTextures.forEach(old=>{if(old!==t)old.dispose()});say("Estampado actualizado con el diseño transparente, sin fondo ni controles de selección.")}
function openLibraryDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open("PrintStudioModelLibrary",1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains("models"))db.createObjectStore("models",{keyPath:"id"})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function libraryRequest(mode,action,value){const db=await openLibraryDB();return new Promise((resolve,reject)=>{const tx=db.transaction("models",mode),store=tx.objectStore("models"),req=action==="all"?store.getAll():action==="put"?store.put(value):action==="delete"?store.delete(value):store.get(value);let result;req.onsuccess=()=>{result=req.result};req.onerror=()=>{try{tx.abort()}catch(_){}reject(req.error)};tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=()=>{db.close();reject(tx.error||new Error("Error de transacción IndexedDB"))};tx.onabort=()=>{db.close();reject(tx.error||new Error("Transacción cancelada"))}})}
function bytesToBase64(buffer){let binary="",bytes=new Uint8Array(buffer),chunk=0x8000;for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));return btoa(binary)}
function base64ToBytes(value){const binary=atob(value),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes.buffer}
async function refreshLibrary(){const host=document.getElementById("modelLibraryList");try{const models=await libraryRequest("readonly","all");host.replaceChildren();if(!models.length){host.textContent="Aún no hay modelos guardados.";return}models.sort((a,b)=>a.name.localeCompare(b.name)).forEach(model=>{const row=document.createElement("div");row.style.cssText="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:7px 0;border-bottom:1px solid #29364d";const title=document.createElement("span");title.style.flex="1";title.textContent=model.name+" · "+model.category;const load=document.createElement("button");load.className="btn";load.textContent="Usar modelo";load.title="Sustituye el modelo que está actualmente en el visor 3D";load.dataset.load=model.id;const del=document.createElement("button");del.className="btn";del.textContent="Eliminar";del.dataset.delete=model.id;row.append(title,load,del);host.append(row)})}catch(error){console.error(error);host.textContent="No se pudo acceder a la biblioteca local."}}
function loadGlbBuffer(buffer,name){say("Cargando modelo…");lastModelBuffer=buffer.slice(0);lastModelName=name;new GLTFLoader().parse(buffer.slice(0),"",g=>{clear();root=g.scene;scene.add(root);root.traverse(o=>{if(o.isMesh)meshes.push(o)});root.updateMatrixWorld(true);isolateMeshMaterials();populateMaterials();printTargets=[];garmentSurfaceMeshes=[];const namedGarments=meshes.filter(mesh=>/^cloth_(tshirt|t_shirt|shirt|hoodie|sweatshirt)$/i.test((mesh.name||"").trim()));if(namedGarments.length){printTargets=namedGarments;say("Prenda identificada por su malla independiente: "+namedGarments.map(mesh=>mesh.name).join(", ")+". El estampado quedará limitado a esa prenda.")}else if(materials.length===1&&materials[0].material?.map){meshes.forEach(mesh=>{const textile=buildTextileSurface(mesh,materials[0].material);if(textile){garmentSurfaceMeshes.push(textile.mesh);scene.add(textile.mesh);printTargets.push(textile.mesh)}})}else{printTargets=meshes.slice()}fit();syncMaterialColor();const colorBlocked=syncMaterialControls();if(materials.length===1&&materials[0].material?.map&&!printTargets.length){colorInput.disabled=true;say("Modelo cargado: "+name+". No se pudo identificar una zona textil segura en su textura; se bloquean el recoloreado y el estampado para no alterar piel, cabello o fondo.")}else say(colorBlocked?"Modelo cargado: "+name+". La textura comparte zonas; los controles de color quedan limitados para proteger las zonas ajenas a la prenda.":"Modelo cargado: "+name+". Arrastra para girar y haz clic en la tela para estampar.")},err=>{console.error(err);say("No se pudo leer el GLB o sus texturas.")})}
fileInput.addEventListener("change",e=>{const f=e.target.files[0];if(!f)return;if(!f.name.toLowerCase().endsWith(".glb")){say("Selecciona un archivo .GLB con texturas integradas.");return}const rd=new FileReader();rd.onload=()=>loadGlbBuffer(rd.result,f.name);rd.onerror=()=>say("No se pudo leer el GLB o sus texturas.");rd.readAsArrayBuffer(f)});
const saveLibraryButton=document.getElementById("saveModelToLibrary"),libraryStatus=document.getElementById("libraryStatus");
function setLibraryStatus(message){if(libraryStatus){libraryStatus.dataset.message=message;libraryStatus.textContent=window.printStudioTranslate?window.printStudioTranslate(message):message}}
window.addEventListener("printstudio:languagechange",()=>{if(libraryStatus?.dataset.message)setLibraryStatus(libraryStatus.dataset.message)});
saveLibraryButton.addEventListener("click",async()=>{
 if(!lastModelBuffer){setLibraryStatus("Carga primero un modelo GLB.");return}
 const name=(document.getElementById("libraryModelName").value||lastModelName.replace(/\.glb$/i,"")).trim();
 if(!name){setLibraryStatus("Escribe un nombre para el modelo.");document.getElementById("libraryModelName").focus();return}
 saveLibraryButton.disabled=true;saveLibraryButton.textContent=window.printStudioTranslate?window.printStudioTranslate("Guardando modelo…"):"Guardando modelo…";
 setLibraryStatus("Guardando modelo en la biblioteca…");
 try{
  const id=crypto.randomUUID?crypto.randomUUID():Date.now()+"-"+Math.random();
  await libraryRequest("readwrite","put",{id,name,category:document.getElementById("libraryCategory").value,fileName:lastModelName,buffer:lastModelBuffer.slice(0),savedAt:Date.now()});
  await refreshLibrary();
  setLibraryStatus("Modelo guardado en Mi biblioteca 3D.");
 }catch(error){console.error("PrintStudio library save failed:",error);setLibraryStatus("No se pudo guardar el modelo en la biblioteca local.");}
 finally{saveLibraryButton.disabled=false;saveLibraryButton.textContent=window.printStudioTranslate?window.printStudioTranslate("Guardar modelo cargado en biblioteca"):"Guardar modelo cargado en biblioteca"}
});
document.getElementById("modelLibraryList").addEventListener("click",async e=>{const id=e.target.dataset.load||e.target.dataset.delete;if(!id)return;try{if(e.target.dataset.delete){const model=await libraryRequest("readonly","get",id);if(!model)return;if(!confirm("¿Eliminar «"+model.name+"» de Mi biblioteca 3D? El archivo original de tu ordenador no se borra."))return;await libraryRequest("readwrite","delete",id);await refreshLibrary();say("Modelo eliminado de Mi biblioteca 3D.");return}const model=await libraryRequest("readonly","get",id);if(!model)return;if(root&&!confirm("Vas a sustituir el modelo que está ahora en el visor por «"+model.name+"». El diseño del lienzo y el archivo original no se borrarán. ¿Continuar?"))return;loadGlbBuffer(model.buffer,model.fileName||model.name+".glb")}catch(error){console.error(error);say("No se pudo recuperar el modelo de la biblioteca.")}});
document.getElementById("exportModelLibrary").addEventListener("click",async()=>{try{const models=await libraryRequest("readonly","all"),payload=models.map(m=>({id:m.id,name:m.name,category:m.category,fileName:m.fileName,savedAt:m.savedAt,glb:bytesToBase64(m.buffer)}));const blob=new Blob([JSON.stringify({format:"PrintStudio-3D-Library",version:1,models:payload})],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="PrintStudio-biblioteca-3D.json";a.click();URL.revokeObjectURL(url);say("Copia de seguridad de la biblioteca exportada.")}catch(error){console.error(error);say("No se pudo exportar la biblioteca.")}});
document.getElementById("importModelLibrary").addEventListener("change",async e=>{const file=e.target.files[0];if(!file)return;try{const data=JSON.parse(await file.text());if(data.format!=="PrintStudio-3D-Library"||!Array.isArray(data.models))throw new Error("Formato no válido");for(const m of data.models){if(!m.name||!m.glb)continue;await libraryRequest("readwrite","put",{id:m.id||String(Date.now()+Math.random()),name:m.name,category:m.category||"other",fileName:m.fileName||m.name+".glb",buffer:base64ToBytes(m.glb),savedAt:m.savedAt||Date.now()})}await refreshLibrary();say("Biblioteca 3D importada correctamente.")}catch(error){console.error(error);say("No se pudo importar la biblioteca. Comprueba el archivo JSON.")}finally{e.target.value=""}});
refreshLibrary();
colorInput.addEventListener("input",e=>recolor(e.target.value));materialSelect.addEventListener("change",()=>{syncMaterialColor();if(syncMaterialControls())say("Material seleccionado, pero no se puede recolorear por separado: este GLB usa una sola textura compartida. La edición por zonas UV aún está pendiente.");else say("Material seleccionado. Puedes cambiar su color.");});document.getElementById("updatePrintBtn").addEventListener("click",update);
document.getElementById("reset3d").addEventListener("click",()=>{if(root){fit();say("Vista restablecida. El modelo y los estampados se han conservado.")}else say("Carga primero un modelo GLB.")});
document.getElementById("clearPrintsBtn").addEventListener("click",()=>removePrints(true));
host.addEventListener("pointerdown",e=>{down={x:e.clientX,y:e.clientY,m:0};drag=true;lx=e.clientX;ly=e.clientY;host.setPointerCapture(e.pointerId)});
host.addEventListener("pointermove",e=>{if(!drag)return;let dx=e.clientX-lx,dy=e.clientY-ly;down.m+=Math.abs(dx)+Math.abs(dy);yaw-=dx*.008;pitch=Math.max(-1.35,Math.min(1.35,pitch+dy*.006));lx=e.clientX;ly=e.clientY});
host.addEventListener("pointerup",e=>{if(drag&&down&&down.m<7)place(e.clientX,e.clientY);drag=false;down=null});host.addEventListener("pointercancel",()=>{drag=false;down=null});
host.addEventListener("wheel",e=>{e.preventDefault();distance=Math.max(.15,Math.min(1000,distance*(e.deltaY>0?1.08:.92)))},{passive:false});
window.addEventListener("resize",resize);window.updatePrintStudio3D=update;resize();frame();say("Visor listo. Carga un modelo .GLB; no se utilizan maquetas geométricas ficticias.");