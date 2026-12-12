// BottomTabBar.tsx — Mobile bottom tab bar matching MTabBar design
import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { IS_WEB } from '../utils/tvDetect';
import { useAccentColors } from '../hooks/useAccentColors';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import TVFocusable from './TVFocusable';
import { colors } from '../utils/theme';
import { LAUNCH_YEAR } from '../utils/channelUtils';

// Abas fixas = trilho da TV (inclusive o ano corrente). Busca e Guia ficam no TopHeader.
const STATIC_TABS_BEFORE = [
  { id: 'home',      label: 'Início',      icon: 'home-outline',   activeIcon: 'home'   },
  { id: 'live',      label: 'Ao vivo',     icon: 'tv-outline',     activeIcon: 'tv'     },
  { id: 'movies',    label: 'Filmes',      icon: 'film-outline',   activeIcon: 'film'   },
  { id: 'series',    label: 'Séries',      icon: 'albums-outline', activeIcon: 'albums' },
  { id: 'year',      label: LAUNCH_YEAR,   icon: 'sparkles-outline', activeIcon: 'sparkles' },
];

const STATIC_TABS_AFTER = [
  { id: 'favorites', label: 'Minha lista', icon: 'star-outline',   activeIcon: 'star'   },
];

interface Props {
  active: string;
  onPress: (id: string) => void;
  jellyfinSources?: Array<{ id: string; serverName?: string; name: string }>;
}

/** Fundo da aba ativa: cresce do centro ao ativar (driver nativo, sem relayout). */
function PillBg({ on }: { on: boolean }) {
  const a = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(a, { toValue: on ? 1 : 0, speed: 22, bounciness: 5, useNativeDriver: !IS_WEB }).start();
  }, [on]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.pillBg, {
        opacity: a,
        transform: [{ scaleX: a.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
      }]}
    />
  );
}

export default function BottomTabBar({ active, onPress, jellyfinSources }: Props) {
  const { accent } = useAccentColors();
  const tabs = [
    ...STATIC_TABS_BEFORE,
    ...(jellyfinSources ?? []).map(s => ({
      id: `jf-${s.id}`,
      label: s.serverName || s.name,
      icon: 'play-circle-outline',
      activeIcon: 'play-circle',
    })),
    ...STATIC_TABS_AFTER,
  ];

  return (
    <View style={styles.container} pointerEvents="box-none">
      <LinearGradient
        colors={['transparent', 'rgba(10,8,16,0.9)', colors.bg0]}
        locations={[0, 0.35, 1]}
        style={styles.gradient}
        pointerEvents="none"
      />
      <View style={styles.bar}>
        <View style={styles.row}>
          {tabs.map(t => {
            const on = t.id === active;
            return (
              <TVFocusable
                key={t.id}
                accessibilityLabel={t.label}
                onPress={() => onPress(t.id)}
                style={styles.tab}
              >
                <View style={styles.pill}>
                  <PillBg on={on} />
                  <Ionicons
                    name={(on ? t.activeIcon : t.icon) as any}
                    size={20}
                    color={on ? accent : colors.text3}
                  />
                </View>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.label, on && styles.labelActive]}>
                  {t.label}
                </Text>
              </TVFocusable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  gradient: {
    position: 'absolute',
    top: -30,
    left: 0,
    right: 0,
    height: 30,
  },
  bar: {
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: colors.bg0,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  // Abas dividem a largura (máx. 480 centralizado em tablet/paisagem).
  row: {
    flexDirection: 'row',
    paddingHorizontal: 6,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  // maxWidth: com fontes Jellyfin extras (>5 abas) a pílula encolhe com a aba.
  pillBg: { borderRadius: 14, backgroundColor: colors.accentSoft },
  pill: {
    width: 52, maxWidth: '100%', height: 28, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    // 48dp é o mínimo de alvo de toque do Material. Com ícone 20 + rótulo 13 +
    // gap, o padding de 4 deixava a aba em ~44dp — o TopHeader já resolvia o
    // mesmo problema com hitSlop, aqui faltava.
    minHeight: 48,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.text3,
    letterSpacing: 0.2,
  },
  labelActive: {
    color: colors.text1,
    fontWeight: '600',
  },
});
