/**
 * AnimatedSplash — porte 1:1 do protótipo entrance-animation.html (projeto
 * Claude Design "SkaphosTV"), seguindo porting-react-native.md do mesmo projeto.
 *
 * UMA implementação (react-native-svg + reanimated) para Android, TV e web —
 * substitui o par WebView/canvas (nativo) + canvas DOM (.web.tsx) antigos.
 *
 * Camadas (mesma ordem do protótipo):
 *   fundo radial → nebulosa → estrelas/motes → vignette → tentáculos →
 *   burst → anéis → logo (glow + sheen + dots)
 *
 * Geometria dos tentáculos: PRÉ-COMPUTADA em src/generated/tentaclePaths.ts
 * (scripts/gen-tentacle-paths.js) — validada byte a byte contra o protótipo.
 *
 * ⚠️ REGRA DO RIG (scripts/tentacle-generator.js, Históricos #1/#2): cada
 * tentáculo é UMA peça, e as 4 camadas de transform (grow → sway → sway2 →
 * breathe) pivotam TODAS no mesmo ponto (ax,ay). Nunca dividir a peça nem
 * criar um segundo pivô "no meio" — sempre abre fresta na costura.
 *
 * ponytail: divergências deliberadas do protótipo (invisíveis na prática):
 *  - sem blur(3.5px) nos limbs de fundo (RNSVG sem filter nativo) — palete
 *    escura + vignette disfarçam; upgrade: react-native-skia.
 *  - vortex-sheen: conic-gradient → 3 arcos SVG girando (RN sem conic).
 *  - glow do logo: splash-glow.png pré-renderizado (mesmo visual, mais barato).
 *  - drift horizontal dos motes omitido (±2%/s — imperceptível na splash).
 */
