/**
 * ExpandableText — texto com "ver mais".
 *  • Mobile: expande/recolhe inline (numberOfLines).
 *  • TV: abre um modal com a sinopse completa (evita quebrar layouts fixos e
 *    funciona bem no 10-foot UI).
 * A necessidade do "ver mais" é detectada por tamanho do texto (robusto em
 * Android/TV, onde onTextLayout às vezes não reporta as linhas).
 */
import React, { useState } from 'react';
import { Text, Pressable, StyleSheet, StyleProp, TextStyle } from 'react-native';
import TVFocusable from './TVFocusable';
import { IS_TV } from '../utils/tvDetect';
import { colors, fontFamily } from '../utils/theme';
import { SkModal, SkButton } from './sk';

interface Props {
  text: string;
  style?: StyleProp<TextStyle>;
  collapsedLines?: number;
  toggleStyle?: StyleProp<TextStyle>;
  title?: string;
}

// ~40 caracteres por linha (conservador) — se passar disso, vale o "ver mais"
const CHARS_PER_LINE = 40;

export default function ExpandableText({ text, style, collapsedLines = 4, toggleStyle, title }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [modal, setModal] = useState(false);

  const needsToggle = text.trim().length > collapsedLines * CHARS_PER_LINE;

  if (!needsToggle) {
    return <Text style={style} numberOfLines={collapsedLines}>{text}</Text>;
  }

  const hint = (label: string) => (
    <Text style={[s.toggle, toggleStyle]}>{label}</Text>
  );

  // ── TV: modal com sinopse completa ──────────────────────────────
  if (IS_TV) {
    return (
      <>
        <TVFocusable onPress={() => setModal(true)} focusScale={1} borderRadius={6} style={{ alignSelf: 'stretch' }}>
          <Text style={style} numberOfLines={collapsedLines}>{text}</Text>
          {hint('ver mais')}
        </TVFocusable>

        <SkModal
          visible={modal}
          onClose={() => setModal(false)}
          title={title}
          maxWidth={760}
          scroll
          actions={<SkButton label="Fechar" onPress={() => setModal(false)} hasTVPreferredFocus={modal} />}
        >
          <Text style={[style, s.fullText]}>{text}</Text>
        </SkModal>
      </>
    );
  }

  // ── Mobile: expand inline ───────────────────────────────────────
  return (
    <Pressable onPress={() => setExpanded(v => !v)}>
      <Text style={style} numberOfLines={expanded ? undefined : collapsedLines}>{text}</Text>
      {hint(expanded ? 'ver menos' : 'ver mais')}
    </Pressable>
  );
}

const s = StyleSheet.create({
  // Neutro: "ver mais" é affordance, não destaque — o acento fica pras ações.
  toggle: { color: colors.text2, marginTop: 6, fontFamily: fontFamily.semiBold, fontSize: 13 },
  fullText: { color: colors.text1 },
});
