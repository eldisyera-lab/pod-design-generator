import * as THREE from "../vendor/three.module.min.js";
import { GLTFLoader } from "./loaders/GLTFLoader.js";
import { DecalGeometry } from "./geometries/DecalGeometry.js";
import { createDecalSourceMesh } from "./skinned-decal-source.js";

/*
 * PrintStudio Avatar Viewer
 * Dedicated adapter for the clean male avatar GLB:
 *   mesh: Cloth_tshirt
 *   material: Cloth_tshirt
 *   body anchor: Body
 *
 * Deliberately has NO generic garment-name detection, no texture-color fallback,
 * and no "stamp every mesh" fallback. Unknown models are rejected safely.
 */
const host = document.getElementById("threePreview");
const fileInput = document.getElementById("modelFile");
const colorInput = document.getElementById("garmentColor");
const sizeInput = document.getElementById("printSize");
const status = document.getElementById("threeStatus");
const materialSelect = document.getElementById("materialSelect");
const saveButton = document.getElementById("saveModelToLibrary");
const libraryStatus = document.getElementById("libraryStatus");
const libraryList = document.getElementById("modelLibraryList");

const scene = new THREE.Scene();
scene.background = new THREE.Color("#202a38");
const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
host.replaceChildren(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xffffff, 0x697386, 2));
const keyLight = new THREE.DirectionalLight(0xffffff, 3);
keyLight.position.set(-3, 5, 5);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xc8d8ff, 1.4);
fillLight.position.set(4, 1, 3);
scene.add(fillLight);

let root = null;
let garment = null;
let garmentMaterial = null;
let originalMap = null;
let neutralMap = null;
let decals = [];
let lastBuffer = null;
let lastName = "";
let target = new THREE.Vector3();
let distance = 4;
let yaw = -0.25;
let pitch = 0.08;
let pointerDown = null;
let dragging = false;
let lastX = 0;
let lastY = 0;
let activeAdapter = null;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const say = message => {
  status.dataset.message = message;
  status.textContent = window.printStudioTranslate ? window.printStudioTranslate(message) : message;
};
const librarySay = message => {
  if (!libraryStatus) return;
  libraryStatus.dataset.message = message;
  libraryStatus.textContent = window.printStudioTranslate ? window.printStudioTranslate(message) : message;
};

function resize() {
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
function renderLoop() {
  camera.position.set(
    target.x + distance * Math.sin(yaw) * Math.cos(pitch),
    target.y + distance * Math.sin(pitch),
    target.z + distance * Math.cos(yaw) * Math.cos(pitch)
  );
  camera.lookAt(target);
  renderer.render(scene, camera);
  requestAnimationFrame(renderLoop);
}
function fitModel() {
  if (!root) return;
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  const size = bounds.getSize(new THREE.Vector3());
  target.copy(bounds.getCenter(new THREE.Vector3()));
  const maxDimension = Math.max(size.x, size.y, size.z) || 1;
  distance = maxDimension * 2.7;
  yaw = -0.25;
  pitch = 0.08;
  camera.near = Math.max(maxDimension / 1000, 0.001);
  camera.far = Math.max(maxDimension * 100, 10);
  camera.updateProjectionMatrix();
}
function disposePrints() {
  for (const decal of decals) {
    scene.remove(decal);
    decal.geometry.dispose();
    decal.material.map?.dispose();
    decal.material.dispose();
  }
  decals = [];
}
function clearModel() {
  disposePrints();
  if (root) {
    scene.remove(root);
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    root.traverse(object => {
      if (!object.isMesh) return;
      if (object.geometry) geometries.add(object.geometry);
      for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
        if (!material) continue;
        materials.add(material);
        for (const key of Object.keys(material)) {
          if (material[key]?.isTexture) textures.add(material[key]);
        }
      }
    });
    geometries.forEach(item => item.dispose());
    materials.forEach(item => item.dispose());
    textures.forEach(item => item.dispose());
  }
  root = null;
  garment = null;
  garmentMaterial = null;
  originalMap = null;
  neutralMap = null;
  activeAdapter = null;
  materialSelect.replaceChildren(new Option("Modelo sin cargar", "-1"));
  colorInput.disabled = true;
}