import React, { memo, useEffect, useMemo, useRef } from 'react';
import {
  Animated as RNAnimated, Easing as RNEasing,
  Image, StyleSheet, View, useWindowDimensions,
} from 'react-native';
import Svg, {
  Circle, Defs, Ellipse, G, Path, RadialGradient, Rect, Stop,
} from 'react-native-svg';
import Animated, {
  Easing, useAnimatedProps, useDerivedValue, useFrameCallback, useSharedValue, SharedValue,
  withDelay, withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { HERO_LIMBS, BG_LIMBS, TentacleAnim } from '../generated/tentaclePaths';
import { buildSpine, bandPath, edgePath, suckersPath, tipRadius } from './splashTentacle';
import { IS_NATIVE_TV } from '../utils/tvDetect';
import { isReducedMotion } from '../utils/reducedMotion';

const MIN_VISIBLE_MS = 2400;

// Palete do protótipo (custom properties do <style>)
const C = {
  tentFill: '#0a0714',
  tentLine: '#5b3f86',
  tentRim: '#6f4ea3',
  tentBright: '#9163cf',
  tentBgFill: '#180f30',
  purpleBright: '#a25cf0',
};

const AG = Animated.createAnimatedComponent(G);
const ACircle = Animated.createAnimatedComponent(Circle);

// Easings dos keyframes CSS
const GROW_EASE = Easing.bezier(0.19, 0.79, 0.28, 1);
const EASE = Easing.inOut(Easing.ease); // "ease-in-out" do CSS
const POP_EASE_RN = RNEasing.bezier(0.16, 0.84, 0.34, 1); // burst + logo-in
const RING_EASE_RN = RNEasing.bezier(0.18, 0.7, 0.3, 1);

// ── Rig vivo ────────────────────────────────────────────────────────────────
// A ESPINHA dobra a cada quadro (splashTentacle.ts): coil enrola/desenrola o
// gancho e uma onda corre da base à ponta. Por cima, só transformações no
// MESMO pivô (ax,ay): grow (entrada), sway lento e breathe (regra do rig).
// Entrada: nasce enrolado (coil 1.4) e desenrola numa mola amortecida.
// Saída (exit 0→1, junto do fade): volta a enrolar e recolhe pra âncora.
const COIL_IN = 1.4;
// ζ≈0.8: desenrola em ~1,2 s com um leve passar do ponto, sem chicote.
const COIL_SPRING = { damping: 10, stiffness: 38, mass: 1 };
// FireStick: espinha mais curta (menos pontos por quadro); desenho igual.
const SPINE_N = IS_NATIVE_TV ? 26 : 48;

const AP = Animated.createAnimatedComponent(Path);

function useLimbRig(anim: TentacleAnim, growDurMs: number, clock: SharedValue<number>, exit: SharedValue<number>, hero: boolean) {
  const grow = useSharedValue(0.08);
  const growOp = useSharedValue(0);
  const coil = useSharedValue(COIL_IN);
  const sway = useSharedValue(-anim.sway * 0.6);
  const breathe = useSharedValue(1);

  useEffect(() => {
    const d = anim.delay * 1000;
    grow.value = withDelay(d, withTiming(1, { duration: growDurMs, easing: GROW_EASE }));
    growOp.value = withDelay(d, withTiming(1, { duration: growDurMs * 0.2, easing: GROW_EASE }));
    coil.value = withDelay(d, withSpring(1, COIL_SPRING));
    // sway rígido menor que antes: o movimento "vivo" agora é a onda na espinha.
    sway.value = withDelay(anim.swayDelay * 1000, withRepeat(withSequence(
      withTiming(anim.sway * 0.6, { duration: anim.swayDur * 500, easing: EASE }),
      withTiming(-anim.sway * 0.6, { duration: anim.swayDur * 500, easing: EASE }),
    ), -1, false));
    breathe.value = withDelay(anim.breatheDelay * 1000, withRepeat(withSequence(
      withTiming(1 + anim.breathe, { duration: anim.breatheDur * 500, easing: EASE }),
      withTiming(1, { duration: anim.breatheDur * 500, easing: EASE }),
    ), -1, false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const hiSide = anim.spiralDeg < 0 ? 1 : -1;
  const waveW = (2 * Math.PI) / (anim.sway2Dur * 1.25);   // rad/s da onda
  const curlW = (2 * Math.PI) / anim.swayDur;            // rad/s do "respiro" do gancho
  const amp = anim.sway2 * 0.045;                         // ~0.10–0.14 rad na ponta
  const geo = useDerivedValue(() => {
    const t = clock.value / 1000;
    const c = coil.value * (1 + 0.05 * Math.sin(t * curlW + anim.ph)) + 0.55 * exit.value;
    const sp = buildSpine(anim, SPINE_N, c, t * waveW, amp);
    if (!hero) {
      return { fill: bandPath(sp, anim.baseW, -1, 1), rim: bandPath(sp, anim.baseW, hiSide * 0.10, hiSide * 0.72), edge: '', bright: '', suckers: '', tx: 0, ty: 0 };
    }
    const n = sp.x.length - 1;
    return {
      fill: bandPath(sp, anim.baseW, -1, 1),
      edge: edgePath(sp, anim.baseW),
      rim: bandPath(sp, anim.baseW, hiSide * 0.14, hiSide * 0.80),
      bright: bandPath(sp, anim.baseW, hiSide * 0.52, hiSide * 0.74),
      suckers: suckersPath(sp, anim.baseW, -hiSide),
      tx: sp.x[n], ty: sp.y[n],
    };
  });

  const ox = anim.ax, oy = anim.ay;
  const growProps = useAnimatedProps(() => ({ opacity: growOp.value, scale: grow.value * (1 - 0.25 * exit.value), originX: ox, originY: oy } as any));
  const swayProps = useAnimatedProps(() => ({ rotation: sway.value, originX: ox, originY: oy } as any));
  const breatheProps = useAnimatedProps(() => ({ scale: breathe.value, originX: ox, originY: oy } as any));
  const fillP = useAnimatedProps(() => ({ d: geo.value.fill }));
  const rimP = useAnimatedProps(() => ({ d: geo.value.rim }));
  const edgeP = useAnimatedProps(() => ({ d: geo.value.edge }));
  const brightP = useAnimatedProps(() => ({ d: geo.value.bright }));
  const suckP = useAnimatedProps(() => ({ d: geo.value.suckers }));
  const tipP = useAnimatedProps(() => ({ cx: geo.value.tx, cy: geo.value.ty }));
  return { growProps, swayProps, breatheProps, fillP, rimP, edgeP, brightP, suckP, tipP };
}

type LimbProps = { anim: TentacleAnim; clock: SharedValue<number>; exit: SharedValue<number> };

const HeroLimb = memo(function HeroLimb({ anim, clock, exit }: LimbProps) {
  const r = useLimbRig(anim, 1700, clock, exit, true);
  const origin = `${anim.ax}, ${anim.ay}`;
  return (
    <AG animatedProps={r.growProps} origin={origin}>
      <AG animatedProps={r.swayProps} origin={origin}>
        <AG animatedProps={r.breatheProps} origin={origin}>
          <AP animatedProps={r.fillP} fill={C.tentFill} />
          <AP animatedProps={r.edgeP} fill="none" stroke={C.tentLine} strokeWidth={4} strokeLinejoin="round" />
          <AP animatedProps={r.rimP} fill={C.tentRim} opacity={0.3} />
          <AP animatedProps={r.brightP} fill={C.tentBright} opacity={0.17} />
          <AP animatedProps={r.suckP} fill={C.tentFill} stroke={C.tentLine} strokeWidth={2} opacity={0.9} />
          <ACircle animatedProps={r.tipP} r={tipRadius(anim.baseW)} fill={C.tentFill} stroke={C.tentLine} strokeWidth={3.5} />
        </AG>
      </AG>
    </AG>
  );
});

const BgLimb = memo(function BgLimb({ anim, clock, exit }: LimbProps) {
  const r = useLimbRig(anim, 2100, clock, exit, false);
  const origin = `${anim.ax}, ${anim.ay}`;
  return (
    <AG animatedProps={r.growProps} origin={origin}>
      <AG animatedProps={r.swayProps} origin={origin}>
        <AG animatedProps={r.breatheProps} origin={origin}>
          <AP animatedProps={r.fillP} fill={C.tentBgFill} opacity={0.8} />
          <AP animatedProps={r.rimP} fill={C.tentRim} opacity={0.22} />
        </AG>
      </AG>
    </AG>
  );
});

// ── Estrelas + motes (o canvas do protótipo, em SVG animado) ────────────────
const Star = memo(function Star({ cx, cy, r, appearMs, twinkleMs }: {
  cx: number; cy: number; r: number; appearMs: number; twinkleMs: number;
}) {
  const o = useSharedValue(0);
  useEffect(() => {
    o.value = withDelay(appearMs, withRepeat(withSequence(
      withTiming(1, { duration: twinkleMs / 2, easing: EASE }),
      withTiming(0, { duration: twinkleMs / 2, easing: EASE }),
    ), -1, false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const p = useAnimatedProps(() => ({ opacity: o.value }));
  return <ACircle animatedProps={p} cx={cx} cy={cy} r={r} fill="url(#skStar)" />;
});

const Mote = memo(function Mote({ x, y0, r, speed, h }: {
  x: number; y0: number; r: number; speed: number; h: number;
}) {
  const cy = useSharedValue(y0);
  const o = useSharedValue(0.12);
  useEffect(() => {
    const top = -0.05 * h, bottom = 1.05 * h;
    const pxPerMs = (speed * h) / 1000;
    cy.value = withSequence(
      withTiming(top, { duration: Math.max(1, (y0 - top) / pxPerMs), easing: Easing.linear }),
      withRepeat(withSequence(
        withTiming(bottom, { duration: 1 }),
        withTiming(top, { duration: (bottom - top) / pxPerMs, easing: Easing.linear }),
      ), -1, false),
    );
    o.value = withRepeat(withSequence(
      withTiming(0.35, { duration: 3900, easing: EASE }),
      withTiming(0.12, { duration: 3900, easing: EASE }),
    ), -1, false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const p = useAnimatedProps(() => ({ cy: cy.value, opacity: o.value }));
  return <ACircle animatedProps={p} cx={x} r={r} fill="#b478ff" />;
});

/** Nebulosa: 2 gradientes radiais com fade-in (1.3s) e pulso lento (~10.5s). */
function Nebula({ w, h }: { w: number; h: number }) {
  const fade = useSharedValue(0);
  const pulse = useSharedValue(1);
  useEffect(() => {
    fade.value = withTiming(1, { duration: 1300, easing: Easing.linear });
    pulse.value = withRepeat(withSequence(
      withTiming(0.68, { duration: 5236, easing: EASE }),
      withTiming(1, { duration: 5236, easing: EASE }),
    ), -1, false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const fadeProps = useAnimatedProps(() => ({ opacity: fade.value }));
  const pulseProps = useAnimatedProps(() => ({ opacity: pulse.value }));
  const md = Math.max(w, h);
  return (
    <AG animatedProps={fadeProps}>
      <AG animatedProps={pulseProps}>
        <Defs>
          {/* raios em px (userSpaceOnUse) para igualar o buffer do protótipo */}
          <RadialGradient id="skNeb1" cx={w * 0.5} cy={h * 0.46} r={md * 0.55} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#601eb4" stopOpacity={0.3} />
            <Stop offset="0.42" stopColor="#3c1280" stopOpacity={0.17} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="skNeb2" cx={w * 0.32} cy={h * 0.36} r={md * 0.3} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#7828d2" stopOpacity={0.14} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={w} height={h} fill="url(#skNeb1)" />
        <Rect x={0} y={0} width={w} height={h} fill="url(#skNeb2)" />
      </AG>
    </AG>
  );
}

// Arco SVG (vortex-sheen — aproximação dos setores do conic-gradient)
function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const rad = (a: number) => ((a - 90) * Math.PI) / 180;
  const x0 = cx + r * Math.cos(rad(a0)), y0 = cy + r * Math.sin(rad(a0));
  const x1 = cx + r * Math.cos(rad(a1)), y1 = cy + r * Math.sin(rad(a1));
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

// ── Splash ───────────────────────────────────────────────────────────────────
/** Variante estática para "Remover animações": logo parado, saída em fade curto. */
function StaticSplash({ ready, onFinish }: { ready: boolean; onFinish: () => void }) {
  const { width: w, height: h } = useWindowDimensions();
  const vmin = Math.min(w, h);
  const rootOpacity = useRef(new RNAnimated.Value(1)).current;
  useEffect(() => {
    if (!ready) return;
    RNAnimated.timing(rootOpacity, { toValue: 0, duration: 200, useNativeDriver: true })
      .start(() => onFinish());
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <RNAnimated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#06030d', alignItems: 'center', justifyContent: 'center', opacity: rootOpacity }]}>
      <Image source={require('../../assets/adaptive-icon.png')} style={{ width: vmin * 0.34, height: vmin * 0.34 }} resizeMode="contain" />
    </RNAnimated.View>
  );
}

export default function AnimatedSplash(props: { ready: boolean; onFinish: () => void }) {
  // Preferência lida uma vez por montagem — trocar de variante no meio da
  // splash (remount) é pior que respeitar a leitura do boot.
  const reduced = useRef(isReducedMotion()).current;
  return reduced ? <StaticSplash {...props} /> : <FullAnimatedSplash {...props} />;
}

function FullAnimatedSplash({ ready, onFinish }: { ready: boolean; onFinish: () => void }) {
  const { width: w, height: h } = useWindowDimensions();
  const vmin = Math.min(w, h);
  const mountTs = useRef(Date.now());

  // ponytail: metade dos pontos animados na TV física (CPU fraca de FireStick);
  // contagens cheias = as do protótipo (110/28).
  const N_STARS = IS_NATIVE_TV ? 56 : 110;
  const N_MOTES = IS_NATIVE_TV ? 14 : 28;

  const stars = useMemo(() =>
    Array.from({ length: N_STARS }, () => ({
      x: Math.random(), y: Math.random(),
      r: 0.4 + Math.random() * 1.7,
      // sp 0.4–2.2 rad/s do protótipo → período 2π/sp; fase vira delay aleatório
      twinkleMs: ((2 * Math.PI) / (0.4 + Math.random() * 1.8)) * 1000,
      appearMs: Math.random() * 1800 + Math.random() * 1400,
    })), [N_STARS]);

  const motes = useMemo(() =>
    Array.from({ length: N_MOTES }, () => ({
      x: Math.random(), y: Math.random(),
      r: 0.8 + Math.random() * 2.2,
      speed: (0.006 + Math.random() * 0.016) * 0.72, // fração da tela por segundo
    })), [N_MOTES]);

  // ── Saída (contrato do App.tsx: ready → espera mínima → fade .55s → onFinish)
  const rootOpacity = useRef(new RNAnimated.Value(1)).current;
  const exit = useSharedValue(0);
  const clock = useSharedValue(0);
  useFrameCallback((f) => { clock.value = f.timeSinceFirstFrame; });
  useEffect(() => {
    if (!ready) return;
    const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - mountTs.current));
    const t = setTimeout(() => {
      exit.value = withTiming(1, { duration: 600, easing: Easing.in(Easing.cubic) });
      RNAnimated.timing(rootOpacity, { toValue: 0, duration: 550, useNativeDriver: true })
        .start(() => onFinish());
    }, wait);
    return () => clearTimeout(t);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Burst + anéis + logo + dots (one-shot/loops — RN Animated, native driver)
  const burstScale = useRef(new RNAnimated.Value(1)).current;
  const burstOp = useRef(new RNAnimated.Value(0)).current;
  const rings = useRef([140, 100, 180].map(() => ({
    scale: new RNAnimated.Value(0.4), op: new RNAnimated.Value(0),
  }))).current;

  const logoScale = useRef(new RNAnimated.Value(0.62)).current;
  const logoOp = useRef(new RNAnimated.Value(0)).current;
  const breath = useRef(new RNAnimated.Value(1)).current;
  const glowOp = useRef(new RNAnimated.Value(0.6)).current;
  const glowScale = useRef(new RNAnimated.Value(0.97)).current;
  const sheenSpin = useRef(new RNAnimated.Value(0)).current;
  const dotsOp = useRef(new RNAnimated.Value(0)).current;
  const dots = useRef([0, 1, 2].map(() => new RNAnimated.Value(0))).current;

  useEffect(() => {
    const RING_DELAYS = [150, 420, 700];
    // sk-burst-kf: opacity 0→1(10%)→0; scale 1→16; 1.5s, delay .12s
    RNAnimated.sequence([
      RNAnimated.delay(120),
      RNAnimated.parallel([
        RNAnimated.timing(burstScale, { toValue: 16, duration: 1500, easing: POP_EASE_RN, useNativeDriver: true }),
        RNAnimated.sequence([
          RNAnimated.timing(burstOp, { toValue: 1, duration: 150, useNativeDriver: true }),
          RNAnimated.timing(burstOp, { toValue: 0, duration: 1350, useNativeDriver: true }),
        ]),
      ]),
    ]).start();

    // sk-ring-kf: scale .4→5.2; opacity 0→.85(14%)→0; 2.4s, delays .15/.42/.7
    rings.forEach((ring, i) => {
      RNAnimated.sequence([
        RNAnimated.delay(RING_DELAYS[i]),
        RNAnimated.parallel([
          RNAnimated.timing(ring.scale, { toValue: 5.2, duration: 2400, easing: RING_EASE_RN, useNativeDriver: true }),
          RNAnimated.sequence([
            RNAnimated.timing(ring.op, { toValue: 0.85, duration: 336, useNativeDriver: true }),
            RNAnimated.timing(ring.op, { toValue: 0, duration: 2064, useNativeDriver: true }),
          ]),
        ]),
      ]).start();
    });

    // sk-logo-in: scale .62→1 (1.25s), opacity 1 aos 60%; delay .25s
    RNAnimated.sequence([
      RNAnimated.delay(250),
      RNAnimated.parallel([
        RNAnimated.timing(logoScale, { toValue: 1, duration: 1250, easing: POP_EASE_RN, useNativeDriver: true }),
        RNAnimated.timing(logoOp, { toValue: 1, duration: 750, easing: POP_EASE_RN, useNativeDriver: true }),
      ]),
    ]).start();

    // sk-breath: 1↔1.035, 4.2s, delay inicial 2.2s
    RNAnimated.sequence([
      RNAnimated.delay(2200),
      RNAnimated.loop(RNAnimated.sequence([
        RNAnimated.timing(breath, { toValue: 1.035, duration: 2100, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
        RNAnimated.timing(breath, { toValue: 1, duration: 2100, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
      ])),
    ]).start();

    // sk-glow-pulse: opacity .6↔1 + scale .97↔1.05, 3.6s
    RNAnimated.loop(RNAnimated.parallel([
      RNAnimated.sequence([
        RNAnimated.timing(glowOp, { toValue: 1, duration: 1800, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
        RNAnimated.timing(glowOp, { toValue: 0.6, duration: 1800, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
      ]),
      RNAnimated.sequence([
        RNAnimated.timing(glowScale, { toValue: 1.05, duration: 1800, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
        RNAnimated.timing(glowScale, { toValue: 0.97, duration: 1800, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
      ]),
    ])).start();

    // sk-vortex-spin: 360° em 10s, linear
    RNAnimated.loop(RNAnimated.timing(sheenSpin, {
      toValue: 1, duration: 10000, easing: RNEasing.linear, useNativeDriver: true,
    })).start();

    // dots: fade-in .8s aos 2s; bounce 1.25s (40% no pico), delays .18/.36
    RNAnimated.sequence([
      RNAnimated.delay(2000),
      RNAnimated.timing(dotsOp, { toValue: 1, duration: 800, useNativeDriver: true }),
    ]).start();
    dots.forEach((v, i) => {
      RNAnimated.sequence([
        RNAnimated.delay(i * 180),
        RNAnimated.loop(RNAnimated.sequence([
          RNAnimated.timing(v, { toValue: 1, duration: 500, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
          RNAnimated.timing(v, { toValue: 0, duration: 750, easing: RNEasing.inOut(RNEasing.ease), useNativeDriver: true }),
        ])),
      ]).start();
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Aspecto responsivo dos tentáculos ──────────────────────────────────────
  // O rig foi desenhado em 1920×1080 com âncoras logo FORA das bordas 16:9.
  // No celular em pé, o "slice" cortava ~75% da largura: as âncoras laterais
  // caíam centenas de dp fora da tela e o grow parecia "arrastar" o tentáculo
  // de longe até o lugar. Correção exata em qualquer aspecto, em 2 passos:
  //  1. retrato: gira o rig 90° (eixo longo do desenho acompanha o da tela);
  //  2. pina cada âncora na borda VISÍVEL correspondente (translate por membro).
  // Em 16:9 (TV/web cheio) os dois passos viram identidade — igual ao protótipo.
  const portrait = h > w;
  const boxW = portrait ? 1080 : 1920;
  const boxH = portrait ? 1920 : 1080;
  const cover = Math.max(w / boxW, h / boxH);       // escala do "slice"
  const visW = w / cover, visH = h / cover;         // janela visível (coords do box)
  const visX0 = (boxW - visW) / 2, visY0 = (boxH - visH) / 2;
  // Dentro do box: interpola posição relativa; fora (âncora): mantém o offset
  // além da borda, mas da borda VISÍVEL — o tentáculo nasce colado na tela.
  const pin = (v: number, size: number, vis0: number, visSize: number) =>
    v < 0 ? vis0 + v
    : v > size ? vis0 + visSize + (v - size)
    : vis0 + (v / size) * visSize;
  // Rotação de 90° do passo 1 leva (x,y) do desenho para (1080-y, x) no box.
  const limbWrap = (key: string, ax: number, ay: number, child: React.ReactNode) => {
    const bx = portrait ? 1080 - ay : ax;
    const by = portrait ? ax : ay;
    const dx = pin(bx, boxW, visX0, visW) - bx;
    const dy = pin(by, boxH, visY0, visH) - by;
    return (
      <G key={key} x={dx} y={dy}>
        {portrait
          ? <G x={-420} y={420}><G rotation={90} origin="960, 540">{child}</G></G>
          : child}
      </G>
    );
  };

  // Medidas responsivas do protótipo (clamp/vmin do CSS → px)
  const logoW = Math.min(600, Math.max(190, 0.46 * vmin));
  const glowSize = logoW * 1.35;
  const sheenSize = logoW * 0.215;
  const burstSize = 0.08 * vmin;
  const dotSize = Math.min(12, Math.max(8, 0.014 * vmin));
  const dotsMarginTop = Math.min(40, Math.max(20, 0.04 * vmin));

  const sheenRotate = sheenSpin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <RNAnimated.View style={[styles.root, { opacity: rootOpacity }]} pointerEvents="none">
      {/* Fundo + nebulosa + estrelas + motes (o "canvas" do protótipo) */}
      <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="skBg" cx={w * 0.5} cy={h * 0.42} r={Math.max(w, h) * 1.2} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#0c0618" />
            <Stop offset="0.6" stopColor="#06030d" />
            <Stop offset="1" stopColor="#030106" />
          </RadialGradient>
          <RadialGradient id="skStar" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#e0c4ff" stopOpacity={1} />
            <Stop offset="0.35" stopColor="#be78ff" stopOpacity={0.55} />
            <Stop offset="1" stopColor="#aa5aff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={w} height={h} fill="url(#skBg)" />
        <Nebula w={w} h={h} />
        {stars.map((s, i) => (
          <Star key={i} cx={s.x * w} cy={s.y * h} r={s.r * 4} appearMs={s.appearMs} twinkleMs={s.twinkleMs} />
        ))}
        {motes.map((m, i) => (
          <Mote key={i} x={m.x * w} y0={m.y * h} r={m.r} speed={m.speed} h={h} />
        ))}
      </Svg>

      {/* Vignette — entre o fundo e os tentáculos, como no protótipo */}
      <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="skVig" cx={w * 0.5} cy={h * 0.5} rx={w * 0.78} ry={h * 0.74} gradientUnits="userSpaceOnUse">
            <Stop offset="0.3" stopColor="#000000" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0.72} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={w} height={h} fill="url(#skVig)" />
      </Svg>

      {/* Tentáculos — box em pé no retrato + âncoras pinadas na borda visível
          (ver limbWrap); em 16:9 é o viewBox/slice idêntico ao protótipo */}
      <Svg
        width={w} height={h} style={StyleSheet.absoluteFill}
        viewBox={`0 0 ${boxW} ${boxH}`} preserveAspectRatio="xMidYMid slice"
      >
        {BG_LIMBS.map((l) => limbWrap(l.name, l.anim.ax, l.anim.ay,
          <BgLimb anim={l.anim} clock={clock} exit={exit} />))}
        {HERO_LIMBS.map((l) => limbWrap(l.name, l.anim.ax, l.anim.ay,
          <HeroLimb anim={l.anim} clock={clock} exit={exit} />))}
      </Svg>

      {/* Burst radial + anéis de energia */}
      <View style={styles.center} pointerEvents="none">
        <RNAnimated.View
          style={{
            position: 'absolute', width: burstSize, height: burstSize,
            opacity: burstOp, transform: [{ scale: burstScale }],
          }}
        >
          <Svg width={burstSize} height={burstSize}>
            <Defs>
              <RadialGradient id="skBurst" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#e4ccff" stopOpacity={0.95} />
                <Stop offset="0.32" stopColor="#a860f5" stopOpacity={0.55} />
                <Stop offset="0.58" stopColor="#7c33d6" stopOpacity={0.22} />
                <Stop offset="0.72" stopColor="#7c33d6" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={burstSize / 2} cy={burstSize / 2} r={burstSize / 2} fill="url(#skBurst)" />
          </Svg>
        </RNAnimated.View>
        {rings.map((ring, i) => {
          const rs = [140, 100, 180][i];
          return (
            <RNAnimated.View
              key={i}
              style={{
                position: 'absolute', width: rs, height: rs, borderRadius: rs / 2,
                borderWidth: 1.5, borderColor: 'rgba(190,150,255,0.6)',
                opacity: ring.op, transform: [{ scale: ring.scale }],
              }}
            />
          );
        })}
      </View>

      {/* Logo + glow + sheen do vórtice + dots */}
      <View style={styles.center} pointerEvents="none">
        <RNAnimated.View style={{ alignItems: 'center', opacity: logoOp, transform: [{ scale: logoScale }] }}>
          <RNAnimated.View style={{ width: logoW, height: logoW, transform: [{ scale: breath }] }}>
            <RNAnimated.View
              style={{
                position: 'absolute',
                left: logoW / 2 - glowSize / 2, top: logoW * 0.48 - glowSize / 2,
                width: glowSize, height: glowSize,
                opacity: glowOp, transform: [{ scale: glowScale }],
              }}
            >
              <Image
                source={require('../../assets/splash-glow.png')}
                style={{ width: glowSize, height: glowSize }}
                resizeMode="contain"
              />
            </RNAnimated.View>
            <Image
              source={require('../../assets/adaptive-icon.png')}
              style={{ width: logoW, height: logoW }}
              resizeMode="contain"
            />
            {/* Sheen girando sobre a escotilha da marca (49.6%, 41.5%, 21.5%) */}
            <RNAnimated.View
              style={{
                position: 'absolute',
                left: logoW * 0.496 - sheenSize / 2, top: logoW * 0.415 - sheenSize / 2,
                width: sheenSize, height: sheenSize,
                opacity: 0.6, transform: [{ rotate: sheenRotate }],
              }}
            >
              <Svg width={sheenSize} height={sheenSize} viewBox="0 0 100 100">
                <Path d={arcPath(50, 50, 30, 10, 108)} stroke="rgba(220,190,255,0.6)" strokeWidth={38} fill="none" strokeLinecap="round" />
                <Path d={arcPath(50, 50, 30, 160, 250)} stroke="rgba(220,190,255,0.38)" strokeWidth={38} fill="none" strokeLinecap="round" />
                <Path d={arcPath(50, 50, 30, 290, 350)} stroke="rgba(220,190,255,0.5)" strokeWidth={38} fill="none" strokeLinecap="round" />
              </Svg>
            </RNAnimated.View>
          </RNAnimated.View>
          <RNAnimated.View style={{ flexDirection: 'row', gap: 14, marginTop: dotsMarginTop, opacity: dotsOp }}>
            {dots.map((v, i) => (
              <RNAnimated.View
                key={i}
                style={{
                  width: dotSize, height: dotSize, borderRadius: dotSize / 2,
                  backgroundColor: C.purpleBright,
                  opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }),
                  transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -7] }) }],
                }}
              />
            ))}
          </RNAnimated.View>
        </RNAnimated.View>
      </View>
    </RNAnimated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#030106',
    zIndex: 9999,
  },
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
