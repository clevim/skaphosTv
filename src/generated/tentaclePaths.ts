// AUTO-GERADO por scripts/gen-tentacle-paths.js — não editar à mão.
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

export const HERO_LIMBS: { name: string; anim: TentacleAnim }[] = [
  {
    "name": "leftUpper",
    "anim": {
      "ax": -60,
      "ay": 290,
      "delay": 0.18,
      "angleDeg": 24,
      "len": 760,
      "baseW": 100,
      "spiralDeg": -186,
      "ph": 0.4,
      "sway": 5.5,
      "swayDur": 9.5,
      "swayDelay": 0,
      "sway2": 2.6,
      "sway2Dur": 4.1,
      "sway2Delay": 0.6,
      "breathe": 0.03,
      "breatheDur": 12.5,
      "breatheDelay": 0.4
    }
  },
  {
    "name": "leftLower",
    "anim": {
      "ax": -75,
      "ay": 670,
      "delay": 0.5,
      "angleDeg": -16,
      "len": 840,
      "baseW": 126,
      "spiralDeg": -208,
      "ph": 1.6,
      "sway": 6.5,
      "swayDur": 10.5,
      "swayDelay": 0.9,
      "sway2": 3,
      "sway2Dur": 4.6,
      "sway2Delay": 1.3,
      "breathe": 0.036,
      "breatheDur": 13.8,
      "breatheDelay": 1.1
    }
  },
  {
    "name": "rightUpper",
    "anim": {
      "ax": 1980,
      "ay": 290,
      "delay": 0.3,
      "angleDeg": 156,
      "len": 760,
      "baseW": 100,
      "spiralDeg": 186,
      "ph": 2,
      "sway": 5.5,
      "swayDur": 9.9,
      "swayDelay": 0.5,
      "sway2": 2.6,
      "sway2Dur": 4.3,
      "sway2Delay": 0.2,
      "breathe": 0.03,
      "breatheDur": 12.9,
      "breatheDelay": 0.9
    }
  },
  {
    "name": "rightLower",
    "anim": {
      "ax": 1995,
      "ay": 670,
      "delay": 0.58,
      "angleDeg": 196,
      "len": 840,
      "baseW": 126,
      "spiralDeg": 208,
      "ph": 0.9,
      "sway": 6.5,
      "swayDur": 10.9,
      "swayDelay": 1.4,
      "sway2": 3,
      "sway2Dur": 4.8,
      "sway2Delay": 0.7,
      "breathe": 0.036,
      "breatheDur": 14.2,
      "breatheDelay": 0.2
    }
  },
  {
    "name": "bottomLeft",
    "anim": {
      "ax": 610,
      "ay": 1145,
      "delay": 0.78,
      "angleDeg": -98,
      "len": 610,
      "baseW": 116,
      "spiralDeg": -172,
      "ph": 1.1,
      "sway": 4.6,
      "swayDur": 8.8,
      "swayDelay": 0.3,
      "sway2": 2.2,
      "sway2Dur": 3.8,
      "sway2Delay": 1,
      "breathe": 0.026,
      "breatheDur": 11.6,
      "breatheDelay": 0.6
    }
  },
  {
    "name": "bottomRight",
    "anim": {
      "ax": 1310,
      "ay": 1145,
      "delay": 0.86,
      "angleDeg": -82,
      "len": 610,
      "baseW": 116,
      "spiralDeg": 172,
      "ph": 2.6,
      "sway": 4.6,
      "swayDur": 9.3,
      "swayDelay": 1.1,
      "sway2": 2.2,
      "sway2Dur": 4,
      "sway2Delay": 0.3,
      "breathe": 0.026,
      "breatheDur": 12.1,
      "breatheDelay": 1.4
    }
  }
];

export const BG_LIMBS: { name: string; anim: TentacleAnim }[] = [
  {
    "name": "bgTopLeft",
    "anim": {
      "ax": -55,
      "ay": -55,
      "delay": 0.05,
      "angleDeg": 55,
      "len": 560,
      "baseW": 116,
      "spiralDeg": -168,
      "ph": 0.3,
      "sway": 3.4,
      "swayDur": 12.5,
      "swayDelay": 0.2,
      "sway2": 1.7,
      "sway2Dur": 5.3,
      "sway2Delay": 0.8,
      "breathe": 0.032,
      "breatheDur": 16,
      "breatheDelay": 0.5
    }
  },
  {
    "name": "bgTopRight",
    "anim": {
      "ax": 1975,
      "ay": -55,
      "delay": 0.12,
      "angleDeg": 125,
      "len": 560,
      "baseW": 116,
      "spiralDeg": 168,
      "ph": 1.8,
      "sway": 3.4,
      "swayDur": 13.2,
      "swayDelay": 1.1,
      "sway2": 1.7,
      "sway2Dur": 5.6,
      "sway2Delay": 0.3,
      "breathe": 0.032,
      "breatheDur": 16.8,
      "breatheDelay": 1.2
    }
  },
  {
    "name": "bgLeftFar",
    "anim": {
      "ax": -90,
      "ay": 480,
      "delay": 0,
      "angleDeg": 18,
      "len": 560,
      "baseW": 118,
      "spiralDeg": -175,
      "ph": 2.4,
      "sway": 2.8,
      "swayDur": 14.5,
      "swayDelay": 0.6,
      "sway2": 1.4,
      "sway2Dur": 6.1,
      "sway2Delay": 1.4,
      "breathe": 0.028,
      "breatheDur": 18,
      "breatheDelay": 0.2
    }
  },
  {
    "name": "bgRightFar",
    "anim": {
      "ax": 2010,
      "ay": 480,
      "delay": 0.22,
      "angleDeg": 162,
      "len": 560,
      "baseW": 118,
      "spiralDeg": 175,
      "ph": 0.9,
      "sway": 2.8,
      "swayDur": 15.1,
      "swayDelay": 1.7,
      "sway2": 1.4,
      "sway2Dur": 6.4,
      "sway2Delay": 0.5,
      "breathe": 0.028,
      "breatheDur": 18.7,
      "breatheDelay": 1
    }
  },
  {
    "name": "bgBottomCenter",
    "anim": {
      "ax": 960,
      "ay": 1165,
      "delay": 0.35,
      "angleDeg": -90,
      "len": 360,
      "baseW": 100,
      "spiralDeg": 130,
      "ph": 1.2,
      "sway": 3.8,
      "swayDur": 11.8,
      "swayDelay": 0.4,
      "sway2": 1.9,
      "sway2Dur": 5,
      "sway2Delay": 0.9,
      "breathe": 0.036,
      "breatheDur": 14.9,
      "breatheDelay": 0.3
    }
  }
];
