// WrappedModal.tsx — resumo "Wrapped" do ano, calculado sob demanda a partir
// de usageStats + watchProgress (ver computeWrapped). Grade de números
// grandes, um por cartão; casca e animação vêm do SkModal.
import React, { useRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, spacing, fontSize, radius, fontFamily } from '../utils/theme';
import { useAccentColors } from '../hooks/useAccentColors';
import { SkModal, SkButton } from './sk';
import { formatWatchTime, WrappedSummary } from '../store/usageStats';

interface Props {
  visible: boolean;
  summary: WrappedSummary | null;
  onClose: () => void;
}

export default function WrappedModal({ visible, summary, onClose }: Props) {
  const ac = useAccentColors();
  // Último resumo fica guardado: o pai zera summary ao fechar e o modal ainda
  // precisa do conteúdo durante a saída animada.
  const last = useRef<WrappedSummary | null>(null);
  if (summary) last.current = summary;
  summary = last.current;
  if (!summary) return null;
  const hasData = summary.itemsWatched > 0 || summary.totalWatchSeconds > 0;
  const n = summary.itemsWatched;
  const stats: { icon: string; value: string; label: string }[] = [
    { icon: 'time-outline', value: formatWatchTime(summary.totalWatchSeconds), label: 'assistidos ao todo' },
    { icon: 'checkmark-done-outline', value: String(n), label: `título${n !== 1 ? 's' : ''} concluído${n !== 1 ? 's' : ''}` },
  ];
  if (summary.topGenre) stats.push({ icon: 'film-outline', value: summary.topGenre, label: 'gênero favorito' });
  if (summary.topChannel) stats.push({ icon: 'tv-outline', value: summary.topChannel.name, label: `mais assistido · ${summary.topChannel.count}x` });

  return (
    <SkModal
      visible={visible}
      onClose={onClose}
      maxWidth={520}
      title={`Seu ${summary.year} no SkaphosTV`}
      subtitle={hasData ? undefined : `Ainda sem dados em ${summary.year}. Assista um pouco mais e volte aqui.`}
      actions={<SkButton label="Fechar" onPress={onClose} hasTVPreferredFocus={visible} style={{ flex: 1 }} />}
    >
      {hasData && (
        <View style={styles.grid}>
          {stats.map((s, i) => (
            <View key={s.label} style={[styles.cell, i === 0 && { backgroundColor: ac.accentSoft, borderColor: 'transparent' }]}>
              <Ionicons name={s.icon as any} size={18} color={i === 0 ? ac.accent : colors.text3} />
              <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>{s.value}</Text>
              <Text style={styles.label}>{s.label}</Text>
            </View>
          ))}
        </View>
      )}
    </SkModal>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  cell: {
    flexGrow: 1, flexBasis: '45%', gap: 4, padding: spacing.md,
    borderRadius: radius.lg, backgroundColor: colors.bg2, borderWidth: 1, borderColor: colors.border,
  },
  value: { fontSize: fontSize.xl, fontFamily: fontFamily.bold, color: colors.text1, fontVariant: ['tabular-nums'], marginTop: 4 },
  label: { fontSize: fontSize.xs, fontFamily: fontFamily.medium, color: colors.text3 },
});
