/**
 * Controles compartilhados (DESIGN.md §5): botão, switch, opção (rádio/check),
 * campo de texto e modal. Antes cada tela desenhava os seus — 4 estilos de
 * botão, 3 de modal, Switch nativo cinza no Android. Tudo aqui passa pelo
 * TVFocusable (contrato de foco do D-pad) e anima só transform/opacity com o
 * driver nativo: nada de animar cor/largura, que relayouta e engasga no Fire Stick.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TextInputProps, StyleSheet, Animated, Easing, Modal,
  ActivityIndicator, StyleProp, ViewStyle, ScrollView, Pressable,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import TVFocusable from '../TVFocusable';
import { colors, radius, spacing, fontFamily, fontSize, shadow } from '../../utils/theme';
import { useAccentColors } from '../../hooks/useAccentColors';
import { useReducedMotion } from '../../utils/reducedMotion';
import { IS_TV, IS_WEB, IS_MOBILE } from '../../utils/tvDetect';

const ND = !IS_WEB; // useNativeDriver: RN-web não tem módulo nativo
type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Valor animado 0↔1 que segue `on` (mola curta; instantâneo com movimento reduzido). */
function useToggleAnim(on: boolean) {
  const a = useRef(new Animated.Value(on ? 1 : 0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) { a.setValue(on ? 1 : 0); return; }
    Animated.spring(a, { toValue: on ? 1 : 0, speed: 24, bounciness: 6, useNativeDriver: ND }).start();
  }, [on, reduced]);
  return a;
}

// ── SkButton ───────────────────────────────────────────────────────────────
export type SkButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function SkButton({
  label, onPress, variant = 'secondary', icon, loading, disabled, hasTVPreferredFocus,
  style, size = 'md', accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: SkButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  hasTVPreferredFocus?: boolean;
  style?: StyleProp<ViewStyle>;
  size?: 'md' | 'lg';
  accessibilityLabel?: string;
}) {
  const { accent, accent2 } = useAccentColors();
  const bg = variant === 'primary' ? { backgroundColor: accent }
    : variant === 'danger' ? b.danger
    : variant === 'ghost' ? null
    : b.secondary;
  // Foco clareia (nunca escurece): primário vai pro tom claro do acento.
  const focus = variant === 'primary' ? { backgroundColor: accent2 }
    : variant === 'danger' ? { backgroundColor: '#ef4444' }
    : undefined;
  const fg = variant === 'primary' ? colors.textInverse
    : variant === 'danger' ? colors.white
    : variant === 'ghost' ? colors.text2
    : colors.text1;
  return (
    <TVFocusable
      onPress={loading ? undefined : onPress}
      disabled={disabled}
      hasTVPreferredFocus={hasTVPreferredFocus}
      accessibilityLabel={accessibilityLabel ?? label}
      borderRadius={radius.lg}
      focusStyle={focus}
      style={[b.base, size === 'lg' && b.lg, bg, disabled && b.disabled, style]}
    >
      {loading
        ? <ActivityIndicator size="small" color={fg} />
        : icon ? <Ionicons name={icon} size={size === 'lg' ? 20 : 18} color={fg} /> : null}
      <Text numberOfLines={1} style={[b.text, size === 'lg' && b.textLg, { color: fg }]}>{label}</Text>
    </TVFocusable>
  );
}

const b = StyleSheet.create({
  base: {
    minHeight: IS_TV ? 52 : 48,
    paddingHorizontal: IS_TV ? 24 : 20,
    borderRadius: radius.lg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  lg: { minHeight: IS_TV ? 60 : 54, paddingHorizontal: 28 },
  secondary: { backgroundColor: colors.bg2, borderWidth: 1, borderColor: colors.border },
  danger: { backgroundColor: '#dc2626' }, // red 600: texto branco ≥ 4.5:1
  disabled: { opacity: 0.6 },
  text: { fontSize: fontSize.md, fontFamily: fontFamily.semiBold, flexShrink: 1 },
  textLg: { fontSize: IS_TV ? 18 : 16 },
});

// ── SkSwitch (visual) ──────────────────────────────────────────────────────
// Só desenha: quem recebe foco/toque é a linha inteira (alvo grande no D-pad,
// em vez do Switch nativo minúsculo e cinza do Android).
const SW_W = IS_TV ? 52 : 46, SW_H = IS_TV ? 30 : 28, SW_K = SW_H - 8;

export function SkSwitch({ on }: { on: boolean }) {
  const { accent } = useAccentColors();
  const a = useToggleAnim(on);
  return (
    <View style={sw.track} accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <Animated.View style={[StyleSheet.absoluteFill, sw.fill, { backgroundColor: accent, opacity: a }]} />
      <Animated.View style={[sw.knob, {
        backgroundColor: on ? colors.textInverse : colors.text1,
        transform: [
          { translateX: a.interpolate({ inputRange: [0, 1], outputRange: [0, SW_W - SW_K - 8] }) },
          { scale: a.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.85, 1] }) },
        ],
      }]} />
    </View>
  );
}

