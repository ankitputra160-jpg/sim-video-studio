import type { ColorPalette } from '../engine/palettes';
import { clamp } from '../engine/physics';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface FloatingLabel {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export function spawnParticles(
  pool: Particle[],
  x: number,
  y: number,
  color: string,
  count: number,
  rng: () => number,
  speedMin = 120,
  speedMax = 480,
  radiusMin = 3,
  radiusMax = 8,
  lifeSec = 0.55
): void {
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    const speed = speedMin + rng() * (speedMax - speedMin);
    const maxLife = lifeSec * (0.7 + rng() * 0.6);
    pool.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: radiusMin + rng() * (radiusMax - radiusMin),
      color,
      alpha: 1,
      life: maxLife,
      maxLife,
    });
  }
  if (pool.length > 600) {
    pool.splice(0, pool.length - 600);
  }
}

export function stepParticles(pool: Particle[], dt: number, gravity = 280): void {
  const drag = Math.pow(0.94, dt * 60);
  for (let i = pool.length - 1; i >= 0; i--) {
    const p = pool[i];
    p.life -= dt;
    if (p.life <= 0) {
      pool.splice(i, 1);
      continue;
    }
    p.vx *= drag;
    p.vy = p.vy * drag + gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.alpha = clamp(p.life / p.maxLife, 0, 1);
  }
}

export function renderParticles(ctx: CanvasRenderingContext2D, pool: readonly Particle[]): void {
  if (pool.length === 0) return;
  ctx.save();
  for (const p of pool) {
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.8, p.radius * (0.4 + 0.6 * p.alpha)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function stepFloatingLabels(labels: FloatingLabel[], dt: number): void {
  for (let i = labels.length - 1; i >= 0; i--) {
    const l = labels[i];
    l.life -= dt;
    if (l.life <= 0) {
      labels.splice(i, 1);
      continue;
    }
    l.y += l.vy * dt;
    l.vy *= Math.pow(0.95, dt * 60);
  }
}

export function renderFloatingLabels(
  ctx: CanvasRenderingContext2D,
  labels: readonly FloatingLabel[]
): void {
  if (labels.length === 0) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const l of labels) {
    const alpha = clamp(l.life / l.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${Math.round(l.size)}px "Inter", "Segoe UI", system-ui, sans-serif`;
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.strokeText(l.text, l.x, l.y);
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x, l.y);
  }
  ctx.restore();
}

export function drawStudioBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ColorPalette,
  ambientPulse = 0
): void {
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Center radial ambient glow
  const glowRadius = width * (0.65 + ambientPulse * 0.08);
  const rad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    20,
    width * 0.5,
    height * 0.48,
    glowRadius
  );
  rad.addColorStop(0, `${palette.accent}${ambientPulse > 0.05 ? '22' : '12'}`);
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, width, height);

  // Crisp subtle grid lines
  ctx.save();
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1.5;
  const step = 90;
  ctx.beginPath();
  for (let x = step; x < width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = step; y < height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawTitleBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  titleText: string,
  palette: ColorPalette,
  subtitle?: string
): void {
  const trimmed = titleText.trim();
  if (!trimmed && !subtitle) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (trimmed) {
    const fontSize = trimmed.length > 26 ? 48 : trimmed.length > 18 ? 56 : 64;
    ctx.font = `900 ${fontSize}px "Inter", "Segoe UI", system-ui, sans-serif`;

    // Measure and draw subtle dark translucent pill for legibility over any action
    const textWidth = Math.min(width - 140, ctx.measureText(trimmed).width + 72);
    const pillX = (width - textWidth) / 2;
    const pillY = 170;
    const pillH = 96;

    drawRoundRectPath(ctx, pillX, pillY, textWidth, pillH, 28);
    ctx.fillStyle = 'rgba(6, 8, 20, 0.62)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.border;
    ctx.stroke();

    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.strokeText(trimmed, width / 2, pillY + pillH / 2 + 2, width - 170);

    ctx.fillStyle = palette.text;
    ctx.fillText(trimmed, width / 2, pillY + pillH / 2 + 2, width - 170);
  }

  if (subtitle) {
    ctx.font = '700 30px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = palette.mutedText;
    ctx.fillText(subtitle, width / 2, 304);
  }
  ctx.restore();
}