function resolveAvatarAdapter(sceneRoot) {
  const allMeshes = [];
  sceneRoot.traverse(object => { if (object.isMesh) allMeshes.push(object); });
  const bodyMeshes = allMeshes.filter(mesh => mesh.name === "Body");
  const garmentMeshes = allMeshes.filter(mesh => mesh.name === "Cloth_tshirt");
  if (bodyMeshes.length !== 1 || garmentMeshes.length !== 1) {
    return { ok: false, reason: "Este archivo no coincide con el modelo masculino seleccionado: se necesita una malla Body y una única malla Cloth_tshirt." };
  }
  const candidate = garmentMeshes[0];
  const materialSlots = Array.isArray(candidate.material) ? candidate.material : [candidate.material];
  if (materialSlots.length !== 1 || !materialSlots[0]) {
    return { ok: false, reason: "La camiseta de este GLB no tiene la estructura de material prevista. No se aplicará ninguna edición automática." };
  }
  const material = materialSlots[0];
  if (material.name !== "Cloth_tshirt") {
    return { ok: false, reason: "El material de Cloth_tshirt no coincide con el perfil validado. Se bloquean color y estampado por seguridad." };
  }
  if (!candidate.geometry?.attributes?.uv || !candidate.geometry?.attributes?.position) {
    return { ok: false, reason: "La malla de la camiseta no contiene coordenadas UV y no puede recibir estampados con seguridad." };
  }
  if (!material.map?.image) {
    return { ok: false, reason: "No se encontró la textura integrada de la camiseta. No se modificarán otras partes del personaje." };
  }
  return {
    ok: true,
    id: "male-avatar-clean-tshirt-v1",
    garment: candidate,
    material,
    body: bodyMeshes[0],
    allMeshes
  };
}

function buildGarmentUvMask(mesh, width, height) {
  const uv = mesh.geometry.attributes.uv;
  const index = mesh.geometry.index;
  const position = mesh.geometry.attributes.position;
  const faceCount = (index ? index.count : position.count) / 3;
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = width;
  maskCanvas.height = height;
  const context = maskCanvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#fff";
  const vertexAt = (face, corner) => index ? index.getX(face * 3 + corner) : face * 3 + corner;
  for (let face = 0; face < faceCount; face++) {
    const a = vertexAt(face, 0);
    const b = vertexAt(face, 1);
    const c = vertexAt(face, 2);
    // GLTFLoader textures use the glTF UV convention. Canvas rows run top-down.
    context.beginPath();
    context.moveTo(uv.getX(a) * width, (1 - uv.getY(a)) * height);
    context.lineTo(uv.getX(b) * width, (1 - uv.getY(b)) * height);
    context.lineTo(uv.getX(c) * width, (1 - uv.getY(c)) * height);
    context.closePath();
    context.fill();
  }
  return { canvas: maskCanvas, data: context.getImageData(0, 0, width, height).data };
}

function createNeutralGarmentMap(adapter) {
  const source = adapter.material.map;
  const image = source.image;
  const width = image.width || image.videoWidth;
  const height = image.height || image.videoHeight;
  if (!width || !height) throw new Error("La textura de la camiseta no tiene dimensiones válidas.");
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = width;
  sourceCanvas.height = height;
  const context = sourceCanvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  const mask = buildGarmentUvMask(adapter.garment, width, height).data;
  const data = pixels.data;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!mask[i + 3]) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    count++;
  }
  if (!count) throw new Error("No se pudo construir una máscara UV para la camiseta.");
  const average = sum / count;
  for (let i = 0; i < data.length; i += 4) {
    if (!mask[i + 3]) continue;
    const luminance = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    const shade = Math.max(0.72, Math.min(1, 0.96 + (luminance - average) / 190));
    const value = Math.round(shade * 255);
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }
  context.putImageData(pixels, 0, 0);
  const texture = source.clone();
  texture.image = sourceCanvas;
  texture.needsUpdate = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  return texture;
}

function applyGarmentColor(hex) {
  if (!activeAdapter || !garmentMaterial || !neutralMap) return;
  garmentMaterial.map = neutralMap;
  garmentMaterial.color.set(hex);
  garmentMaterial.userData.printStudioGarmentColor = hex;
  garmentMaterial.needsUpdate = true;
  say("Color aplicado únicamente a Cloth_tshirt. El cuerpo y las demás prendas conservan sus materiales originales.");
}

