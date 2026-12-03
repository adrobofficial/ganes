import * as THREE from 'three';
import { getTerrainHeight, HALF_WORLD } from './terrain.js';

// The dome hugs the playable arena: just past the far corners of the square,
// so shrinking the world also shrinks its enclosing shell.
const DOME_RADIUS = Math.round(HALF_WORLD * Math.SQRT2 + 140);

function marsDuneHeight(x, z) {
  return (
    Math.sin(x * 0.00105) * Math.cos(z * 0.00125) * 42 +
    Math.sin(x * 0.0031 + 1.7) * Math.cos(z * 0.0024) * 14 +
    Math.cos((x + z) * 0.0018) * 8 -
    4
  );
}

function makeSkyTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const g = canvas.getContext('2d');

  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#ffd7b0');
  sky.addColorStop(0.28, '#f6a27a');
  sky.addColorStop(0.52, '#e57a62');
  sky.addColorStop(0.74, '#d26458');
  sky.addColorStop(1, '#8d4038');
  g.fillStyle = sky;
  g.fillRect(0, 0, 1024, 512);

  // Soft sun glow in the upper sky
  const glow = g.createRadialGradient(690, 118, 8, 690, 118, 150);
  glow.addColorStop(0, 'rgba(255, 246, 214, 0.95)');
  glow.addColorStop(0.25, 'rgba(255, 196, 140, 0.55)');
  glow.addColorStop(1, 'rgba(255, 160, 110, 0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 1024, 512);

  g.fillStyle = 'rgba(255, 236, 196, 0.18)';
  g.beginPath();
  g.ellipse(240, 150, 90, 18, 0.2, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(430, 190, 70, 12, -0.3, 0, Math.PI * 2);
  g.fill();

  // Distant pale moon
  g.fillStyle = 'rgba(255, 228, 206, 0.72)';
  g.beginPath();
  g.arc(180, 86, 14, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

function makeExterior() {
  const size = 9800;
  const seg = 72;
  // The rim of the arena follows the forest itself: the ground stays tucked
  // under the plateau and the dunes only start just past its edge, so the
  // smaller play area does not sit in a huge empty ring.
  const rimSink = HALF_WORLD - 10;
  const rimBlendStart = HALF_WORLD + 40;
  const rimBlendEnd = HALF_WORLD + 150;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const rust = new THREE.Color('#c4623c');
  const sand = new THREE.Color('#e08a52');
  const rock = new THREE.Color('#7a4638');
  const deep = new THREE.Color('#6a3028');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x, z);
    const forestY = getTerrainHeight(x, z);
    const dune = marsDuneHeight(x, z);
    const blend = THREE.MathUtils.smoothstep(dist, rimBlendStart, rimBlendEnd);
    const y = THREE.MathUtils.lerp(forestY - 1.2, dune, blend);
    pos.setY(i, dist < rimSink ? -80 : y);

    const n = Math.sin(x * 0.004) * Math.cos(z * 0.0037) * 0.5 + 0.5;
    tmp.copy(rust);
    if (n > 0.62) tmp.lerp(sand, (n - 0.62) * 2);
    else if (n < 0.32) tmp.lerp(rock, (0.32 - n) * 2.2);
    if (y < -8) tmp.lerp(deep, 0.45);
    // Fade distant dunes slightly darker for depth
    const far = THREE.MathUtils.clamp((dist - 1800) / 4200, 0, 0.35);
    tmp.lerp(deep, far);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
    })
  );
  mesh.receiveShadow = false;
  mesh.name = 'MarsExterior';
  return mesh;
}

function makeMountains() {
  const geo = new THREE.ConeGeometry(210, 560, 6);
  geo.translate(0, 180, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: '#a35640',
    roughness: 0.94,
    metalness: 0.03,
  });
  const count = 22;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + 0.15;
    const dist = 3400 + (i % 3) * 520;
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist;
    const h = 0.7 + (i % 5) * 0.18;
    dummy.position.set(x, marsDuneHeight(x, z) - 40, z);
    dummy.scale.set(0.8 + (i % 4) * 0.35, h, 0.8 + (i % 4) * 0.35);
    dummy.rotation.y = ang;
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'MarsMountains';
  return mesh;
}