const sw = StyleSheet.create({
  track: {
    width: SW_W, height: SW_H, borderRadius: SW_H / 2, padding: 4,
    // off: text3 dá ≥3:1 contra o card (WCAG 1.4.11)
    backgroundColor: colors.bg3, borderWidth: 1.5, borderColor: colors.text3,
    justifyContent: 'center', overflow: 'hidden',
  },
  fill: { borderRadius: SW_H / 2 },
  knob: { width: SW_K - 3, height: SW_K - 3, borderRadius: SW_K },
});

// ── SkOption (rádio / check) ───────────────────────────────────────────────
export function SkOption({
  label, sub, selected, onPress, kind = 'radio', swatch, hasTVPreferredFocus, right,
}: {
  label: string;
  sub?: string;
  selected: boolean;
  onPress: () => void;
  kind?: 'radio' | 'check';
  swatch?: string;
  hasTVPreferredFocus?: boolean;
  right?: React.ReactNode;
}) {
  const { accent } = useAccentColors();
  const a = useToggleAnim(selected);
  return (
    <TVFocusable
      onPress={onPress}
      hasTVPreferredFocus={hasTVPreferredFocus}
      accessibilityLabel={label}
      focusScale={1}
      borderRadius={radius.md}
      style={[op.row, selected && { backgroundColor: colors.accentSoft }]}
    >
      <View style={[kind === 'radio' ? op.radio : op.check, { borderColor: selected ? accent : colors.text3 }]}>
        <Animated.View style={[kind === 'radio' ? op.dot : op.checkFill, {
          backgroundColor: accent,
          opacity: a,
          transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }],
        }]}>
          {kind === 'check' && <Ionicons name="checkmark" size={14} color={colors.textInverse} />}
        </Animated.View>
      </View>
      {swatch && <View style={[op.swatch, { backgroundColor: swatch }]} />}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[op.label, selected && op.labelOn]}>{label}</Text>
        {!!sub && <Text numberOfLines={2} style={op.sub}>{sub}</Text>}
      </View>
      {right}
    </TVFocusable>
  );
}

const op = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    minHeight: IS_TV ? 56 : 52, paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: radius.md,
  },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  check: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  checkFill: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  label: { fontSize: IS_TV ? 17 : 15, fontFamily: fontFamily.medium, color: colors.text2 },
  labelOn: { color: colors.text1, fontFamily: fontFamily.semiBold },
  sub: { fontSize: 13, fontFamily: fontFamily.regular, color: colors.text3, marginTop: 2 },
});

// ── SkListItem (ação em lista: ícone + texto + chevron) ────────────────────
export function SkListItem({ icon, label, sub, onPress, hasTVPreferredFocus, tone }: {
  icon: IconName;
  label: string;
  sub?: string;
  onPress: () => void;
  hasTVPreferredFocus?: boolean;
  tone?: 'danger';
}) {
  const { accent } = useAccentColors();
  const tint = tone === 'danger' ? colors.red : accent;
  return (
    <TVFocusable onPress={onPress} hasTVPreferredFocus={hasTVPreferredFocus} accessibilityLabel={label}
      focusScale={1} borderRadius={radius.md} style={op.row}>
      <View style={[li.icon, { backgroundColor: tone === 'danger' ? 'rgba(239,68,68,0.14)' : colors.accentSoft }]}>
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[op.label, { color: tone === 'danger' ? colors.red : colors.text1 }]}>{label}</Text>
        {!!sub && <Text numberOfLines={2} style={op.sub}>{sub}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.text3} />
    </TVFocusable>
  );
}

const li = StyleSheet.create({
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});

// ── SkField ────────────────────────────────────────────────────────────────
export const SkField = React.forwardRef<TextInput, TextInputProps & {
  label?: string; hint?: string; error?: string; icon?: IconName; right?: React.ReactNode;
}>(function SkField({ label, hint, error, icon, right, style, onFocus, onBlur, ...input }, ref) {
  const { accent } = useAccentColors();
  const [focused, setFocused] = useState(false);
  return (
    <View style={fl.wrap}>
      {!!label && <Text style={fl.label}>{label}</Text>}
      <View style={[
        fl.box,
        focused && { borderColor: accent, backgroundColor: colors.accentSoft },
        !!error && { borderColor: colors.red },
      ]}>
        {icon && <Ionicons name={icon} size={18} color={focused ? accent : colors.text3} />}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.text3}
          selectionColor={accent}
          cursorColor={accent}
          {...input}
          onFocus={e => { setFocused(true); onFocus?.(e); }}
          onBlur={e => { setFocused(false); onBlur?.(e); }}
          style={[fl.input, IS_WEB && ({ outlineStyle: 'none' } as any), style]}
        />
        {right}
      </View>
      {!!(error || hint) && <Text style={[fl.hint, !!error && { color: colors.red }]}>{error || hint}</Text>}
    </View>
  );
});