function getEditorArtworkCanvas() {
  // The editor exports a cropped transparent canvas containing artwork only.
  // Never project an empty 1x1 placeholder onto the garment.
  if (typeof window.createPrintTextureCanvas !== "function") {
    throw new Error("El editor 2D todavía no ha preparado el diseño para impresión.");
  }
  const artwork = window.createPrintTextureCanvas();
  if (!artwork || !artwork.width || !artwork.height || (artwork.width === 1 && artwork.height === 1)) {
    throw new Error("El lienzo 2D no contiene ningún elemento para estampar.");
  }
  const context = artwork.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No se pudo leer el diseño transparente del lienzo 2D.");
  const pixels = context.getImageData(0, 0, artwork.width, artwork.height).data;
  let visiblePixel = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] > 0) { visiblePixel = true; break; }
  }
  if (!visiblePixel) throw new Error("El diseño está completamente transparente y no se puede estampar.");
  return artwork;
}
function artworkTexture() {
  const texture = new THREE.CanvasTexture(getEditorArtworkCanvas());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return texture;
}
function placeArtwork(clientX, clientY) {
  if (!activeAdapter || !garment) {
    say("Carga primero el modelo masculino compatible.");
    return;
  }
  root.updateMatrixWorld(true);
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(garment, false);
  if (!hits.length) {
    say("Haz clic directamente sobre la camiseta. El cuerpo y las demás prendas no aceptan estampados.");
    return;
  }
  const hit = hits[0];
  if (!hit.face) {
    say("No se pudo determinar la superficie de la camiseta.");
    return;
  }
  const artwork = getEditorArtworkCanvas();
  const width = Number(sizeInput.value || 0.7) * (Number(artwork.printScale) || 1);
  const height = width * (artwork.height / artwork.width);
  let projectionSource = null;
  try {
    // DecalGeometry reads raw BufferGeometry positions. Snapshot the current
    // bone-deformed pose so its projector matches the visible skinned shirt.
    projectionSource = createDecalSourceMesh(garment);
    const projectionMesh = projectionSource.mesh;
    const faceIndex = hit.faceIndex;
    if (faceIndex === undefined || faceIndex === null) {
      throw new Error("No se pudo identificar el triángulo de la camiseta.");
    }
    const position = projectionMesh.geometry.attributes.position;
    const index = projectionMesh.geometry.index;
    const vertexAt = corner => index
      ? index.getX(faceIndex * 3 + corner)
      : faceIndex * 3 + corner;
    const a = new THREE.Vector3().fromBufferAttribute(position, vertexAt(0));
    const b = new THREE.Vector3().fromBufferAttribute(position, vertexAt(1));
    const c = new THREE.Vector3().fromBufferAttribute(position, vertexAt(2));
    const normal = new THREE.Vector3().subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a))
      .normalize()
      .transformDirection(projectionMesh.matrixWorld)
      .normalize();
    if (!Number.isFinite(normal.x + normal.y + normal.z) || normal.lengthSq() < 0.5) {
      throw new Error("No se pudo calcular la normal de la superficie deformada.");
    }
    const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    const euler = new THREE.Euler().setFromQuaternion(orientation);
    const geometry = new DecalGeometry(
      projectionMesh,
      hit.point.clone().addScaledVector(normal, 0.002),
      euler,
      new THREE.Vector3(width, height, Math.max(0.025, width * 0.18))
    );
    if (!geometry.attributes.position || geometry.attributes.position.count === 0) {
      geometry.dispose();
      say("No se pudo proyectar el diseño en esa zona de la camiseta. Prueba otra posición.");
      return;
    }
    const hadPrint = decals.length > 0;
    disposePrints();
    const material = new THREE.MeshBasicMaterial({
      map: artworkTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      side: THREE.DoubleSide
    });
    const decal = new THREE.Mesh(geometry, material);
    scene.add(decal);
    decals.push(decal);
    say(hadPrint ? "Estampado reposicionado en la camiseta." : "Estampado colocado exclusivamente sobre Cloth_tshirt.");
  } catch (error) {
    console.error(error);
    say("No se pudo proyectar el diseño sobre la camiseta.");
  } finally {
    projectionSource?.dispose();
  }
}
function refreshArtworkTexture() {
  if (!decals.length) return false;
  const artwork = getEditorArtworkCanvas();
  for (const decal of decals) {
    if (!decal.material.map) {
      decal.material.map = artworkTexture();
    } else {
      // Reuse the GPU texture object while refreshing its transparent canvas source.
      decal.material.map.image = artwork;
      decal.material.map.needsUpdate = true;
    }
    decal.material.needsUpdate = true;
  }
  return true;
}
function updateArtwork() {
  if (!decals.length) {
    say("Coloca primero el estampado haciendo clic sobre la camiseta.");
    return;
  }
  try {
    refreshArtworkTexture();
    say("Estampado actualizado desde el lienzo 2D.");
  } catch (error) {
    console.error(error);
    say("No se pudo actualizar el estampado desde el lienzo 2D.");
  }
}

