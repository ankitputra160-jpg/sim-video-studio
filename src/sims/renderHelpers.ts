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

export interface FlagTeamSpec {
  id: string;
  name: string;
  accent: string;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, r: number) => void;
}

export const FLAG_TEAMS: readonly FlagTeamSpec[] = [
  {
    id: 'india',
    name: 'India',
    accent: '#ff9933',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#ff9933';
      ctx.fillRect(x - r, y - r, r * 2, r * 0.67);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r, y - r * 0.33, r * 2, r * 0.67);
      ctx.fillStyle = '#138808';
      ctx.fillRect(x - r, y + r * 0.33, r * 2, r * 0.68);
      ctx.strokeStyle = '#000080';
      ctx.lineWidth = Math.max(1.5, r * 0.11);
      ctx.beginPath();
      ctx.arc(x, y, r * 0.24, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
  {
    id: 'spain',
    name: 'Spain',
    accent: '#ef4444',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#c60b1e';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#ffc400';
      ctx.fillRect(x - r, y - r * 0.45, r * 2, r * 0.9);
      ctx.fillStyle = '#c60b1e';
      ctx.beginPath();
      ctx.arc(x - r * 0.25, y, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'brazil',
    name: 'Brazil',
    accent: '#22c55e',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#009c3b';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#ffdf00';
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.7);
      ctx.lineTo(x + r * 0.75, y);
      ctx.lineTo(x, y + r * 0.7);
      ctx.lineTo(x - r * 0.75, y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#002776';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'france',
    name: 'France',
    accent: '#3b82f6',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#0055a4';
      ctx.fillRect(x - r, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r * 0.33, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#ef4135';
      ctx.fillRect(x + r * 0.33, y - r, r * 0.68, r * 2);
    },
  },
  {
    id: 'germany',
    name: 'Germany',
    accent: '#facc15',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#111111';
      ctx.fillRect(x - r, y - r, r * 2, r * 0.67);
      ctx.fillStyle = '#dd0000';
      ctx.fillRect(x - r, y - r * 0.33, r * 2, r * 0.67);
      ctx.fillStyle = '#ffce00';
      ctx.fillRect(x - r, y + r * 0.33, r * 2, r * 0.68);
    },
  },
  {
    id: 'italy',
    name: 'Italy',
    accent: '#10b981',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#009246';
      ctx.fillRect(x - r, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r * 0.33, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#ce2b37';
      ctx.fillRect(x + r * 0.33, y - r, r * 0.68, r * 2);
    },
  },
  {
    id: 'argentina',
    name: 'Argentina',
    accent: '#38bdf8',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#75aadb';
      ctx.fillRect(x - r, y - r, r * 2, r * 0.67);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r, y - r * 0.33, r * 2, r * 0.67);
      ctx.fillStyle = '#75aadb';
      ctx.fillRect(x - r, y + r * 0.33, r * 2, r * 0.68);
      ctx.fillStyle = '#f6b40e';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'japan',
    name: 'Japan',
    accent: '#f43f5e',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#bc002d';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.44, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'nigeria',
    name: 'Nigeria',
    accent: '#22c55e',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#008751';
      ctx.fillRect(x - r, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r * 0.33, y - r, r * 0.67, r * 2);
      ctx.fillStyle = '#008751';
      ctx.fillRect(x + r * 0.33, y - r, r * 0.68, r * 2);
    },
  },
  {
    id: 'portugal',
    name: 'Portugal',
    accent: '#ef4444',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#006600';
      ctx.fillRect(x - r, y - r, r * 0.85, r * 2);
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(x - r * 0.15, y - r, r * 1.15, r * 2);
      ctx.fillStyle = '#ffcc00';
      ctx.beginPath();
      ctx.arc(x - r * 0.15, y, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    id: 'southAfrica',
    name: 'South Africa',
    accent: '#eab308',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#de3831';
      ctx.fillRect(x - r, y - r, r * 2, r);
      ctx.fillStyle = '#002395';
      ctx.fillRect(x - r, y, r * 2, r);
      ctx.fillStyle = '#007a4d';
      ctx.beginPath();
      ctx.moveTo(x - r, y - r);
      ctx.lineTo(x + r * 0.25, y);
      ctx.lineTo(x - r, y + r);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffb612';
      ctx.beginPath();
      ctx.moveTo(x - r, y - r * 0.55);
      ctx.lineTo(x - r * 0.15, y);
      ctx.lineTo(x - r, y + r * 0.55);
      ctx.closePath();
      ctx.fill();
    },
  },
  {
    id: 'korea',
    name: 'South Korea',
    accent: '#60a5fa',
    draw: (ctx, x, y, r) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = '#cd2e3a';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.42, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0047a0';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.42, 0, Math.PI);
      ctx.fill();
    },
  },
];

