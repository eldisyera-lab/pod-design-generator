import * as THREE from "../vendor/three.module.min.js";

/**
 * DecalGeometry reads raw BufferGeometry positions. On a SkinnedMesh those
 * positions are still in bind pose, while raycasting/rendering use bone-deformed
 * vertices. Build a temporary static snapshot in the current pose so both
 * operations describe the same visible surface.
 *
 * The returned object owns its temporary geometry/material only when the source
 * is skinned. Static meshes are returned unchanged.
 */
export function createDecalSourceMesh(mesh) {
  if (!mesh?.geometry?.attributes?.position) {
    throw new Error("La malla no contiene vértices para proyectar el estampado.");
  }

  if (!mesh.isSkinnedMesh) {
    return { mesh, dispose() {} };
  }

  mesh.updateMatrixWorld(true);
  if (mesh.skeleton) mesh.skeleton.update();

  const geometry = mesh.geometry.clone();
  const sourcePositions = mesh.geometry.attributes.position;
  const deformedPositions = new Float32Array(sourcePositions.count * 3);
  const vertex = new THREE.Vector3();

  for (let i = 0; i < sourcePositions.count; i++) {
    mesh.getVertexPosition(i, vertex);
    const offset = i * 3;
    deformedPositions[offset] = vertex.x;
    deformedPositions[offset + 1] = vertex.y;
    deformedPositions[offset + 2] = vertex.z;
  }

  geometry.setAttribute("position", new THREE.BufferAttribute(deformedPositions, 3));
  // Recalculate normals from the deformed triangles; the bind-pose normals
  // would otherwise make the projected geometry disagree at bent surfaces.
  geometry.computeVertexNormals();

  const proxy = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  proxy.matrixAutoUpdate = false;
  proxy.matrix.copy(mesh.matrix);
  proxy.matrixWorld.copy(mesh.matrixWorld);
  proxy.matrixWorldNeedsUpdate = false;

  return {
    mesh: proxy,
    dispose() {
      geometry.dispose();
      proxy.material.dispose();
    }
  };
}
