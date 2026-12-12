/**
 * PairingSetupModal — "Sincronizar dispositivos".
 *
 * Passo 1: escolher o escopo — só a fonte, fonte + favoritos, ou fonte +
 * favoritos + assistidos. Passo 2: sobe o pairingServer efêmero e mostra um
 * QR com a URL local + token + escopo. No celular, o app lê o QR (Adicionar
 * fonte → Sincronizar dispositivos) e envia respeitando o escopo pedido;
 * a câmera do sistema também funciona e cai no formulário do navegador
 * (que envia só a fonte). A fonte chega via onSource — o SetupScreen dispara
 * o mesmo fluxo de validação/carga da digitação manual.
 *
 * Web: o navegador não abre porta local (TCP), então aqui só explicamos a
 * limitação e apontamos para Exportar/Importar nos Ajustes.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { SkModal, SkButton, SkListItem } from './sk';
import { colors, fontSize, radius, spacing, fontFamily } from '../utils/theme';
import { useAccentColors } from '../hooks/useAccentColors';
import { IS_WEB } from '../utils/tvDetect';
import { startPairingServer, PairingPayload, PairingServer } from '../utils/pairingServer';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Fonte recebida do celular — o chamador fecha o modal e inicia a carga. */
  onSource: (payload: PairingPayload) => void;
}

type Scope = 'src' | 'fav' | 'all';
type Status = 'choose' | 'starting' | 'ready' | 'error' | 'expired';

const SCOPE_OPTIONS: { key: Scope; icon: string; label: string; desc: string }[] = [
  { key: 'src', icon: 'tv-outline',             label: 'Só a fonte',                     desc: 'Credenciais e lista de canais' },
  { key: 'fav', icon: 'star-outline',           label: 'Fonte + favoritos',              desc: 'Inclui seus canais favoritos' },
  { key: 'all', icon: 'checkmark-done-outline', label: 'Fonte + favoritos + assistidos', desc: 'Inclui também o progresso de assistidos' },
];

export default function PairingSetupModal({ visible, onClose, onSource }: Props) {
  const ac = useAccentColors();
  const [scope, setScope] = useState<Scope | null>(null);
  const [status, setStatus] = useState<Status>('choose');
  const [url, setUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const serverRef = useRef<PairingServer | null>(null);
  // Evita aplicar resultados de um start antigo (abre/fecha rápido)
  const sessionRef = useRef(0);

  useEffect(() => {
    if (!visible || !scope) {
      serverRef.current?.stop();
      serverRef.current = null;
      // Reseta depois da saída animada do modal (senão o cartão pula pra lista ao fechar).
      if (!visible) { const t = setTimeout(() => { setScope(null); setStatus('choose'); }, 220); return () => clearTimeout(t); }
      return;
    }
    const session = ++sessionRef.current;
    setStatus('starting');
    setUrl('');

    startPairingServer({
      onSource: (payload) => {
        if (session === sessionRef.current) onSource(payload);
      },
      onTimeout: () => {
        if (session === sessionRef.current) setStatus('expired');
      },
    })
      .then(server => {
        if (session !== sessionRef.current) { server.stop(); return; }
        serverRef.current = server;
        setUrl(server.url);
        setStatus('ready');
      })
      .catch(e => {
        if (session !== sessionRef.current) return;
        setErrorMsg(e?.message ?? 'Não foi possível iniciar o pareamento');
        setStatus('error');
      });

    return () => {
      serverRef.current?.stop();
      serverRef.current = null;
    };
  }, [visible, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  // QR carrega o escopo — o app do celular envia só o que a TV/painel pediu
  const qrValue = scope ? `${url}&s=${scope}` : url;
  // Web aberto via localhost: o QR apontaria pra um endereço que o celular
  // não alcança — avisa pra abrir o painel pelo IP da rede.
  const isLocalhostUrl = IS_WEB && /\/\/(localhost|127\.0\.0\.1)/.test(url);

  return (
    <SkModal
      visible={visible}
      onClose={onClose}
      sheet={false}
      maxWidth={500}
      title="Sincronizar dispositivos"
      actions={<SkButton label={status === 'ready' ? 'Cancelar' : 'Fechar'} onPress={onClose} style={{ flex: 1 }} />}
    >
        <View style={styles.box}>

          {(
            <>
              {status === 'choose' && (
                <>
                  <Text style={styles.desc}>O que você quer receber do celular?</Text>
                  <View style={styles.scopeList}>
                    {SCOPE_OPTIONS.map((opt, i) => (
                      <SkListItem
                        key={opt.key}
                        icon={opt.icon as any}
                        label={opt.label}
                        sub={opt.desc}
                        onPress={() => setScope(opt.key)}
                        hasTVPreferredFocus={i === 0}
                      />
                    ))}
                  </View>
                </>
              )}

              {status === 'starting' && (
                <View style={styles.center}>
                  <ActivityIndicator color={ac.accent} />
                  <Text style={styles.desc}>Preparando conexão local…</Text>
                </View>
              )}

              {status === 'ready' && (
                <>
                  <Text style={styles.desc}>
                    No app do celular: <Text style={styles.bold}>Adicionar fonte → Sincronizar dispositivos</Text>.{'\n'}
                    A câmera do sistema também funciona — abre um formulário no navegador.{'\n'}
                    Nada sai da sua rede Wi-Fi.
                  </Text>
                  <View style={styles.qrWrap}>
                    <QRCode value={qrValue} size={220} backgroundColor={colors.white} color={colors.black} />
                  </View>
                  <Text style={styles.url}>{url}</Text>
                  {isLocalhostUrl && (
                    <Text style={[styles.desc, styles.warnText]}>
                      Você abriu o painel via localhost — o celular não alcança este endereço.{'\n'}
                      Abra pelo IP da rede (ex.: http://192.168.0.10:8080) e gere o QR de novo.
                    </Text>
                  )}
                  <View style={styles.waitRow}>
                    <ActivityIndicator size="small" color={ac.accent} />
                    <Text style={styles.waitText}>Aguardando o celular…</Text>
                  </View>
                </>
              )}

              {status === 'error' && (
                <Text style={[styles.desc, styles.errText]}>{errorMsg}</Text>
              )}

              {status === 'expired' && (
                <Text style={styles.desc}>
                  O código expirou por inatividade.{'\n'}Feche e abra novamente para gerar outro.
                </Text>
              )}
            </>
          )}

        </View>
    </SkModal>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: spacing.sm },
  center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  desc: {
    fontSize: fontSize.sm,
    color: colors.text2,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: spacing.md,
  },
  bold: { color: colors.text1, fontWeight: '600' },
  errText: { color: colors.red },
  warnText: { color: colors.yellow },

  scopeList: { alignSelf: 'stretch', gap: 8, marginBottom: spacing.md },

  qrWrap: {
    backgroundColor: colors.white,
    padding: 12,
    borderRadius: radius.md,
    marginBottom: spacing.md,
  },
  url: {
    fontSize: fontSize.sm,
    fontFamily: fontFamily.regular,
    color: colors.text2,
    marginBottom: spacing.md,
  },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing.sm,
  },
  waitText: { fontSize: fontSize.sm, fontFamily: fontFamily.regular, color: colors.text2 },
});