function loadGlbBuffer(buffer, name) {
  say("Comprobando la estructura del modelo masculino…");
  const copy = buffer.slice(0);
  new GLTFLoader().parse(copy, "", gltf => {
    const candidateRoot = gltf.scene;
    const adapter = resolveAvatarAdapter(candidateRoot);
    if (!adapter.ok) {
      // Do not replace a currently working model with an unsupported GLB.
      candidateRoot.traverse(object => {
        if (object.isMesh) {
          object.geometry?.dispose();
          for (const material of (Array.isArray(object.material) ? object.material : [object.material])) material?.dispose();
        }
      });
      say(adapter.reason);
      return;
    }
    clearModel();
    root = candidateRoot;
    scene.add(root);
    root.traverse(object => {
      if (!object.isMesh) return;
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
      const cloned = sourceMaterials.map(material => material ? material.clone() : material);
      object.material = Array.isArray(object.material) ? cloned : cloned[0];
    });
    // Resolve again after material isolation so the adapter points to the live material instance.
    const liveAdapter = resolveAvatarAdapter(root);
    if (!liveAdapter.ok) {
      clearModel();
      say("No se pudo preparar el perfil de camiseta para este GLB.");
      return;
    }
    activeAdapter = liveAdapter;
    garment = liveAdapter.garment;
    garmentMaterial = liveAdapter.material;
    originalMap = garmentMaterial.map;
    try {
      neutralMap = createNeutralGarmentMap(liveAdapter);
    } catch (error) {
      console.error(error);
      clearModel();
      say("No se pudo preparar la textura UV de la camiseta. El modelo no se ha activado.");
      return;
    }
    lastBuffer = buffer.slice(0);
    lastName = name;
    materialSelect.replaceChildren(new Option("Camiseta · Cloth_tshirt", "0"));
    materialSelect.value = "0";
    colorInput.disabled = false;
    colorInput.value = "#ffffff";
    garmentMaterial.map = neutralMap;
    garmentMaterial.color.set("#ffffff");
    garmentMaterial.needsUpdate = true;
    fitModel();
    say("Modelo masculino reconocido. La edición y los estampados están limitados a Cloth_tshirt; Body y el resto del personaje quedan protegidos.");
  }, error => {
    console.error(error);
    say("No se pudo leer el GLB o sus texturas integradas.");
  });
}

fileInput.addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".glb")) {
    say("Selecciona el archivo GLB del modelo masculino limpio.");
    fileInput.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => loadGlbBuffer(reader.result, file.name);
  reader.onerror = () => say("No se pudo leer el archivo GLB.");
  reader.readAsArrayBuffer(file);
});

colorInput.addEventListener("input", event => applyGarmentColor(event.target.value));
materialSelect.addEventListener("change", () => {
  if (activeAdapter) {
    materialSelect.value = "0";
    say("Este perfil tiene una única zona editable: la camiseta Cloth_tshirt.");
  }
});
document.getElementById("updatePrintBtn").addEventListener("click", updateArtwork);
window.addEventListener("printstudio:designchange", () => {
  if (!decals.length) return;
  try { refreshArtworkTexture(); }
  catch (error) { console.error("No se pudo refrescar el diseño 2D en el visor 3D.", error); }
});
document.getElementById("reset3d").addEventListener("click", () => {
  if (!root) return say("Carga primero el modelo masculino.");
  fitModel();
  say("Vista restablecida. El modelo y el estampado se conservan.");
});
document.getElementById("clearPrintsBtn").addEventListener("click", () => {
  const count = decals.length;
  disposePrints();
  say(count ? "Estampado eliminado. El modelo y el lienzo 2D se mantienen." : "No hay estampados que eliminar.");
});

host.addEventListener("pointerdown", event => {
  pointerDown = { x: event.clientX, y: event.clientY, movement: 0 };
  dragging = true;
  lastX = event.clientX;
  lastY = event.clientY;
  host.setPointerCapture(event.pointerId);
});
host.addEventListener("pointermove", event => {
  if (!dragging || !pointerDown) return;
  const dx = event.clientX - lastX;
  const dy = event.clientY - lastY;
  pointerDown.movement += Math.abs(dx) + Math.abs(dy);
  yaw -= dx * 0.008;
  pitch = Math.max(-1.35, Math.min(1.35, pitch + dy * 0.006));
  lastX = event.clientX;
  lastY = event.clientY;
});
host.addEventListener("pointerup", event => {
  if (dragging && pointerDown && pointerDown.movement < 7) placeArtwork(event.clientX, event.clientY);
  dragging = false;
  pointerDown = null;
});
host.addEventListener("pointercancel", () => { dragging = false; pointerDown = null; });
host.addEventListener("wheel", event => {
  event.preventDefault();
  distance = Math.max(0.15, Math.min(1000, distance * (event.deltaY > 0 ? 1.08 : 0.92)));
}, { passive: false });

