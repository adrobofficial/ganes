import * as THREE from 'three';

// Playable arena is a square: this is its side length in world units.
export const WORLD_SIZE = 680;
export const HALF_WORLD = WORLD_SIZE * 0.5;

/**
 * Fast analytical terrain height at world (x, z).
 * Keeps the central spawn area gentle while creating rolling hills and valleys
 * ideal for high-speed swinging close to the ground.
 */
export function getTerrainHeight(x, z) {
  const distFromCenter = Math.hypot(x, z);
  const centerFlatten = Math.min(1, Math.max(0.15, (distFromCenter - 25) / 90));

  const h1 = Math.sin(x * 0.0085) * Math.cos(z * 0.0085) * 9.5;
  const h2 = Math.sin(x * 0.021 + 1.3) * Math.sin(z * 0.019 + 0.7) * 3.8;
  const h3 = Math.cos((x + z) * 0.043) * 1.1;

  return (h1 + h2 + h3) * centerFlatten;
}

/**
 * Approximate terrain surface normal at (x, z) using central differences.
 */
export function getTerrainNormal(x, z, target = new THREE.Vector3()) {
  const eps = 0.6;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  return target.set(hL - hR, 2 * eps, hD - hU).normalize();
}

/**
 * Creates the large outdoor terrain mesh with vertex-colored forest floor.
 */
export function createTerrain() {
  const segments = 220;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const cSoil = new THREE.Color('#9a4e36');
  const cRust = new THREE.Color('#c56a3e');
  const cRock = new THREE.Color('#6e5146');
  const cGrass = new THREE.Color('#3e7a3c');
  const cMoss = new THREE.Color('#2a5a36');
  const cClearing = new THREE.Color('#6d9350');
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const soil =
      Math.sin(x * 0.02 + 0.4) * Math.cos(z * 0.018 - 0.2) * 0.5 +
      Math.sin((x + z) * 0.045) * 0.25 +
      0.5;
    const veg =
      Math.sin(x * 0.011 + 2.1) * Math.cos(z * 0.013 + 0.6) * 0.5 +
      Math.cos((x - z) * 0.02) * 0.28 +
      0.5;

    tmpColor.copy(soil < 0.45 ? cSoil : cRust);
    if (soil < 0.28) tmpColor.lerp(cRock, (0.28 - soil) * 2.4);

    // Green patches: mossy clearings on the red soil, not a full grass carpet
    if (veg > 0.48) {
      const grassMix = Math.min(0.82, (veg - 0.48) * 2.1);
      tmpColor.lerp(veg > 0.72 ? cClearing : cGrass, grassMix);
      if (veg > 0.8) tmpColor.lerp(cMoss, (veg - 0.8) * 1.5);
    }

    if (y < -4.5) {
      tmpColor.lerp(cRock, Math.min(0.4, (-4.5 - y) * 0.07));
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  // Winter: the whole terrain can fade to snow, not just a patch near the
  // player, by lerping the stored base vertex colours toward white.
  const baseColors = colors.slice();
  const snowColor = new THREE.Color('#eef6ff');
  const snowTmp = new THREE.Color();
  geo.userData.setSnow = (amount) => {
    const a = Math.max(0, Math.min(1, amount));
    if (Math.abs(a - (geo.userData.snowShown ?? -1)) < 0.01) return;
    geo.userData.snowShown = a;
    for (let i = 0; i < baseColors.length; i += 3) {
      snowTmp
        .setRGB(baseColors[i], baseColors[i + 1], baseColors[i + 2])
        .lerp(snowColor, a * 0.9);
      colors[i] = snowTmp.r;
      colors[i + 1] = snowTmp.g;
      colors[i + 2] = snowTmp.b;
    }
    geo.attributes.color.needsUpdate = true;
  };

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'ForestTerrain';
  return mesh;
}
