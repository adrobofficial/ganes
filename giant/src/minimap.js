export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.size = 208;
    this.canvas.width = this.size;
    this.canvas.height = this.size;
    this.range = 220; // world units radius
    this._queryBuf = [];
  }

  update(playerPos, cameraYaw, world, monsters) {
    const ctx = this.ctx;
    const s = this.size;
    const cx = s * 0.5;
    const cy = s * 0.5;
    const half = s * 0.5 - 8;
    const scale = half / this.range;

    const clampSquare = (rx, ry, pad) => {
      const limit = half - pad;
      const ax = Math.abs(rx);
      const ay = Math.abs(ry);
      if (ax <= limit && ay <= limit) {
        return { x: cx + rx, y: cy + ry, inside: true };
      }
      const k = limit / Math.max(ax, ay, 1e-4);
      return { x: cx + rx * k, y: cy + ry * k, inside: false };
    };

    ctx.clearRect(0, 0, s, s);

    ctx.save();
    ctx.beginPath();
    this._roundRect(ctx, 4, 4, s - 8, s - 8, 8);
    ctx.fillStyle = 'rgba(8, 16, 12, 0.72)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(125, 255, 156, 0.35)';
    ctx.stroke();
    ctx.clip();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - half * 0.5, cy - half * 0.5, half, half);
    ctx.beginPath();
    ctx.moveTo(cx - half, cy);
    ctx.lineTo(cx + half, cy);
    ctx.moveTo(cx, cy - half);
    ctx.lineTo(cx, cy + half);
    ctx.stroke();

    // Camera forward at yaw=0 is (0, -1) on XZ. Right is (1, 0).
    // Screen +X is the camera's right, screen -Y (up) is the camera's forward.
    const cos = Math.cos(cameraYaw);
    const sin = Math.sin(cameraYaw);

    const toRadar = (wx, wz) => {
      const dx = wx - playerPos.x;
      const dz = wz - playerPos.z;
      const rx = (dx * cos - dz * sin) * scale;
      const ry = (dx * sin + dz * cos) * scale;
      return { rx, ry };
    };

    // Nearby living trees (subtle green dots)
    const nearTrees = world.queryTreesNear(playerPos.x, playerPos.z, this.range, this._queryBuf);
    for (let i = 0; i < nearTrees.length; i++) {
      const t = nearTrees[i];
      if (!t.alive) continue;
      const { rx, ry } = toRadar(t.x, t.z);
      if (Math.abs(rx) > half || Math.abs(ry) > half) continue;
      ctx.fillStyle = t.isPlanted ? 'rgba(125, 255, 156, 0.55)' : 'rgba(72, 160, 92, 0.38)';
      ctx.beginPath();
      ctx.arc(cx + rx, cy + ry, t.isAncientSeed ? 3.5 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Giant Main Tree (cyan landmark, clamped to rim if far)
    if (world.mainTree) {
      const mt = world.mainTree;
      const { rx, ry } = toRadar(mt.x, mt.z);
      const spot = clampSquare(rx, ry, 6);
      const px = spot.x;
      const py = spot.y;

      ctx.fillStyle = mt.alive ? '#4effc4' : '#666666';
      ctx.beginPath();
      ctx.arc(px, py, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Enemies on the map, and a small rim dot when they sit outside it
    const edgeBlips = [];
    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (m.dead) continue;
      const { rx, ry } = toRadar(m.pos.x, m.pos.z);
      const spot = clampSquare(rx, ry, 4);
      if (!spot.inside) {
        edgeBlips.push({
          x: spot.x,
          y: spot.y,
          color: m.restrained.active ? '#ffd166' : '#ff4757',
        });
        continue;
      }

      const px = spot.x;
      const py = spot.y;
      ctx.fillStyle = m.restrained.active ? '#ffd166' : '#ff4757';
      ctx.beginPath();
      ctx.arc(px, py, m.isStrong ? 4.3 : 3.3, 0, Math.PI * 2);
      ctx.fill();

      if (!m.restrained.active) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    }

    // Player indicator at center (pointing up = camera look direction)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx - 4.2, cy + 4.5);
    ctx.lineTo(cx + 4.2, cy + 4.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    for (let i = 0; i < edgeBlips.length; i++) {
      const b = edgeBlips[i];
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}
