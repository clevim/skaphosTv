#!/usr/bin/env node
/**
 * gen-tentacle-paths.js — pré-computa a geometria dos tentáculos da splash
 * (scripts/tentacle-generator.js) e grava como constantes TypeScript em
 * src/generated/tentaclePaths.ts. Rodar UMA VEZ ao mudar HERO_CONFIGS/
 * BG_CONFIGS — um FireStick não precisa recalcular 11 tentáculos × 48
 * pontos a cada boot (ver porting-react-native.md do projeto de design).
 */
const fs = require('fs');
const path = require('path');
const { HERO_CONFIGS, BG_CONFIGS } = require('./tentacle-generator');

const animOf = (c) => ({
  ax: c.ax, ay: c.ay, delay: c.delay,
  angleDeg: c.angleDeg, len: c.len, baseW: c.baseW, spiralDeg: c.spiralDeg, ph: c.ph,
  sway: c.sway, swayDur: c.swayDur, swayDelay: c.swayDelay,
  sway2: c.sway2, sway2Dur: c.sway2Dur, sway2Delay: c.sway2Delay,
  breathe: c.breathe, breatheDur: c.breatheDur, breatheDelay: c.breatheDelay,
});

// Só parâmetros: a geometria é recalculada a cada quadro no UI thread
// (src/components/splashTentacle.ts) — a espinha DOBRA, não só gira.
const hero = HERO_CONFIGS.map((c) => ({ name: c.name, anim: animOf(c) }));
const bg = BG_CONFIGS.map((c) => ({ name: c.name, anim: animOf(c) }));

const out = `// AUTO-GERADO por scripts/gen-tentacle-paths.js — não editar à mão.
// Fonte: scripts/tentacle-generator.js (mesma geometria do protótipo
// entrance-animation.html do projeto Claude Design). ViewBox 1920×1080.

export interface TentacleAnim {
  /** Âncora (pivô) fora da tela — sway/sway2/breathe pivotam TODOS aqui. */
  ax: number; ay: number;
  /** Atraso (s) do "grow" de entrada. */
  delay: number;
  /** Geometria da espinha (scripts/tentacle-generator.js buildSpine). */
  angleDeg: number; len: number; baseW: number; spiralDeg: number; ph: number;
  sway: number; swayDur: number; swayDelay: number;
  sway2: number; sway2Dur: number; sway2Delay: number;
  breathe: number; breatheDur: number; breatheDelay: number;
}

export const HERO_LIMBS: { name: string; anim: TentacleAnim }[] = ${JSON.stringify(hero, null, 2)};

export const BG_LIMBS: { name: string; anim: TentacleAnim }[] = ${JSON.stringify(bg, null, 2)};
`;

const dest = path.join(__dirname, '..', 'src', 'generated', 'tentaclePaths.ts');
fs.writeFileSync(dest, out);
console.log(`✓ ${dest} (${hero.length} hero + ${bg.length} bg)`);