function makeExteriorRocks() {
  const geo = new THREE.DodecahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: '#8a4d3c',
    roughness: 0.9,
    metalness: 0.04,
  });
  const count = 90;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const ang = (i * 2.399) % (Math.PI * 2);
    const dist = 1500 + (i % 12) * 180;
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist;
    const s = 6 + (i % 7) * 4;
    dummy.position.set(x, marsDuneHeight(x, z) + s * 0.25, z);
    dummy.scale.set(s, s * (0.45 + (i % 3) * 0.15), s * 0.85);
    dummy.rotation.set(i, ang, i * 0.3);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'MarsRocks';
  return mesh;
}

/**
 * Visual-only Mars biodome. No colliders: swinging, monsters and planting ignore it.
 */
export function createMarsBiodome(scene, renderer) {
  const group = new THREE.Group();
  group.name = 'MarsBiodome';

  const skyTex = makeSkyTexture();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(7600, 32, 20),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  sky.frustumCulled = false;
  sky.renderOrder = -2;
  sky.name = 'MarsSky';
  group.add(sky);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(skyTex).texture;
  pmrem.dispose();
  scene.environment = env;

  group.add(makeExterior());
  group.add(makeMountains());
  group.add(makeExteriorRocks());

  const sunDir = new THREE.Vector3(120, 78, 36).normalize();
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(90, 16, 12),
    new THREE.MeshBasicMaterial({ color: '#fff3cf', fog: false })
  );
  sun.position.copy(sunDir).multiplyScalar(5200);
  sun.name = 'MarsSun';
  group.add(sun);

  const glass = new THREE.Mesh(
    new THREE.SphereGeometry(DOME_RADIUS, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.53),
    new THREE.MeshStandardMaterial({
      color: '#e7f4ff',
      transparent: true,
      opacity: 0.07,
      roughness: 0.05,
      metalness: 0.12,
      envMapIntensity: 0.7,
      side: THREE.BackSide,
      depthWrite: false,
    })
  );
  glass.renderOrder = 2;
  glass.castShadow = false;
  glass.receiveShadow = false;
  glass.name = 'DomeGlass';
  group.add(glass);

  const ribs = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(DOME_RADIUS + 6, 1)),
    new THREE.LineBasicMaterial({
      color: '#d5e4ee',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  ribs.renderOrder = 3;
  ribs.name = 'DomeRibs';
  group.add(ribs);

  const metal = new THREE.MeshStandardMaterial({
    color: '#d5dee6',
    metalness: 0.86,
    roughness: 0.28,
    envMapIntensity: 1.05,
    emissive: '#ffb07a',
    emissiveIntensity: 0.12,
  });

  const ringHeights = [18, DOME_RADIUS * 0.34, DOME_RADIUS * 0.6];
  for (let i = 0; i < ringHeights.length; i++) {
    const h = ringHeights[i];
    const ringR = Math.sqrt(Math.max(40, DOME_RADIUS * DOME_RADIUS - h * h));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, i === 0 ? 4.2 : 2.4, 8, 72), metal);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = h;
    ring.castShadow = false;
    ring.receiveShadow = false;
    group.add(ring);
  }

  const pylonGeo = new THREE.CylinderGeometry(3.2, 4.4, 46, 6);
  const pylonCount = 14;
  for (let i = 0; i < pylonCount; i++) {
    const ang = (i / pylonCount) * Math.PI * 2;
    const r = DOME_RADIUS - 18;
    const pylon = new THREE.Mesh(pylonGeo, metal);
    pylon.position.set(Math.cos(ang) * r, 16, Math.sin(ang) * r);
    pylon.castShadow = false;
    group.add(pylon);
  }

  scene.add(group);
  return group;
}
