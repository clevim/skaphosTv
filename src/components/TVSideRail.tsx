// TVSideRail.tsx — navegação principal da TV (Direção A): trilho de ícones à
// esquerda que expande com rótulos quando o foco entra nele. Substitui a TVTopBar.
import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Image, ScrollView, ActivityIndicator, Animated, Easing } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import TVFocusable, { TVFocusableHandle } from './TVFocusable';
import { colors, spacing, radius, fontFamily, shadow } from '../utils/theme';
import { LAUNCH_YEAR } from '../utils/channelUtils';
import { useStore } from '../store/useStore';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useAccentColors } from '../hooks/useAccentColors';
import { IS_WEB, IS_TV } from '../utils/tvDetect';

/** Largura do trilho recolhido: o conteúdo da Home começa depois dela. */
export const RAIL_W = 88;
const RAIL_W_OPEN = 240;
const ITEM_W = RAIL_W - spacing.lg * 2; // 56: ícone centralizado no trilho recolhido

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type NavDef = { key: string; label: string; icon: IconName; iconActive: IconName };

const NAV_BEFORE: NavDef[] = [
  { key: 'search',    label: 'Buscar',    icon: 'search-outline',   iconActive: 'search' },
  { key: 'home',      label: 'Início',    icon: 'home-outline',     iconActive: 'home' },
  { key: 'favorites', label: 'Favoritos', icon: 'star-outline',     iconActive: 'star' },
  { key: 'live',      label: 'Ao vivo',   icon: 'tv-outline',       iconActive: 'tv' },
  { key: 'epg',       label: 'Guia',      icon: 'calendar-outline', iconActive: 'calendar' },
  { key: 'movies',    label: 'Filmes',    icon: 'film-outline',     iconActive: 'film' },
  { key: 'series',    label: 'Séries',    icon: 'albums-outline',   iconActive: 'albums' },
];
const NAV_AFTER: NavDef[] = [
  { key: 'year', label: String(LAUNCH_YEAR), icon: 'sparkles-outline', iconActive: 'sparkles' },
];

interface Props {
  active: string;
  /** Sem handler: navega sozinho (Home na aba pedida, Guia, Ajustes). */
  onNavPress?: (key: string) => void;
  onSettingsPress?: () => void;
  jellyfinSources?: Array<{ id: string; serverName?: string; name: string }>;
}