const fl = StyleSheet.create({
  wrap: { gap: 6 },
  label: { fontSize: 12, fontFamily: fontFamily.medium, color: colors.text2, letterSpacing: 0.5, textTransform: 'uppercase' },
  box: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    minHeight: IS_TV ? 56 : 50, paddingHorizontal: 16,
    backgroundColor: colors.bg1, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md,
  },
  input: { flex: 1, fontSize: IS_TV ? 17 : 15, fontFamily: fontFamily.regular, color: colors.text1, paddingVertical: 12 },
  hint: { fontSize: 12, fontFamily: fontFamily.regular, color: colors.text3 },
});

// ── SkModal ────────────────────────────────────────────────────────────────
// Diálogo centralizado (TV/web) ou folha que sobe de baixo (celular). Entra com
// fade do fundo + mola do cartão e SAI animado também: o Modal só desmonta
// depois que a saída termina.
export function SkModal({
  visible, onClose, title, subtitle, children, actions, maxWidth = 480, scroll, sheet = IS_MOBILE,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children?: React.ReactNode;
  /** Rodapé de botões (SkButton), lado a lado; quebram linha se não couberem. */
  actions?: React.ReactNode;
  maxWidth?: number;
  /** Conteúdo longo: rola dentro do cartão. */
  scroll?: boolean;
  sheet?: boolean;
}) {
  const [mounted, setMounted] = useState(visible);
  const a = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (visible) setMounted(true);
    // Só desmonta se a SAÍDA terminou: reabrir no meio dela interrompe o timing
    // (finished=false) e não pode mais esconder o modal que acabou de abrir.
    if (reduced) { a.setValue(visible ? 1 : 0); if (!visible) setMounted(false); return; }
    const anim = visible
      ? Animated.spring(a, { toValue: 1, speed: 18, bounciness: 5, useNativeDriver: ND })
      : Animated.timing(a, { toValue: 0, duration: 140, easing: Easing.in(Easing.cubic), useNativeDriver: ND });
    anim.start(({ finished }) => { if (finished && !visible) setMounted(false); });
  }, [visible, reduced]);
  if (!mounted) return null;

  const card = {
    opacity: a.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
    transform: sheet
      ? [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }]
      : [
          { translateY: a.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          { scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
        ],
  };
  return (
    // Fechando: ignora toques e Voltar (evita duplo disparo durante os 140 ms).
    <Modal visible transparent animationType="none" onRequestClose={visible ? onClose : () => {}} statusBarTranslucent>
      <View style={[md.root, sheet && md.rootSheet]} pointerEvents={visible ? 'auto' : 'none'}>
        <Animated.View style={[StyleSheet.absoluteFill, md.backdrop, { opacity: a }]}>
          {/* Toque fora fecha (celular/web). Na TV o Voltar do controle faz isso. */}
          {!IS_TV && <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />}
        </Animated.View>
        <Animated.View style={[md.card, sheet ? md.cardSheet : { maxWidth }, card]}>
          {sheet && <View style={md.grabber} />}
          {!!title && <Text style={md.title}>{title}</Text>}
          {!!subtitle && <Text style={md.subtitle}>{subtitle}</Text>}
          {children != null && (
            // Sempre rolável e encolhível: em tela baixa (celular deitado) o corpo
            // encolhe e rola, e as ações nunca saem da tela.
            <ScrollView
              style={scroll ? md.scroll : md.body}
              contentContainerStyle={scroll ? md.scrollInner : undefined}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={!!scroll}
            >
              {children}
            </ScrollView>
          )}
          {actions && <View style={md.actions}>{actions}</View>}
        </Animated.View>
      </View>
    </Modal>
  );
}

const md = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: IS_TV ? spacing.xl : spacing.md },
  rootSheet: { justifyContent: 'flex-end', padding: 0 },
  backdrop: { backgroundColor: 'rgba(5,4,9,0.78)' },
  card: {
    ...shadow.floating,
    width: '100%',
    maxHeight: '88%',
    backgroundColor: colors.bg1,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    // Fio de luz no topo: relevo tátil do "casco" sem vidro decorativo.
    borderTopColor: 'rgba(196,181,253,0.18)',
    padding: IS_TV ? spacing.xxl : spacing.xl,
    gap: spacing.md,
  },
  cardSheet: {
    maxWidth: 640, alignSelf: 'center',
    borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderBottomWidth: 0,
    paddingTop: spacing.md, paddingBottom: spacing.xxl,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.bg3, marginBottom: spacing.sm },
  title: { fontSize: IS_TV ? 24 : 20, fontFamily: fontFamily.bold, color: colors.text1, letterSpacing: -0.4 },
  subtitle: { fontSize: fontSize.md, fontFamily: fontFamily.regular, color: colors.text2, lineHeight: 22, marginTop: -4 },
  body: { flexGrow: 0, flexShrink: 1 },
  scroll: { flexGrow: 0, flexShrink: 1, marginHorizontal: -8 },
  scrollInner: { paddingHorizontal: 8, paddingVertical: 4, gap: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
});
