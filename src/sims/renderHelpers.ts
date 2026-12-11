import type { ColorPalette } from '../engine/palettes';
import { clamp } from '../engine/physics';

export const MAX_PARTICLES = 200;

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

/**
 * Lightweight deterministic micro-screenshake + climax slow-motion controller.
 */
export class CameraFX {
  private shakeStrength = 0;
  private shakeX = 0;
  private shakeY = 0;
  private slowMoTimer = 0;
  private slowMoScale = 1;

  reset(): void {
    this.shakeStrength = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.slowMoTimer = 0;
    this.slowMoScale = 1;
  }

  addShake(amount: number): void {
    this.shakeStrength = Math.min(22, Math.max(this.shakeStrength, amount));
  }

  triggerSlowMo(durationSec = 0.65, timeScale = 0.42): void {
    this.slowMoTimer = Math.max(this.slowMoTimer, durationSec);
    this.slowMoScale = clamp(timeScale, 0.2, 1);
  }

  /**
   * Advances shake & slow-mo timers and returns the effective `dt` for simulation physics.
   */
  step(dt: number, rng: () => number): number {
    if (this.shakeStrength > 0.2) {
      this.shakeX = (rng() * 2 - 1) * this.shakeStrength;
      this.shakeY = (rng() * 2 - 1) * this.shakeStrength;
      this.shakeStrength *= Math.pow(0.84, dt * 60);
    } else {
      this.shakeStrength = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      return dt * this.slowMoScale;
    }
    return dt;
  }

  applyShake(ctx: CanvasRenderingContext2D): void {
    if (this.shakeX !== 0 || this.shakeY !== 0) {
      ctx.translate(this.shakeX, this.shakeY);
    }
  }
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
    if (pool.length >= MAX_PARTICLES) {
      const idx = Math.floor(rng() * MAX_PARTICLES);
      const p = pool[idx];
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.radius = radiusMin + rng() * (radiusMax - radiusMin);
      p.color = color;
      p.alpha = 1;
      p.life = maxLife;
      p.maxLife = maxLife;
    } else {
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
  }
}

export function stepParticles(pool: Particle[], dt: number, gravity = 280): void {
  const drag = Math.pow(0.94, dt * 60);
  let i = pool.length - 1;
  while (i >= 0) {
    const p = pool[i];
    p.life -= dt;
    if (p.life <= 0) {
      const last = pool.length - 1;
      if (i !== last) pool[i] = pool[last];
      pool.pop();
      i--;
      continue;
    }
    p.vx *= drag;
    p.vy = p.vy * drag + gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.alpha = clamp(p.life / p.maxLife, 0, 1);
    i--;
  }
}

export function renderParticles(ctx: CanvasRenderingContext2D, pool: readonly Particle[]): void {
  if (pool.length === 0) return;
  ctx.save();
  for (let i = 0; i < pool.length; i++) {
    const p = pool[i];
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.8, p.radius * (0.4 + 0.6 * p.alpha)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function stepFloatingLabels(labels: FloatingLabel[], dt: number): void {
  let i = labels.length - 1;
  while (i >= 0) {
    const l = labels[i];
    l.life -= dt;
    if (l.life <= 0) {
      const last = labels.length - 1;
      if (i !== last) labels[i] = labels[last];
      labels.pop();
      i--;
      continue;
    }
    l.y += l.vy * dt;
    l.vy *= Math.pow(0.95, dt * 60);
    i--;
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
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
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

// Pre-rendered radial glow sprites keyed by color (zero shadowBlur)
const glowSpriteCache = new Map<string, HTMLCanvasElement>();

function getGlowSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = glowSpriteCache.get(color);
  if (cached) return cached;

  const size = 64;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const oCtx = off.getContext('2d');
  if (!oCtx) return null;

  const half = size * 0.5;
  const rad = oCtx.createRadialGradient(half, half, 4, half, half, half);
  rad.addColorStop(0, `${color}66`);
  rad.addColorStop(0.55, `${color}22`);
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  oCtx.fillStyle = rad;
  oCtx.fillRect(0, 0, size, size);

  if (glowSpriteCache.size > 48) glowSpriteCache.clear();
  glowSpriteCache.set(color, off);
  return off;
}

/**
 * Fast mobile-friendly neon glow circle using a cached offscreen glow sprite (zero shadowBlur).
 */
export function drawGlowCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  haloScale = 1.7,
  haloAlpha = 0.85
): void {
  const sprite = getGlowSprite(color);
  if (sprite) {
    const rHalo = radius * haloScale;
    ctx.save();
    ctx.globalAlpha = haloAlpha;
    ctx.drawImage(sprite, x - rHalo, y - rHalo, rHalo * 2, rHalo * 2);
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Cached static studio background canvases keyed by palette id
const bgCache = new Map<string, HTMLCanvasElement>();

function getOrCreateBgCanvas(width: number, height: number, palette: ColorPalette): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${palette.id}_${width}x${height}`;
  const cached = bgCache.get(key);
  if (cached) return cached;

  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const oCtx = off.getContext('2d', { alpha: false });
  if (!oCtx) return null;

  const grad = oCtx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBottom);
  oCtx.fillStyle = grad;
  oCtx.fillRect(0, 0, width, height);

  const rad = oCtx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    20,
    width * 0.5,
    height * 0.48,
    width * 0.68
  );
  rad.addColorStop(0, `${palette.accent}18`);
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  oCtx.fillStyle = rad;
  oCtx.fillRect(0, 0, width, height);

  oCtx.strokeStyle = palette.grid;
  oCtx.lineWidth = 1.5;
  const step = 90;
  oCtx.beginPath();
  for (let x = step; x < width; x += step) {
    oCtx.moveTo(x, 0);
    oCtx.lineTo(x, height);
  }
  for (let y = step; y < height; y += step) {
    oCtx.moveTo(0, y);
    oCtx.lineTo(width, y);
  }
  oCtx.stroke();

  if (bgCache.size > 12) bgCache.clear();
  bgCache.set(key, off);
  return off;
}

export function drawStudioBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ColorPalette,
  ambientPulse = 0
): void {
  const cached = getOrCreateBgCanvas(width, height, palette);
  if (cached) {
    ctx.drawImage(cached, 0, 0, width, height);
  } else {
    ctx.fillStyle = palette.bgTop;
    ctx.fillRect(0, 0, width, height);
  }

  if (ambientPulse > 0.04) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.18, ambientPulse * 0.14);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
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