function RailItem({ item, active, open, fade, onPress, itemRef, onRailFocus, onRailBlur }: {
  item: NavDef;
  active: boolean;
  open: boolean;
  fade: Animated.Value;
  onPress: () => void;
  itemRef?: React.Ref<TVFocusableHandle>;
  onRailFocus: (isActive: boolean) => void;
  onRailBlur: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const { accent } = useAccentColors();
  const tint = focused || active ? colors.text1 : colors.text2;
  return (
    <TVFocusable
      ref={itemRef}
      accessibilityLabel={item.label}
      onPress={onPress}
      onFocus={() => { setFocused(true); onRailFocus(active); }}
      onBlur={() => { setFocused(false); onRailBlur(); }}
      style={[styles.item, open && styles.itemOpen, active && styles.itemActive]}
      focusScale={1}
      borderRadius={radius.full}
    >
      <Ionicons name={active ? item.iconActive : item.icon} size={22} color={active && !focused ? accent : tint} />
      {open && (
        <Animated.Text numberOfLines={1} style={[styles.label, { color: tint }, (active || focused) && styles.labelStrong, labelIn(fade)]}>
          {item.label}
        </Animated.Text>
      )}
    </TVFocusable>
  );
}

export default function TVSideRail({ active, onNavPress, onSettingsPress, jellyfinSources }: Props) {
  const { accent } = useAccentColors();
  const navigation = useNavigation<any>();
  const goNav = onNavPress ?? ((key: string) => (key === 'epg' ? navigation.navigate('EPG') : navigation.navigate('Home', { tab: key })));
  const goSettings = onSettingsPress ?? (() => navigation.navigate('Settings'));
  const sources = useStore(s => s.sources);
  const jfSources = jellyfinSources ?? sources.filter(s => s.type === 'jellyfin');
  const [open, setOpen] = useState(false);

  // Abrir/fechar animado só com transform/opacity (driver nativo): animar a
  // largura relayoutaria o trilho a cada quadro e engasga no Fire Stick.
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, {
      toValue: open ? 1 : 0,
      duration: open ? 180 : 140,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: !IS_WEB,
    }).start();
  }, [open]);

  // Relógio só com a tela visível (cada batida re-renderiza o trilho).
  const [clock, setClock] = useState('');
  const isFocused = useIsFocused();
  const showClock = useStore(s => s.settings.showClock);
  useEffect(() => {
    if (!isFocused || !showClock) return;
    const tick = () => setClock(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, [isFocused, showClock]);

  // Foco entrando no trilho (← vindo do conteúdo) cai na aba atual, não no item
  // mais próximo. ↑/↓ dentro do trilho não passam por aqui (blur recente).
  // O trilho fecha quando o foco sai dele e nenhum item o recebe em seguida.
  const activeRef = useRef<TVFocusableHandle>(null);
  const lastBlur = useRef(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  const onRailBlur = () => {
    lastBlur.current = Date.now();
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };
  const onRailFocus = (isActive: boolean) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    const entering = Date.now() - lastBlur.current > 200;
    lastBlur.current = Date.now();
    setOpen(true);
    if (entering && !isActive) activeRef.current?.focus();
  };

  const showEpg = useStore(s => s.settings.showEpg);
  const bgLoad = useStore(s => s.bgLoad);
  const items: NavDef[] = [
    ...NAV_BEFORE.filter(i => i.key !== 'epg' || showEpg),
    ...jfSources.map(s => ({
      key: `jf-${s.id}`, label: s.serverName || s.name, icon: 'server-outline' as IconName, iconActive: 'server' as IconName,
    })),
    ...NAV_AFTER,
  ];
  const settingsItem: NavDef = { key: 'settings', label: 'Ajustes', icon: 'settings-outline', iconActive: 'settings' };

  return (
    <View
      style={[styles.rail, open && styles.railOpen]}
      // Web com mouse: passar por cima não gera foco, então abre no hover.
      {...(IS_WEB ? { onMouseEnter: () => setOpen(true), onMouseLeave: () => setOpen(false) } as any : null)}
    >
      {/* Fundo do trilho: painel na largura aberta que desliza por baixo dos itens. */}
      <Animated.View pointerEvents="none" style={[styles.backdrop, {
        transform: [{ translateX: fade.interpolate({ inputRange: [0, 1], outputRange: [RAIL_W - RAIL_W_OPEN, 0] }) }],
      }]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdropShadow, { opacity: fade }]} />
      </Animated.View>
      <View style={[styles.brand, open && styles.itemOpen]}>
        <View style={styles.logoIcon}>
          <Image source={require('../../assets/icon.png')} style={styles.logoImg} resizeMode="cover" />
        </View>
        {open && (
          <Animated.Text style={[styles.logoText, labelIn(fade)]}>Skaphos<Text style={{ color: accent }}>·</Text>TV</Animated.Text>
        )}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {items.map(item => (
          <RailItem
            key={item.key}
            item={item}
            open={open}
            fade={fade}
            active={item.key === active}
            itemRef={item.key === active ? activeRef : undefined}
            onRailFocus={onRailFocus}
            onRailBlur={onRailBlur}
            onPress={() => goNav(item.key)}
          />
        ))}
      </ScrollView>

      <View style={styles.bottom}>
        {/* Fonte nova trazendo filmes/séries em segundo plano */}
        {!!bgLoad && (
          <View accessibilityLabel={`Carregando ${bgLoad}`} style={[styles.bgLoad, open && styles.itemOpen]}>
            <ActivityIndicator size="small" color={accent} />
            {open && <Text numberOfLines={2} style={styles.bgLoadText}>Carregando {bgLoad}</Text>}
          </View>
        )}
        {showClock && !!clock && <Text style={[styles.clock, open && styles.clockOpen]}>{clock}</Text>}
        <RailItem
          item={settingsItem}
          open={open}
          fade={fade}
          active={active === 'settings'}
          itemRef={active === 'settings' ? activeRef : undefined}
          onRailFocus={onRailFocus}
          onRailBlur={onRailBlur}
          onPress={goSettings}
        />
      </View>
    </View>
  );
}