export function drawGlossyFlagOrb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  teamIndex: number,
  ringColor = '#ffffff',
  drawGloss = true
): void {
  const spec = FLAG_TEAMS[teamIndex % FLAG_TEAMS.length];
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  spec.draw(ctx, x, y, r);
  if (drawGloss) {
    const grad = ctx.createRadialGradient(
      x - r * 0.34,
      y - r * 0.36,
      r * 0.08,
      x,
      y,
      r
    );
    grad.addColorStop(0, 'rgba(255,255,255,0.5)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = Math.max(2, r * 0.11);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function drawRadialSpectrum(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  innerR: number,
  phase: number,
  energy: number,
  color: string,
  bars = 72,
  maxBarLen = 28
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const clampedEnergy = clamp(energy, 0.08, 1.3);
  for (let i = 0; i < bars; i++) {
    const a = (i / bars) * Math.PI * 2 - Math.PI * 0.5;
    const wave =
      0.5 +
      0.3 * Math.sin(phase * 3.1 + i * 0.52) +
      0.2 * Math.cos(phase * 5.7 - i * 0.91);
    const len = 3 + wave * maxBarLen * clampedEnergy;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.moveTo(cx + cos * innerR, cy + sin * innerR);
    ctx.lineTo(cx + cos * (innerR + len), cy + sin * (innerR + len));
  }
  ctx.stroke();
  ctx.restore();
}

export function drawMatteStudioBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  topHex: string,
  bottomHex: string,
  glowHex?: string,
  ambientPulse = 0
): void {
  const key = `matte_${topHex}_${bottomHex}_${glowHex ?? 'none'}_${width}x${height}`;
  let cached = bgCache.get(key);
  if (!cached && typeof document !== 'undefined') {
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const oCtx = off.getContext('2d', { alpha: false });
    if (oCtx) {
      const grad = oCtx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, topHex);
      grad.addColorStop(1, bottomHex);
      oCtx.fillStyle = grad;
      oCtx.fillRect(0, 0, width, height);
      if (glowHex) {
        const rad = oCtx.createRadialGradient(
          width * 0.5,
          height * 0.48,
          24,
          width * 0.5,
          height * 0.48,
          width * 0.65
        );
        rad.addColorStop(0, glowHex);
        rad.addColorStop(1, 'rgba(0,0,0,0)');
        oCtx.fillStyle = rad;
        oCtx.fillRect(0, 0, width, height);
      }
      if (bgCache.size > 16) bgCache.clear();
      bgCache.set(key, off);
      cached = off;
    }
  }
  if (cached) {
    ctx.drawImage(cached, 0, 0, width, height);
  } else {
    ctx.fillStyle = topHex;
    ctx.fillRect(0, 0, width, height);
  }

  if (ambientPulse > 0.04) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.14, ambientPulse * 0.11);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

export function drawTitleBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  titleText: string,
  palette: ColorPalette,
  subtitle?: string,
  yCenter = 205
): void {
  const trimmed = titleText.trim();
  if (!trimmed && !subtitle) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (trimmed) {
    const fontSize = trimmed.length > 26 ? 48 : trimmed.length > 18 ? 54 : 62;
    ctx.font = `900 ${fontSize}px "Inter", "Segoe UI", system-ui, sans-serif`;

    ctx.lineWidth = 10;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.strokeText(trimmed, width / 2, yCenter, width - 120);

    ctx.fillStyle = palette.text;
    ctx.fillText(trimmed, width / 2, yCenter, width - 120);
  }

  if (subtitle) {
    ctx.font = '700 28px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = palette.mutedText;
    ctx.fillText(subtitle, width / 2, yCenter + 54, width - 140);
  }
  ctx.restore();
}
