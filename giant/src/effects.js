import * as THREE from 'three';

export class SpeedEffects {
  constructor(scene, canvas2d) {
    this.canvas = canvas2d;
    this.ctx = canvas2d.getContext('2d');
    this.lines = [];
    this.lineCount = 48;

    for (let i = 0; i < this.lineCount; i++) {
      this.lines.push({
        angle: (i / this.lineCount) * Math.PI * 2 + Math.random() * 0.12,
        inner: 0.34 + Math.random() * 0.2,
        length: 0.14 + Math.random() * 0.24,
        speed: 1.5 + Math.random() * 2.5,
        phase: Math.random(),
        width: 1 + Math.random() * 1.8,
      });
    }

    // 3D ambient wind motes around the player to amplify speed perception
    const particleCount = 260;
    const positions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 90;
      positions[i * 3 + 1] = Math.random() * 45;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xeaffea,
      size: 0.24,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    this.windPoints = new THREE.Points(geo, mat);
    this.windPoints.frustumCulled = false;
    scene.add(this.windPoints);

    this.resize();
  }

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  update(dt, playerPos, speed) {
    // Wrap 3D wind motes around the player's current box
    const posAttr = this.windPoints.geometry.attributes.position;
    const arr = posAttr.array;
    const boxHalf = 45;

    for (let i = 0; i < arr.length; i += 3) {
      // Gentle drift
      arr[i] += 1.2 * dt;
      arr[i + 1] -= 0.4 * dt;

      let dx = arr[i] - playerPos.x;
      let dy = arr[i + 1] - playerPos.y;
      let dz = arr[i + 2] - playerPos.z;

      if (dx > boxHalf) arr[i] -= boxHalf * 2;
      else if (dx < -boxHalf) arr[i] += boxHalf * 2;

      if (dy > 32) arr[i + 1] -= 46;
      else if (dy < -14) arr[i + 1] += 46;

      if (dz > boxHalf) arr[i + 2] -= boxHalf * 2;
      else if (dz < -boxHalf) arr[i + 2] += boxHalf * 2;
    }
    posAttr.needsUpdate = true;

    // 2D radial speed lines
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    const intensity = THREE.MathUtils.clamp((speed - 24) / 48, 0, 1);
    if (intensity <= 0.01) return;

    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy);

    ctx.save();
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      l.phase = (l.phase + dt * l.speed * (0.6 + intensity)) % 1;

      const rStart = maxR * (l.inner + l.phase * 0.18);
      const rEnd = rStart + maxR * l.length * (0.5 + intensity * 0.8);

      const cos = Math.cos(l.angle);
      const sin = Math.sin(l.angle);

      const alpha = Math.sin(l.phase * Math.PI) * intensity * 0.34;
      ctx.strokeStyle = `rgba(240, 255, 245, ${alpha.toFixed(3)})`;
      ctx.lineWidth = l.width;
      ctx.beginPath();
      ctx.moveTo(cx + cos * rStart, cy + sin * rStart);
      ctx.lineTo(cx + cos * rEnd, cy + sin * rEnd);
      ctx.stroke();
    }
    ctx.restore();
  }
}
