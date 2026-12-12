// AchievementsModal.tsx — lista de conquistas (achievements.ts) com barra de
// progresso. Casca e animação vêm do SkModal.
import React, { useRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, spacing, fontSize, fontFamily } from '../utils/theme';
import { useAccentColors } from '../hooks/useAccentColors';
import { SkModal, SkButton } from './sk';
import { Achievement } from '../utils/achievements';

interface Props {
  visible: boolean;
  achievements: Achievement[];
  onClose: () => void;
}

export default function AchievementsModal({ visible, achievements, onClose }: Props) {
  const ac = useAccentColors();
  // Mantém a última lista durante a saída animada (o pai passa [] ao fechar).
  const last = useRef(achievements);
  if (achievements.length) last.current = achievements;
  achievements = last.current;
  const unlocked = achievements.filter(a => a.unlocked).length;
  const pct = achievements.length ? unlocked / achievements.length : 0;
  // Desbloqueadas primeiro: o que já foi conquistado é o que a pessoa quer ver.
  const sorted = [...achievements].sort((a, b) => Number(b.unlocked) - Number(a.unlocked));

  return (
    <SkModal
      visible={visible}
      onClose={onClose}
      title="Conquistas"
      subtitle={`${unlocked} de ${achievements.length} desbloqueadas`}
      scroll
      actions={<SkButton label="Fechar" onPress={onClose} hasTVPreferredFocus={visible} style={{ flex: 1 }} />}
    >
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(pct * 100)}%`, backgroundColor: ac.accent }]} />
      </View>
      {sorted.map(a => (
        <View key={a.id} style={styles.row}>
          <View style={[styles.iconWrap, a.unlocked && { backgroundColor: ac.accentSoft, borderColor: 'transparent' }]}>
            <Ionicons name={(a.unlocked ? a.icon : 'lock-closed-outline') as any} size={18} color={a.unlocked ? ac.accent : colors.text3} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, a.unlocked && styles.labelOn]}>{a.label}</Text>
            <Text style={styles.description}>{a.description}</Text>
          </View>
          {a.unlocked && <Ionicons name="checkmark-circle" size={20} color={colors.green} />}
        </View>
      ))}
    </SkModal>
  );
}

const styles = StyleSheet.create({
  track: { height: 6, borderRadius: 3, backgroundColor: colors.bg3, overflow: 'hidden', marginBottom: spacing.sm },
  fill: { height: 6, borderRadius: 3 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.borderSoft,
  },
  iconWrap: {
    width: 38, height: 38, borderRadius: 12,
    backgroundColor: colors.bg2, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  label: { fontSize: fontSize.md, fontFamily: fontFamily.semiBold, color: colors.text2 },
  labelOn: { color: colors.text1 },
  description: { fontSize: fontSize.xs, fontFamily: fontFamily.regular, color: colors.text3, marginTop: 2 },
});
