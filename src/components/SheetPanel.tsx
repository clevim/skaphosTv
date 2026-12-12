/**
 * Painel dos sheets do player com entrada animada: desliza da direita (TV/web)
 * ou sobe de baixo (celular). Só transform/opacity no driver nativo.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleProp, ViewStyle } from 'react-native';
import { IS_MOBILE, IS_WEB } from '../utils/tvDetect';
import { useReducedMotion } from '../utils/reducedMotion';

export default function SheetPanel({ style, children, from }: {
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
  /** Padrão: 'bottom' no celular, 'right' na TV/web. 'scale' = diálogo central. */
  from?: 'right' | 'bottom' | 'scale';
}) {
  const a = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  const dir = from ?? (IS_MOBILE ? 'bottom' : 'right');
  useEffect(() => {
    if (reduced) { a.setValue(1); return; }
    Animated.timing(a, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: !IS_WEB }).start();
  }, []);
  const t = (o: number) => a.interpolate({ inputRange: [0, 1], outputRange: [o, 0] });
  const transform = dir === 'right' ? [{ translateX: t(60) }]
    : dir === 'bottom' ? [{ translateY: t(80) }]
    : [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) }];
  return <Animated.View style={[style, { opacity: a, transform }]}>{children}</Animated.View>;
}