/**
 * Envolve uma tela de TV com o trilho (mesma navegação em todo o app). Fora da TV
 * devolve a tela intacta. `active` marca o item do trilho ('' = nenhum).
 */
export function withTVRail<P extends object>(Screen: React.ComponentType<P>, active: string): React.ComponentType<P> {
  if (!IS_TV) return Screen;
  return function Railed(props: P) {
    return (
      <View style={styles.railedRoot}>
        <View style={styles.railedBody}><Screen {...props} /></View>
        <TVSideRail active={active} />
      </View>
    );
  };
}

/** Rótulo entrando: fade + deslize curto, junto com o painel. */
const labelIn = (fade: Animated.Value) => ({
  opacity: fade,
  transform: [{ translateX: fade.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }],
});

const styles = StyleSheet.create({
  railedRoot: { flex: 1, backgroundColor: colors.bg0 },
  railedBody: { flex: 1, marginLeft: RAIL_W },
  // Absoluto: ao abrir, cobre o conteúdo em vez de empurrá-lo (sem relayout da Home).
  rail: {
    position: 'absolute', top: 0, bottom: 0, left: 0,
    width: RAIL_W,
    zIndex: 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
  },
  railOpen: { width: RAIL_W_OPEN },
  backdrop: {
    position: 'absolute', top: 0, bottom: 0, left: 0, width: RAIL_W_OPEN,
    backgroundColor: colors.bg0, borderRightWidth: 1, borderRightColor: colors.bg2,
  },
  // Sombra só aparece aberto (opacity animada; sombra em si não anima no nativo).
  backdropShadow: { backgroundColor: colors.bg0, ...shadow.floating },
  brand: { width: ITEM_W, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: spacing.lg },
  logoIcon: {
    width: 32, height: 32, borderRadius: 9, overflow: 'hidden',
    borderWidth: 1, borderColor: 'rgba(167,139,250,0.25)', backgroundColor: colors.bg0,
  },
  logoImg: { width: 46, height: 46, marginTop: -7, marginLeft: -7 },
  logoText: { fontSize: 15, fontFamily: fontFamily.semiBold, color: colors.text1, letterSpacing: 1.5, textTransform: 'uppercase' },

  // Folga lateral: o anel de foco desenha fora do item e o ScrollView o cortava.
  scroll: { flex: 1, minHeight: 0, marginHorizontal: -4 },
  list: { gap: 4, paddingHorizontal: 4, paddingVertical: 4 },
  item: {
    width: ITEM_W, height: 44,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: (ITEM_W - 22) / 2, // ícone fica no mesmo x aberto ou fechado
    gap: 14,
    borderRadius: radius.full,
  },
  itemOpen: { width: RAIL_W_OPEN - spacing.lg * 2, justifyContent: 'flex-start' },
  itemActive: { backgroundColor: colors.accentSoft },
  label: { flex: 1, fontSize: 16, fontFamily: fontFamily.medium },
  labelStrong: { fontFamily: fontFamily.semiBold },

  bottom: { gap: 6, paddingTop: spacing.sm },
  bgLoad: { width: ITEM_W, minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: (ITEM_W - 20) / 2 },
  bgLoadText: { flex: 1, fontSize: 13, fontFamily: fontFamily.medium, color: colors.text2 },
  clock: { width: ITEM_W, textAlign: 'center', fontSize: 13, fontFamily: fontFamily.medium, color: colors.text2, fontVariant: ['tabular-nums'] },
  clockOpen: { width: undefined, textAlign: 'left', paddingLeft: (ITEM_W - 22) / 2 },
});