// Keep the existing local model library available, but all loaded models pass through
// the strict avatar adapter above before becoming active.
function openLibraryDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("PrintStudioModelLibrary", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("models")) request.result.createObjectStore("models", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function libraryAction(action, value) {
  const db = await openLibraryDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("models", action === "all" || action === "get" ? "readonly" : "readwrite");
    const store = transaction.objectStore("models");
    const request = action === "all" ? store.getAll() : action === "put" ? store.put(value) : action === "delete" ? store.delete(value) : store.get(value);
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => { db.close(); resolve(result); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}
async function refreshLibrary() {
  if (!libraryList) return;
  try {
    const models = await libraryAction("all");
    libraryList.replaceChildren();
    if (!models.length) {
      libraryList.textContent = "Todavía no hay modelos guardados.";
      return;
    }
    for (const model of models) {
      const row = document.createElement("div");
      row.className = "library-model-row";
      const title = document.createElement("span");
      title.textContent = model.name + " · " + model.fileName;
      const load = document.createElement("button");
      load.type = "button";
      load.className = "btn";
      load.textContent = "Usar modelo";
      load.addEventListener("click", () => loadGlbBuffer(model.buffer, model.fileName || model.name + ".glb"));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn";
      remove.textContent = "Eliminar";
      remove.addEventListener("click", async () => {
        if (!confirm("¿Eliminar este modelo de la biblioteca local?")) return;
        await libraryAction("delete", model.id);
        refreshLibrary();
      });
      row.append(title, load, remove);
      libraryList.append(row);
    }
  } catch (error) {
    console.error(error);
    libraryList.textContent = "No se pudo abrir la biblioteca local.";
  }
}
saveButton?.addEventListener("click", async () => {
  if (!lastBuffer) return librarySay("Carga primero el modelo masculino compatible.");
  const name = (document.getElementById("libraryModelName").value || lastName.replace(/\.glb$/i, "")).trim();
  if (!name) return librarySay("Escribe un nombre para el modelo.");
  saveButton.disabled = true;
  try {
    const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    await libraryAction("put", {
      id,
      name,
      category: document.getElementById("libraryCategory").value,
      fileName: lastName,
      buffer: lastBuffer.slice(0),
      savedAt: Date.now()
    });
    await refreshLibrary();
    librarySay("Modelo masculino guardado en Mi biblioteca 3D.");
  } catch (error) {
    console.error(error);
    librarySay("No se pudo guardar el modelo en la biblioteca local.");
  } finally {
    saveButton.disabled = false;
  }
});
refreshLibrary();

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}
document.getElementById("exportModelLibrary")?.addEventListener("click", async () => {
  try {
    const models = await libraryAction("all");
    const payload = models.map(model => ({
      id: model.id, name: model.name, category: model.category,
      fileName: model.fileName, savedAt: model.savedAt,
      glb: bytesToBase64(model.buffer)
    }));
    const blob = new Blob([JSON.stringify({ format: "PrintStudio-3D-Library", version: 1, models: payload })], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "PrintStudio-biblioteca-3D.json";
    anchor.click();
    URL.revokeObjectURL(url);
    librarySay("Copia de seguridad de la biblioteca exportada.");
  } catch (error) {
    console.error(error);
    librarySay("No se pudo exportar la biblioteca.");
  }
});
document.getElementById("importModelLibrary")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== "PrintStudio-3D-Library" || !Array.isArray(data.models)) {
      throw new Error("Formato de biblioteca no válido.");
    }
    for (const model of data.models) {
      if (!model.name || !model.glb) continue;
      await libraryAction("put", {
        id: model.id || String(Date.now() + Math.random()),
        name: model.name,
        category: model.category || "other",
        fileName: model.fileName || model.name + ".glb",
        buffer: base64ToBytes(model.glb),
        savedAt: model.savedAt || Date.now()
      });
    }
    await refreshLibrary();
    librarySay("Biblioteca 3D importada. Los modelos se validan al cargarlos.");
  } catch (error) {
    console.error(error);
    librarySay("No se pudo importar la biblioteca. Comprueba el archivo JSON.");
  } finally {
    event.target.value = "";
  }
});

window.addEventListener("resize", resize);
window.addEventListener("printstudio:languagechange", () => {
  if (status.dataset.message) say(status.dataset.message);
  if (libraryStatus?.dataset.message) librarySay(libraryStatus.dataset.message);
});
const resizeObserver = new ResizeObserver(resize);
resizeObserver.observe(host);
resize();
renderLoop();
colorInput.disabled = true;
say("Visor específico del modelo masculino listo. Carga el GLB limpio para comenzar.");
