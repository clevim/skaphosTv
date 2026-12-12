/**
 * AppAlert — substituto temático do Alert.alert() nativo.
 *
 * O Alert.alert do RN abre o diálogo do SISTEMA (cinza/branco no Android),
 * quebrando o visual escuro do app e sem foco de D-pad garantido na TV.
 * `showAlert(title, message?, buttons?)` tem a MESMA assinatura do
 * Alert.alert — troca direta nos call sites — mas renderiza um modal próprio,
 * com os componentes do app (SkModal/SkButton) e a paleta de theme.ts.
 *
 * <AppAlertHost /> é montado uma vez no root (App.tsx), como o MiniPlayer.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { create } from 'zustand';
import { SkModal, SkButton } from './sk';

export interface AlertButton {
  text: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
}

interface AlertState {
  visible: boolean;
  title: string;
  message?: string;
  buttons: AlertButton[];
}

const useAlertStore = create<AlertState>(() => ({
  visible: false,
  title: '',
  message: undefined,
  buttons: [],
}));

/** Substituto de Alert.alert(title, message?, buttons?) — mesma assinatura. */
export function showAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  useAlertStore.setState({
    visible: true,
    title,
    message,
    buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }],
  });
}

function hide() {
  useAlertStore.setState({ visible: false });
}

export default function AppAlertHost() {
  const { visible, title, message, buttons } = useAlertStore();

  const hasDestructive = buttons.some(b => b.style === 'destructive');
  const cancelIndex = buttons.findIndex(b => b.style === 'cancel');
  // Foco padrão: se há ação destrutiva, o Cancelar ganha foco (evita apagar/instalar
  // sem querer no D-pad); senão, o ÚLTIMO botão (ação principal) — igual ao resto do app.
  const preferredIndex = hasDestructive && cancelIndex >= 0 ? cancelIndex : buttons.length - 1;

  const press = (btn: AlertButton) => {
    hide();
    btn.onPress?.();
  };

  // 3+ botões: empilhados (ordem natural do array, Cancelar por último = embaixo).
  const column = buttons.length > 2;

  return (
    <SkModal
      visible={visible}
      sheet={false}
      maxWidth={460}
      title={title}
      subtitle={message}
      // Voltar/toque fora = Cancelar. Sem botão de cancelar, só fecha: nunca
      // dispara a ação principal (ex.: "Apagar") por um toque fora.
      onClose={() => (cancelIndex >= 0 ? press(buttons[cancelIndex]) : buttons.length === 1 ? press(buttons[0]) : hide())}
      actions={buttons.map((btn, i) => (
        <SkButton
          key={i}
          label={btn.text}
          onPress={() => press(btn)}
          hasTVPreferredFocus={visible && i === preferredIndex}
          variant={btn.style === 'destructive' ? 'danger' : btn.style === 'cancel' ? 'secondary' : 'primary'}
          style={column ? styles.btnColumn : styles.btnRow}
        />
      ))}
    />
  );
}

const styles = StyleSheet.create({
  // Linha: dividem a largura. Coluna: largura cheia, SEM flex — "flex:0" no
  // RN-web vira flex-basis:0% e colapsava os botões pra altura zero.
  btnRow: { flex: 1 },
  btnColumn: { width: '100%' },
});
