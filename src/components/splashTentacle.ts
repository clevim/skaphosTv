/**
 * Geometria VIVA dos tentáculos da splash — porte em worklet de
 * scripts/tentacle-generator.js (buildSpine/bandPath/edgeStrokePath/suckerAt).
 * Com coil=1 e wave=0 sai o mesmo desenho do gerador; animando coil e wave
 * a espinha DOBRA (enrola/desenrola, onda da base à ponta) em vez de a peça
 * inteira girar rígida. Continua UMA peça por tentáculo: sem costura possível
 * (Histórico #1 do gerador).
 */
import type { TentacleAnim } from '../generated/tentaclePaths';

const D = Math.PI / 180;

function easeInOutCubic(t: number) {
  'worklet';
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function widthAt(f: number, baseW: number) {
  'worklet';
  return Math.max(baseW * (0.26 + 0.74 * Math.pow(1 - f, 1.15)), baseW * 0.15);
}

const r1 = (n: number) => {
  'worklet';
  return Math.round(n * 10) / 10;
};

export interface Spine { x: number[]; y: number[]; nx: number[]; ny: number[]; f: number[] }

/**
 * coil: multiplica o gancho (1 = desenho original, >1 = mais enrolado).
 * wave: fase (rad) da onda que corre da base à ponta; amp em rad.
 */
export function buildSpine(a: TentacleAnim, n: number, coil: number, wave: number, amp: number): Spine {
  'worklet';
  const ang = a.angleDeg * D, spiral = a.spiralDeg * D * coil;
  const ds = a.len / n;
  const x = [a.ax], y = [a.ay], f = [0];
  let px = a.ax, py = a.ay;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const shape = t < 0.4 ? 0.22 * Math.pow(t / 0.4, 2) : 0.22 + 0.78 * easeInOutCubic((t - 0.4) / 0.6);
    const wob = 0.10 * Math.sin(t * 5.2 + a.ph * 1.7) * Math.min(t * 2, 1);
    // Onda: amplitude cresce até a ponta (a base fica presa na âncora).
    const live = amp * Math.sin(t * 4.2 - wave + a.ph) * t;
    const th = ang + spiral * shape + wob + live;
    px += Math.cos(th) * ds; py += Math.sin(th) * ds;
    x.push(px); y.push(py); f.push(t);
  }
  const nx: number[] = [], ny: number[] = [];
  for (let i = 0; i <= n; i++) {
    const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, n);
    let tx = x[i1] - x[i0], ty = y[i1] - y[i0];
    const m = Math.hypot(tx, ty) || 1; tx /= m; ty /= m;
    nx.push(-ty); ny.push(tx);
  }
  return { x, y, nx, ny, f };
}

export function bandPath(s: Spine, baseW: number, lo: number, hi: number): string {
  'worklet';
  const n = s.x.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const hw = widthAt(s.f[i], baseW) / 2;
    d += (i ? 'L' : 'M') + r1(s.x[i] + s.nx[i] * hw * hi) + ' ' + r1(s.y[i] + s.ny[i] * hw * hi) + ' ';
  }
  for (let i = n - 1; i >= 0; i--) {
    const hw = widthAt(s.f[i], baseW) / 2;
    d += 'L' + r1(s.x[i] + s.nx[i] * hw * lo) + ' ' + r1(s.y[i] + s.ny[i] * hw * lo) + ' ';
  }
  return d + 'Z';
}

export function edgePath(s: Spine, baseW: number): string {
  'worklet';
  const n = s.x.length;
  let l = '', r = '';
  for (let i = 0; i < n; i++) {
    const hw = widthAt(s.f[i], baseW) / 2;
    const c = i ? 'L' : 'M';
    l += c + r1(s.x[i] + s.nx[i] * hw) + ' ' + r1(s.y[i] + s.ny[i] * hw) + ' ';
    r += c + r1(s.x[i] - s.nx[i] * hw) + ' ' + r1(s.y[i] - s.ny[i] * hw) + ' ';
  }
  return l + r;
}

const SUCKER_FS = [0.40, 0.50, 0.60, 0.69, 0.77, 0.85, 0.92];

/** As 7 ventosas num Path só (elipses giradas em 2 arcos cada). */
export function suckersPath(s: Spine, baseW: number, side: number): string {
  'worklet';
  const n = s.x.length;
  let d = '';
  for (let k = 0; k < SUCKER_FS.length; k++) {
    const fk = SUCKER_FS[k];
    const i = Math.min(n - 1, Math.round(fk * (n - 1)));
    const hw = widthAt(fk, baseW) / 2;
    const cx = s.x[i] + s.nx[i] * side * hw * 0.46, cy = s.y[i] + s.ny[i] * side * hw * 0.46;
    const rr = Math.max(hw * 0.30, 2.6);
    const rx = rr * 0.95, ry = rr * 1.25;
    // eixo x da elipse = tangente (perpendicular à normal)
    const tx = s.ny[i], ty = -s.nx[i];
    const rot = r1(Math.atan2(ty, tx) / D);
    const x0 = r1(cx + tx * rx), y0 = r1(cy + ty * rx);
    const x1 = r1(cx - tx * rx), y1 = r1(cy - ty * rx);
    d += `M${x0} ${y0} A${r1(rx)} ${r1(ry)} ${rot} 0 1 ${x1} ${y1} A${r1(rx)} ${r1(ry)} ${rot} 0 1 ${x0} ${y0} Z `;
  }
  return d;
}

export function tipRadius(baseW: number) {
  'worklet';
  return r1((widthAt(1, baseW) / 2) * 0.9);
}
