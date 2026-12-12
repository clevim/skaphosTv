import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { Animated } from 'react-native';
import { useStore, resolveChannelType } from '../store/useStore';
import { Channel } from '../types';
import { IS_NATIVE_TV, IS_WEB } from '../utils/tvDetect';
import { lockLandscape, unlockOrientation } from '../utils/orientation';
import {
  parseJellyfinVideoUrl, markJellyfinWatched, reportJellyfinProgress,
  getJellyfinSubtitleTracks, JellyfinSubtitleTrack,
  getJellyfinAudioTracks, JellyfinAudioTrack,
  getJellyfinSegments, JellyfinSegment,
  getJellyfinTrickplay, JellyfinTrickplay,
} from '../utils/jellyfinLoader';
import { SubtitleTrack, AudioTrack } from '../types';
import { useWatchProgress, resumePositionFor } from '../store/watchProgress';
import { loadSourceChannels } from '../utils/sourceLoader';
import { useUsageStats } from '../store/usageStats';
import { notify } from '../utils/notifications';
import { matchFrameRate, restoreDisplayMode } from '../utils/displayMode';
import { setPlaybackActive } from '../utils/playbackGate';

/** Live pelo TIPO do canal — nunca pela duração: streams HLS/TS ao vivo reportam a
 *  janela de buffer como duração, o que fazia o app tratá-los como VOD (resume
 *  indevido, progresso gravado e auto-close no fim do buffer). */
const channelIsLive = (ch: Channel | null | undefined) =>
  !!ch && resolveChannelType(ch) === 'live';
// Web esconde mais rápido: mover o mouse reexibe na hora (mobile/TV dependem de tap/tecla)
const OSD_TIMEOUT = IS_NATIVE_TV ? 6000 : IS_WEB ? 3000 : 4000;

export const MAX_RETRIES = 5;
export const RETRY_DELAYS = [2000, 4000, 8000, 15000, 30000];
const STALL_MS = 15000;
const FIRST_LOAD_STALL_MS = 40000;
const MAX_STALLS = 3;

export function usePlayer(
  initialChannel: Channel,
  initialSubtitleIndex: number | null = null,
  initialSubtitleTracks: SubtitleTrack[] = [],
  initialAudioIndex: number | null = null,
  initialAudioTracks: AudioTrack[] = [],
  // Playlist explícita (episódios de uma série) → habilita auto-play do próximo ep.
  playlist: Channel[] = [],
  // Chamado quando a reprodução termina e NÃO há próximo item (filme/último ep) →
  // o PlayerScreen fecha o player.
  onRequestClose?: () => void,
) {
  // Seletores individuais — evita re-render do player a cada mudança não-relacionada
  // no store (ações têm identidade estável no Zustand).
  const channelIndex = useStore(s => s.channelIndex);
  const sources = useStore(s => s.sources);
  const setCurrentChannel = useStore(s => s.setCurrentChannel);

  const videoRef = useRef<any>(null);
  const osdTimer = useRef<NodeJS.Timeout | null>(null);
  const retryTimer = useRef<NodeJS.Timeout | null>(null);
  const retryCountdown = useRef<NodeJS.Timeout | null>(null);
  const heartbeatTimer = useRef<NodeJS.Timeout | null>(null);
  const seekHintTimer = useRef<NodeJS.Timeout | null>(null);
  const osdAnim = useRef(new Animated.Value(1)).current;

  // Refs para evitar closures stale em callbacks assíncronos
  const playingChannelRef = useRef<Channel>(initialChannel);
  const positionRef       = useRef(0);
  const seekDurRef        = useRef(0);   // última seekableDuration (mantida mesmo com OSD oculto)
  const showOSDRef        = useRef(true); // espelha showOSD p/ gatear setState de progresso
  // Estado de acúmulo do seek por D-pad (item indicador visual + salto acelerado)
  const lastSeekTsRef     = useRef(0);   // timestamp do último seekBy
  const lastSeekDirRef    = useRef(0);   // direção do último seekBy (1 = avança, -1 = volta)
  const seekTargetRef     = useRef(0);   // posição-alvo projetada (evita lag do onProgress entre saltos rápidos)
  const seekAccumRef      = useRef(0);   // total acumulado exibido no indicador durante saltos rápidos
  const sourcesRef        = useRef(sources);
  const durationRef       = useRef(0);   // duração atual (p/ salvar progresso fora de render)
  // Throttle do save de progresso local. Começa em Date.now() (não em 0!) —
  // senão o primeiro tick calcula elapsed = Date.now() - 0 (o epoch inteiro em
  // ms) e isso vira segundos de "tempo assistido" na hora, um valor absurdo.
  const lastProgressSaveRef = useRef(Date.now());
  // Reconexão silenciosa de canal ao vivo já usada nesta sessão (ver onError).
  const liveHiccupUsedRef   = useRef(false);
  useEffect(() => { sourcesRef.current = sources; }, [sources]);

  // Ações do store de progresso local (identidade estável no Zustand)
  const recordProgress = useWatchProgress(s => s.record);
  const markWatchedLocal = useWatchProgress(s => s.markWatched);
  // Métricas de uso por fonte (tempo assistido + canal mais usado) — conta ao
  // vivo também, ao contrário do progresso local acima.
  const recordPlay = useUsageStats(s => s.recordPlay);
  const addWatchSeconds = useUsageStats(s => s.addWatchSeconds);

  // Persiste a posição atual no store local (filme/episódio; nunca ao vivo).
  const saveLocalProgress = useCallback(() => {
    const ch = playingChannelRef.current;
    const dur = durationRef.current;
    if (!ch?.id || !dur || dur <= 0) return; // sem duração → ignora
    // Ao vivo NUNCA grava progresso — mesmo quando o stream reporta duração (janela HLS)
    if (channelIsLive(ch)) return;
    recordProgress(ch.id, positionRef.current, dur);
    // Espelha na série-pai: os recentes da Home guardam a SÉRIE (não o episódio),
    // então o "Continue assistindo" busca progresso pelo id da série.
    if (ch.seriesRef?.id) recordProgress(ch.seriesRef.id, positionRef.current, dur);
  }, [recordProgress]);

  const [playingChannel, setPlayingChannel] = useState<Channel>(initialChannel);
  // Conta o play inicial (trocas de canal contam em playChannel, mais abaixo)
  useEffect(() => {
    recordPlay(initialChannel.sourceId, initialChannel.id, initialChannel.name);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [videoKey, setVideoKey] = useState(0);
  /**
   * Container forçado para o player (`source.type`), quando a extensão da URL
   * mentiu sobre o conteúdo. undefined = deixa o ExoPlayer inferir pela URL.
   * Ver o tratamento de erro de parsing em onError.
   */
  const [sourceType, setSourceType] = useState<string | undefined>(undefined);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isBuffering, setIsBuffering] = useState(true);
  const [paused, setPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1.0);
  // Velocidade de reprodução. 1.0 normal; vira 2.0 enquanto o usuário segura o canto
  // da tela (volta a 1.0 ao soltar). Não usado em ao vivo.
  const [rate, setRate] = useState(1.0);

  // Sleep timer — pausa sozinho depois de N minutos. setTimeout pro disparo real;
  // sleepTimerEndAt (timestamp) é só pro anel de contagem regressiva na OSD calcular
  // a fração restante sem precisar de um segundo timer.
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [sleepTimerEndAt, setSleepTimerEndAt] = useState<number | null>(null);
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setSleepTimer = useCallback((minutes: number | null) => {
    if (sleepTimerRef.current) { clearTimeout(sleepTimerRef.current); sleepTimerRef.current = null; }
    setSleepTimerMinutes(minutes);
    setSleepTimerEndAt(minutes ? Date.now() + minutes * 60_000 : null);
    if (minutes) {
      sleepTimerRef.current = setTimeout(() => {
        setPaused(true);
        setIsPlaying(false);
        setSleepTimerMinutes(null);
        setSleepTimerEndAt(null);
        sleepTimerRef.current = null;
      }, minutes * 60_000);
    }
  }, []);
  useEffect(() => () => { if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current); }, []);

  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [retryingIn, setRetryingIn] = useState<number | null>(null);

  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekableDuration, setSeekableDuration] = useState(0);

  const [showOSD, setShowOSD] = useState(true);
  const [showSidebar, setShowSidebar] = useState(false);
  // Indicador visual de seek (overlay central): direção + total acumulado dos saltos rápidos
  const [seekHint, setSeekHint] = useState<{ dir: 'fwd' | 'back'; amount: number } | null>(null);
  // Inicializa com as faixas pré-buscadas no JellyfinTrackSheet (evita update mid-playback)
  const [subtitleTracks, setSubtitleTracks] = useState<JellyfinSubtitleTrack[]>(initialSubtitleTracks);
  const [selectedSubtitleIndex, setSelectedSubtitleIndex] = useState<number | null>(null);
  // Índice da legenda cujo VTT está carregado no textTracks do player.
  // Mudar este valor causa setTextTracks → reloadSource → player reinicia (posição salva via pendingSeekRef).
  const [vttSubtitleIndex, setVttSubtitleIndex] = useState<number | null>(initialSubtitleIndex);
  // Sincronia da legenda (ms) — positivo adianta, negativo atrasa. Reaproveita o
  // mesmo reload de troca de legenda (o VTT deslocado é servido como um arquivo novo).
  const [subtitleOffsetMs, setSubtitleOffsetMs] = useState(0);
  const [audioTracks, setAudioTracks] = useState<JellyfinAudioTrack[]>(initialAudioTracks);
  // Inicializa de forma síncrona: usa initialAudioIndex se fornecido, senão não há faixa selecionada
  const [currentAudioIndex, setCurrentAudioIndex] = useState<number | null>(initialAudioIndex);
  const pendingSeekRef = useRef<number | null>(null);
  // Distingue primeira carga do player de reloads
  const isFirstLoadRef = useRef(true);
  // true após onLoad — evita aplicar selectedAudioTrack antes dos grupos ExoPlayer
  // existirem. O motivo original era um CRASH (groups.length=0 com type:'index' →
  // UnexpectedNativeTypeException no asInt() do lado nativo); desde o
  // react-native-video 6.19 isso é impossível — o JS já serializa o value como
  // string e o nativo lê com safeParseInt. O gate fica por semântica: escolher
  // faixa antes de existir faixa não tem sentido, e é o que evita o flicker de
  // áudio no primeiro segundo.
  const [audioReady, setAudioReady] = useState(false);

  // Jellyfin: trechos de abertura/créditos/recap (botão "Pular") e miniaturas da barra.
  // Buscados uma vez por item (reload por troca de legenda não refaz).
  const [segments, setSegments] = useState<JellyfinSegment[]>([]);
  const segmentsRef = useRef<JellyfinSegment[]>([]);
  const [trickplay, setTrickplay] = useState<JellyfinTrickplay | null>(null);
  const jfExtrasItemRef = useRef<string | null>(null);
  // Trecho em que a reprodução está agora (null = nenhum) — muda só ao entrar/sair
  const [activeSegment, setActiveSegment] = useState<JellyfinSegment | null>(null);
  const activeSegmentRef = useRef<JellyfinSegment | null>(null);
  // Trecho recém-pulado: ignorado até a reprodução sair dele (o seek leva um
  // instante e o tick seguinte ainda cai dentro — o botão piscaria de volta).
  const skippedSegmentRef = useRef<JellyfinSegment | null>(null);
  useEffect(() => { segmentsRef.current = segments; }, [segments]);

  const isLive = channelIsLive(playingChannel) || !duration || duration === 0;
  // Navegação prev/next: se há uma playlist explícita (episódios da série), usa ela —
  // garante prev/next e auto-play na ordem correta dos episódios. Senão, restringe aos
  // canais do MESMO tipo (zapping de Ao Vivo não cai em filme/série). M3U sem streamType
  // mantém o comportamento antigo (lista toda).
  const hasPlaylist = playlist.length > 0;
  const siblings = useMemo(() => {
    if (hasPlaylist) return playlist;
    // As listas por tipo já vêm prontas do índice — antes isto varria o catálogo
    // INTEIRO, e a dependência era o array `channels`: qualquer refresh de
    // catálogo em background refazia o filtro de dezenas de milhares de itens
    // COM O VÍDEO RODANDO. O índice também classifica canal de M3U sem
    // streamType (heurística por grupo/URL), então o zapping de Ao Vivo passa a
    // funcionar em lista M3U — antes caía no catálogo todo e pulava pra filme.
    return channelIndex?.[resolveChannelType(playingChannel)] ?? [];
  }, [hasPlaylist, playlist, channelIndex, playingChannel]);
  // Memoizado pelo mesmo motivo do sidebarChannels: sem playlist explícita,
  // `siblings` é o catálogo de ao vivo inteiro e este findIndex rodava a cada
  // render — inclusive nos disparados pelo onProgress durante a reprodução.
  const currentIndex = useMemo(
    () => siblings.findIndex(c => c.id === playingChannel.id),
    [siblings, playingChannel.id],
  );

  // Refs p/ uso em callbacks assíncronos (onEnd) sem closures stale
  const siblingsRef = useRef(siblings);
  const currentIndexRef = useRef(currentIndex);
  const hasPlaylistRef = useRef(hasPlaylist);
  const onRequestCloseRef = useRef(onRequestClose);
  useEffect(() => { siblingsRef.current = siblings; }, [siblings]);
  useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { hasPlaylistRef.current = hasPlaylist; }, [hasPlaylist]);
  useEffect(() => { onRequestCloseRef.current = onRequestClose; }, [onRequestClose]);

  useEffect(() => {
    lockLandscape();
    showOSDTemporarily();
    // Segura trabalho pesado de catálogo enquanto este player existir (ver playbackGate)
    setPlaybackActive(true);
    return () => {
      setPlaybackActive(false);
      unlockOrientation();
      // Devolve a TV ao modo em que estava (no-op se o AFR não trocou nada)
      restoreDisplayMode();
      // Salva a posição ao sair do player (voltar, trocar de tela) — garante resume
      saveLocalProgress();
      clearAllTimers();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sincroniza refs com estado atual
  useEffect(() => { playingChannelRef.current = playingChannel; }, [playingChannel]);

  // Ao abrir o OSD, atualiza a barra de progresso a partir dos refs (que continuam
  // acumulando mesmo com o OSD oculto). Ao fechar, volta a gatear os updates.
  useEffect(() => {
    showOSDRef.current = showOSD;
    if (showOSD) {
      setPosition(positionRef.current);
      setSeekableDuration(seekDurRef.current);
    }
  }, [showOSD]);

  const clearAllTimers = () => {
    if (osdTimer.current) clearTimeout(osdTimer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    if (retryCountdown.current) clearInterval(retryCountdown.current);
    if (heartbeatTimer.current) clearInterval(heartbeatTimer.current);
    if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
  };

  // Helpers Jellyfin: busca credenciais da fonte pelo host
  const getJellyfinCreds = useCallback((host: string) => {
    const src = sourcesRef.current.find(
      s => s.type === 'jellyfin' && s.host?.replace(/\/$/, '') === host
    );
    return src ? { userId: src.userId, apiKey: src.apiKey } : null;
  }, []);

  // Inicia heartbeat de progresso para canais Jellyfin
  const startJellyfinHeartbeat = useCallback((host: string, apiKey: string, userId: string, itemId: string) => {
    if (heartbeatTimer.current) clearInterval(heartbeatTimer.current);
    heartbeatTimer.current = setInterval(() => {
      const ticks = Math.round(positionRef.current * 10_000_000);
      reportJellyfinProgress(host, apiKey, userId, itemId, ticks).catch(() => {});
    }, 10_000);
  }, []);

  // Web: mouse sobre algum controle do OSD → não esconde (hover-out re-arma o timer)
  const osdHoverRef = useRef(false);
  // Pausado → OSD fica fixo (feedback de estado); espelha `paused` p/ o timer ler.
  const pausedRef = useRef(false);

  // Alvo VISUAL da OSD (1 = aparecendo/visível, 0 = sumindo/escondida). O toque
  // decide por ele, não por showOSD: durante o fade de saída showOSD ainda é true
  // e o toque escondia de novo em vez de mostrar ("tocar e a OSD não volta").
  const osdTargetRef = useRef(1);
  const hideOSD = useCallback((duration: number) => {
    osdTargetRef.current = 0;
    Animated.timing(osdAnim, { toValue: 0, duration, useNativeDriver: true })
      // Só marca escondida se o fade TERMINOU: um show no meio interrompe
      // (finished=false) e não pode deixar showOSD=false com a OSD na tela.
      .start(({ finished }) => { if (finished && osdTargetRef.current === 0) setShowOSD(false); });
  }, [osdAnim]);

  const showOSDTemporarily = useCallback(() => {
    osdTargetRef.current = 1;
    setShowOSD(true);
    Animated.timing(osdAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => {
      if (osdHoverRef.current || pausedRef.current) return; // ponteiro em cima dos controles — setOsdHover(false) re-arma
      hideOSD(400);
    }, OSD_TIMEOUT);
  }, [osdAnim, hideOSD]);

  // Chamado pelos containers de controle do PlayerOSD no web (mouse enter/leave)
  const setOsdHover = useCallback((hovering: boolean) => {
    osdHoverRef.current = hovering;
    if (hovering) {
      if (osdTimer.current) clearTimeout(osdTimer.current);
    } else {
      showOSDTemporarily();
    }
  }, [showOSDTemporarily]);

  // Ao retomar, re-arma o timer (o anterior foi ignorado enquanto pausado).
  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) showOSDTemporarily();
  }, [paused, showOSDTemporarily]);

  const togglePlay = useCallback(() => {
    setPaused(p => { setIsPlaying(!!p); return !p; });
    showOSDTemporarily();
  }, [showOSDTemporarily]);

  const handleScreenTap = useCallback(() => {
    // Web: clicar em qualquer lugar da tela dá play/pause (como nos players do navegador).
    // togglePlay já reexibe o OSD, então os controles continuam acessíveis.
    if (IS_WEB) { togglePlay(); return; }
    if (osdTargetRef.current === 1) {
      if (osdTimer.current) clearTimeout(osdTimer.current);
      hideOSD(200);
    } else {
      showOSDTemporarily();
    }
  }, [hideOSD, showOSDTemporarily, togglePlay]);

  const scheduleRetry = useCallback((attempt: number) => {
    if (attempt >= MAX_RETRIES) {
      setError(`Falha após ${MAX_RETRIES} tentativas. Verifique sua conexão.`);
      setRetryingIn(null);
      if (channelIsLive(playingChannel) && useStore.getState().settings.notifyChannelOffline) {
        notify('Canal indisponível', `${playingChannel.name} não respondeu após ${MAX_RETRIES} tentativas.`);
      }
      return;
    }
    // Jitter ±20%: vários aparelhos caindo juntos (painel reiniciou) não voltam
    // todos no mesmo segundo.
    const delay = Math.round((RETRY_DELAYS[attempt] ?? 30000) * (0.8 + Math.random() * 0.4));
    let remaining = Math.ceil(delay / 1000);
    setRetryingIn(remaining);
    if (retryCountdown.current) clearInterval(retryCountdown.current);
    retryCountdown.current = setInterval(() => {
      remaining -= 1;
      setRetryingIn(remaining);
      if (remaining <= 0 && retryCountdown.current) clearInterval(retryCountdown.current);
    }, 1000);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      setRetryingIn(null);
      setRetryCount(attempt + 1);
      setIsBuffering(true);
      setError(null);
      setVideoKey(k => k + 1);
    }, delay);
  }, [playingChannel]);

  const manualRetry = useCallback(() => {
    clearAllTimers();
    stallCountRef.current = 0;
    setRetryCount(0);
    setRetryingIn(null);
    setIsBuffering(true);
    setError(null);
    setVideoKey(k => k + 1);
    // clearAllTimers apagou também o timer da OSD — re-arma se ela estiver aberta
    if (osdTargetRef.current === 1) showOSDTemporarily();
  }, [showOSDTemporarily]);

  // ── Vigia de buffering ──────────────────────────────────────────────────────
  // Feed ao vivo que para de mandar dados sem erro deixava o spinner girando para
  // sempre (onError nunca vinha). STALL_MS preso no buffer → remonta o Video.
  // Depois de MAX_STALLS remontagens no mesmo canal, cai no fluxo de erro/backoff.
  const stallCountRef = useRef(0);
  useEffect(() => {
    if (!isBuffering || paused || error || !channelIsLive(playingChannel)) return;
    const t = setTimeout(() => {
      if (++stallCountRef.current > MAX_STALLS) {
        stallCountRef.current = 0;
        setIsBuffering(false);
        setError('O canal parou de enviar vídeo.');
        scheduleRetry(retryCount);
        return;
      }
      setVideoKey(k => k + 1);
      // Primeira conexão (antes do onLoad) ganha mais folga: painel lento pode levar
      // 20 s+ para o 1º quadro, e remontar reiniciaria a conexão do zero.
    }, isFirstLoadRef.current ? FIRST_LOAD_STALL_MS : STALL_MS);
    return () => clearTimeout(t);
  }, [isBuffering, paused, error, videoKey, playingChannel, retryCount, scheduleRetry]);

  // Canal anterior (recall): último canal diferente do atual.
  const prevChannelRef = useRef<Channel | null>(null);
  const playChannel = useCallback((ch: Channel, silent = false) => {
    // Salva o progresso do canal que está saindo antes de trocar
    saveLocalProgress();
    recordPlay(ch.sourceId, ch.id, ch.name);
    clearAllTimers();
    setAudioReady(false);
    liveHiccupUsedRef.current = false;
    stallCountRef.current = 0;
    setSourceType(undefined);
    durationRef.current = 0;
    if (playingChannelRef.current.id !== ch.id) prevChannelRef.current = playingChannelRef.current;
    playingChannelRef.current = ch;
    setPlayingChannel(ch);
    setCurrentChannel(ch);
    setIsBuffering(true);
    setError(null);
    setRetryCount(0);
    setRetryingIn(null);
    setPosition(0);
    setDuration(0);
    setSeekableDuration(0);
    setPaused(false);
    setRate(1.0); // volta à velocidade normal ao trocar de episódio/canal
    setSubtitleTracks([]);
    setSelectedSubtitleIndex(null);
    setSubtitleOffsetMs(0); // sincronia é por vídeo — não carrega pro próximo episódio/canal
    setAudioTracks([]);
    setCurrentAudioIndex(null); // será populado em onLoad
    pendingSeekRef.current = null;
    isFirstLoadRef.current = true;
    setVideoKey(k => k + 1);
    setSeekHint(null); // clearAllTimers matou o timer que apagaria o indicador
    setSegments([]);
    segmentsRef.current = [];
    setTrickplay(null);
    jfExtrasItemRef.current = null;
    activeSegmentRef.current = null;
    setActiveSegment(null);
    // silent = zapping CH+/CH−: o HUD próprio mostra o canal, OSD fica fechado.
    // Mas se a OSD JÁ estava aberta, re-arma o timer — clearAllTimers acima o
    // apagou e ela ficava presa na tela até o próximo toque/tecla.
    if (!silent || osdTargetRef.current === 1) showOSDTemporarily();
  }, [setCurrentChannel, showOSDTemporarily, saveLocalProgress, recordPlay]);

  const recallChannel = useCallback(() => {
    if (prevChannelRef.current) playChannel(prevChannelRef.current);
  }, [playChannel]);

  const prevChannel = useCallback(() => {
    if (currentIndex > 0) playChannel(siblings[currentIndex - 1]);
  }, [currentIndex, siblings, playChannel]);

  const nextChannel = useCallback(() => {
    if (currentIndex < siblings.length - 1) playChannel(siblings[currentIndex + 1]);
  }, [currentIndex, siblings, playChannel]);

  const onLoad = useCallback((data: any) => {
    setAudioReady(true); // ← libera selectedAudioTrack só agora (grupos ExoPlayer existem)

    // AFR: casa a taxa de atualização da TV com o fps do vídeo. 24p numa saída de
    // 60 Hz precisa repetir quadros em 3:2 e o movimento ganha um solavanco
    // periódico — é vídeo, não buffer, então nenhum ajuste de rede resolve.
    // O fps vem do container (patch do react-native-video expõe frameRate); MKV e
    // TS costumam não declarar e aí não trocamos nada.
    // ponytail: só o fps declarado. Medir pelos timestamps dos quadros cobriria
    // MKV também — vale se aparecer acervo relevante sem fps no container.
    if (useStore.getState().settings.matchFrameRate) {
      const track = (data?.videoTracks ?? []).find((t: any) => (t?.frameRate ?? 0) > 0);
      if (track) matchFrameRate(track.frameRate);
    }
    setDuration(data.duration ?? 0);
    durationRef.current = data.duration ?? 0;
    setIsBuffering(false);
    setError(null);
    if (retryCount > 0) setRetryCount(0);
    liveHiccupUsedRef.current = false; // voltou a tocar → nova cota de reconexão silenciosa
    // stallCountRef NÃO zera aqui: um ao vivo que carrega o manifesto e trava
    // remontaria a cada 15 s pra sempre. Zera só após tocar de verdade (onProgress).

    // Seek pendente (após troca de faixa de áudio) — registra ANTES de limpar o ref
    const hadPendingSeek = pendingSeekRef.current !== null;
    if (hadPendingSeek) {
      const seekTo = pendingSeekRef.current!;
      pendingSeekRef.current = null;
      setTimeout(() => {
        try { videoRef.current?.seek(seekTo); } catch (_) {}
        positionRef.current = seekTo;
        setPosition(seekTo);
      }, 500);
    }

    const ch = playingChannelRef.current;
    const firstLoad = isFirstLoadRef.current;
    isFirstLoadRef.current = false;

    // ── Continuar assistindo ───────────────────────────────────────────────────
    // Retoma a maior posição entre o progresso LOCAL (este dispositivo) e o do
    // servidor Jellyfin (resumePositionTicks). Só na carga inicial e quando não há
    // seek pendente (troca de faixa não deve perder a posição).
    if (firstLoad && !hadPendingSeek && (data.duration ?? 0) > 0 && !channelIsLive(ch)) {
      const localEntry = useWatchProgress.getState().get(ch?.id ?? '');
      const localResume = resumePositionFor(localEntry);
      const serverResume = (ch?.resumePositionTicks ?? 0) / 10_000_000;
      const resumeSecs = Math.max(localResume, serverResume > 30 ? serverResume : 0);
      if (resumeSecs > 15) {
        setTimeout(() => {
          try { videoRef.current?.seek(resumeSecs); } catch (_) {}
          positionRef.current = resumeSecs;
          setPosition(resumeSecs);
        }, 500);
      }
    }

    // Jellyfin: inicia heartbeat de progresso no servidor + faixas de legenda/áudio
    if (ch?.id?.startsWith('jf-')) {
      const parsed = parseJellyfinVideoUrl(ch.url);
      if (parsed) {
        const creds = getJellyfinCreds(parsed.host);
        if (creds?.userId && creds?.apiKey) {
          // Heartbeat a cada 10s
          startJellyfinHeartbeat(parsed.host, creds.apiKey, creds.userId, parsed.itemId);

          if (jfExtrasItemRef.current !== parsed.itemId) {
            jfExtrasItemRef.current = parsed.itemId;
            const itemId = parsed.itemId;
            getJellyfinSegments(parsed.host, creds.apiKey, itemId).then(segs => {
              if (jfExtrasItemRef.current === itemId) { segmentsRef.current = segs; setSegments(segs); }
            });
            getJellyfinTrickplay(parsed.host, creds.apiKey, creds.userId, itemId).then(tp => {
              if (jfExtrasItemRef.current === itemId) setTrickplay(tp);
            });
          }

          // Legendas: se pré-carregadas pelo JellyfinTrackSheet, apenas ativa o índice.
          // Caso contrário (troca de canal via sidebar), busca da API.
          if (firstLoad && initialSubtitleTracks.length > 0) {
            setSelectedSubtitleIndex(initialSubtitleIndex);
          } else {
            getJellyfinSubtitleTracks(parsed.host, creds.apiKey, creds.userId, parsed.itemId)
              .then(tracks => {
                setSubtitleTracks(tracks);
                if (firstLoad) setSelectedSubtitleIndex(initialSubtitleIndex);
              })
              .catch(() => {});
          }

          // Áudio: usa pré-carregado do JellyfinTrackSheet; se não houver, busca da API
          if (firstLoad && initialAudioTracks.length > 0) {
            // já em estado — initialAudioIndex já foi aplicado no useState
          } else {
            getJellyfinAudioTracks(parsed.host, creds.apiKey, creds.userId, parsed.itemId)
              .then(tracks => {
                setAudioTracks(tracks);
                if (firstLoad && tracks.length > 0) {
                  // Seleciona a faixa padrão do arquivo se não houver preferência
                  const def = tracks.find(t => t.isDefault) ?? tracks[0];
                  setCurrentAudioIndex(def.index);
                }
              })
              .catch(() => {});
          }
        }
      }
    }
  }, [retryCount, getJellyfinCreds, startJellyfinHeartbeat, initialSubtitleIndex, initialAudioTracks, initialAudioIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const onProgress = useCallback((data: any) => {
    const t = data.currentTime ?? 0;
    positionRef.current = t;
    if (stallCountRef.current && t > 20) stallCountRef.current = 0; // tocou 20 s seguidos
    if (data.seekableDuration) seekDurRef.current = data.seekableDuration;
    // Trecho ativo (abertura/créditos) — só re-renderiza ao entrar ou sair de um.
    // Some 1 s antes do fim do trecho pra não piscar no último tick.
    if (segmentsRef.current.length) {
      let seg = segmentsRef.current.find(s => t >= s.start && t < s.end - 1) ?? null;
      if (seg && seg === skippedSegmentRef.current) seg = null;
      else if (seg !== skippedSegmentRef.current) skippedSegmentRef.current = null;
      if (seg !== activeSegmentRef.current) {
        activeSegmentRef.current = seg;
        setActiveSegment(seg);
      }
    }
    // Salva o progresso local a cada ~30s (independente do OSD) — alimenta o
    // "continuar assistindo" e os badges. Ignorado para ao vivo (sem duração).
    //
    // 30s e não 10s: cada gravação serializa o mapa inteiro de progresso (até
    // 600 entradas) e escreve no AsyncStorage, na mesma thread que desenha a
    // tela. Sair do player grava de qualquer forma (ver o cleanup lá em cima),
    // então os 30s só definem quanto se perde se o app for MORTO no meio do
    // filme — meia dose de tolerância que ninguém percebe, um terço do trabalho.
    const now = Date.now();
    const elapsed = now - lastProgressSaveRef.current;
    if (elapsed > 30_000) {
      lastProgressSaveRef.current = now;
      saveLocalProgress();
      // Métricas de uso contam AO VIVO também (diferente do progresso acima) —
      // usa o elapsed real (não fixo em 10s) pra não superestimar após um buffer/seek.
      addWatchSeconds(playingChannelRef.current?.sourceId, Math.round(elapsed / 1000));
    }
    // Só atualiza o estado (→ re-render) quando o OSD está visível; senão, nada
    // consome `position`. Em playback com OSD oculto isto zera os re-renders por tick.
    if (showOSDRef.current) {
      setPosition(t);
      if (data.seekableDuration) setSeekableDuration(data.seekableDuration);
    }
  }, [saveLocalProgress, addWatchSeconds]);

  const onBuffer = useCallback((data: any) => {
    setIsBuffering(data.isBuffering);
  }, []);

  // Fontes já recarregadas por erro de lista desatualizada — 1 tentativa por
  // fonte por sessão de player, pra não martelar o painel em erro persistente.
  const staleReloadTriedRef = useRef(new Set<string>());

  /** 404/406 = lista em cache desatualizada (painéis Xtream rotacionam ids de
   *  stream — VOD E ao vivo). Em vez de só mandar o usuário recarregar a fonte
   *  na mão, recarrega aqui, acha o canal equivalente na lista fresca e retoma. */
  const refreshSourceAndRetry = useCallback(async (ch: Channel, fallbackMsg: string) => {
    setError('Sua lista estava desatualizada — atualizando a fonte...');
    setIsBuffering(false);
    try {
      const state = useStore.getState();
      const src = state.sources.find(s => s.id === ch.sourceId);
      if (src) {
        const { channels: chs, groups } = await loadSourceChannels(src);
        if (chs.length > 0) {
          await state.replaceSourceChannels(src.id, chs, groups);
          const all = useStore.getState().channels;
          const type = resolveChannelType(ch);
          // Mesmo id primeiro; senão, mesmo nome+tipo na mesma fonte (ids de
          // stream rotacionam — o nome é o que sobrevive à rotação).
          const fresh =
            all.find(c => c.sourceId === ch.sourceId && c.id === ch.id) ??
            all.find(c => c.sourceId === ch.sourceId && c.name === ch.name && resolveChannelType(c) === type);
          if (fresh && fresh.url !== ch.url) {
            playChannel(fresh);
            return;
          }
        }
      }
    } catch (_) {}
    // Reload não achou URL nova → volta pro fluxo normal de erro/retry
    setError(fallbackMsg);
    scheduleRetry(retryCount);
  }, [playChannel, scheduleRetry, retryCount]);

  const onError = useCallback((err: any) => {
    // Android: a lib manda o código do media3 prefixado com "2" (ver
    // ReactExoplayerView.onPlayerError). É bem mais confiável que caçar texto
    // dentro da mensagem da exceção. No web o payload não tem código e só o
    // casamento por texto abaixo vale — por isso os dois caminhos convivem.
    const code = err?.error?.errorCode;
    const exception = err?.error?.errorException || '';
    const isParsingError  = code === '23001' || code === '23002' || code === '23003' || code === '23004';
    const isDecoderError  = typeof code === 'string' && code.startsWith('24');

    let msg = 'Falha ao reproduzir o canal.';
    let staleList = false;

    if (exception.includes('UnknownHostException') || exception.includes('SocketException')) {
      msg = 'Sem conexão com o servidor.';
    } else if (exception.includes('406')) {
      // Painéis Xtream respondem 406 para stream inexistente — típico de rotação
      // de ids de VOD com lista em cache desatualizada.
      msg = 'O servidor recusou este conteúdo — sua lista pode estar desatualizada. Recarregue a fonte na tela de Fontes.';
      staleList = true;
    } else if (exception.includes('FileNotFoundException') || exception.includes('404')) {
      msg = 'Conteúdo não encontrado no servidor — sua lista pode estar desatualizada. Recarregue a fonte na tela de Fontes.';
      staleList = true;
    } else if (exception.includes('403') || exception.includes('Forbidden')) {
      msg = 'Acesso negado. Verifique sua assinatura.';
    } else if (exception.includes('429')) {
      msg = 'Limite de conexões do servidor atingido. Feche outros players e tente de novo.';
    } else if (exception.includes('IllegalArgumentException')) {
      msg = 'Erro de configuração do player.';
    } else if (code === '1001') {
      msg = 'Erro interno do player.';
    }

    // Lista desatualizada (VOD OU ao vivo): tenta recarregar a fonte sozinho
    // uma vez antes de desistir com a mensagem manual.
    if (staleList) {
      const ch = playingChannelRef.current;
      if (ch?.sourceId && !staleReloadTriedRef.current.has(ch.sourceId)) {
        staleReloadTriedRef.current.add(ch.sourceId);
        refreshSourceAndRetry(ch, msg);
        return;
      }
    }

    // ── Container mentindo sobre o conteúdo ──────────────────────────────────
    // Painel que serve HLS numa URL terminada em .ts (ou o contrário) faz o
    // ExoPlayer escolher o extrator errado pela extensão e falhar no parsing —
    // pro usuário o canal simplesmente "não abre", sempre. Uma segunda tentativa
    // com o container oposto resolve, e é barata: uma por canal.
    if (isParsingError && sourceType === undefined) {
      const url = playingChannelRef.current?.url ?? '';
      setSourceType(/\.m3u8(\?|$)/i.test(url) ? 'ts' : 'm3u8');
      setIsBuffering(true);
      setError(null);
      setVideoKey(k => k + 1);
      return;
    }

    // ── Aparelho não dá conta do codec ───────────────────────────────────────
    // Insistir aqui é perda de tempo garantida: o decodificador não vai passar a
    // existir na próxima tentativa. Antes o usuário encarava os 5 retries (2+4+
    // 8+15+30s = mais de um minuto de espera) para chegar na mesma conclusão.
    if (isDecoderError) {
      setError('Este aparelho não consegue decodificar este canal (codec ou resolução acima do suportado).');
      setIsBuffering(false);
      setRetryingIn(null);
      return;
    }

    // ── Soluço de feed ao vivo: reconecta na hora, sem tela de erro ───────────
    // Num canal ao vivo a maioria das falhas é o feed piscando por um segundo,
    // ou o player ficando para trás da janela do stream (BehindLiveWindow). O
    // caminho normal — tela vermelha de erro + 2s de espera — transformava um
    // engasgo de rede numa queda de canal.
    //
    // Uma tentativa silenciosa por sessão de reprodução: o onLoad zera o
    // retryCount quando volta a tocar, então cada incidente isolado ganha a sua.
    // Falhando de novo, cai no fluxo normal de erro e backoff — canal morto
    // continua sendo reportado como morto.
    const liveHiccup =
      channelIsLive(playingChannelRef.current) || exception.includes('BehindLiveWindow');
    if (liveHiccup && !liveHiccupUsedRef.current && !staleList) {
      liveHiccupUsedRef.current = true;
      setIsBuffering(true);
      setError(null);
      setVideoKey(k => k + 1);
      return;
    }

    setError(msg);
    setIsBuffering(false);
    scheduleRetry(retryCount);
  }, [retryCount, sourceType, scheduleRetry, refreshSourceAndRetry]);

  const onEnd = useCallback(() => {
    const ch = playingChannelRef.current;

    // AO VIVO: "fim" de stream = queda do feed (fim da janela de buffer), não fim de
    // conteúdo. Reconecta silenciosamente em vez de marcar assistido e fechar o player.
    if (channelIsLive(ch)) {
      setPaused(false);
      setIsPlaying(true);
      setIsBuffering(true);
      setVideoKey(k => k + 1);
      return;
    }

    setIsPlaying(false);
    setPaused(true);
    if (heartbeatTimer.current) clearInterval(heartbeatTimer.current);

    // Marca como assistido — local (todas as fontes) e, se Jellyfin, também no servidor
    if (ch?.id) markWatchedLocal(ch.id);
    if (ch?.id?.startsWith('jf-')) {
      const parsed = parseJellyfinVideoUrl(ch.url);
      if (parsed) {
        const creds = getJellyfinCreds(parsed.host);
        if (creds?.userId && creds?.apiKey) {
          markJellyfinWatched(parsed.host, creds.apiKey, creds.userId, parsed.itemId).catch(() => {});
        }
      }
    }

    // Auto-play do próximo: só com playlist explícita (episódios da série). Sem playlist
    // (filme) ou no último episódio → fecha o player. Evita "pular" para outro filme.
    const idx = currentIndexRef.current;
    const list = siblingsRef.current;
    if (hasPlaylistRef.current && idx >= 0 && idx < list.length - 1) {
      playChannel(list[idx + 1]);
    } else {
      onRequestCloseRef.current?.();
    }
  }, [getJellyfinCreds, markWatchedLocal, playChannel]);

  const seekToSeconds = useCallback((seconds: number) => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (IS_WEB) {
        if (typeof v.seek === 'function') {
          v.seek(seconds);
        } else {
          const el = document.querySelector('video') as HTMLVideoElement | null;
          if (el) el.currentTime = seconds;
        }
      } else {
        v.seek(seconds);
      }
    } catch (_) { }
    positionRef.current = seconds;
    setPosition(seconds);
  }, []);

  const seekBy = useCallback((seconds: number) => {
    if (isLive) return;
    const max = seekableDuration || duration;
    if (!max) return;

    // Passo FIXO a partir da posição real atual — sem aceleração (30s) e sem projeção
    // (seekTargetRef). Isso dá avanço previsível e evita o "overshoot": ao soltar o D-pad,
    // como cada salto parte da posição efetiva, não há alvo acumulado correndo na frente.
    const next = Math.max(0, Math.min(max, positionRef.current + seconds));
    seekToSeconds(next);
    showOSDTemporarily();
  }, [duration, seekableDuration, isLive, seekToSeconds, showOSDTemporarily]);

  const seekTo = useCallback((pct: number) => {
    if (isLive) return;
    const max = seekableDuration || duration;
    if (!max) return;
    const next = Math.max(0, Math.min(max, pct * max));
    seekToSeconds(next);
    // Rearma o timer do OSD (o seekBy já fazia isso; aqui faltava). Não é só
    // conforto: quem chama isto é o PanResponder da barra de progresso, e o
    // PlayerOSD DESMONTA quando o OSD esconde. Arrastar por mais tempo que o
    // timeout do OSD desmontava o componente no meio do gesto — aí nem
    // onPanResponderRelease nem Terminate rodam, e o handle de interação que o
    // PanResponder abriu no grant fica preso PARA SEMPRE. Com a fila do
    // InteractionManager travada, todo runAfterInteractions do app morre: era
    // assim que a Home voltava só com o hero, sem fileira nenhuma.
    showOSDTemporarily();
  }, [duration, seekableDuration, isLive, seekToSeconds, showOSDTemporarily]);

  /**
   * Botão "Pular": vai pro fim do trecho. Créditos com próximo episódio na fila
   * pulam direto pro próximo (o que sobra depois dos créditos é cena pós-crédito
   * só às vezes — e quem quiser ver é só não apertar).
   */
  const skipSegment = useCallback(() => {
    const seg = activeSegmentRef.current;
    if (!seg) return;
    skippedSegmentRef.current = seg;
    activeSegmentRef.current = null;
    setActiveSegment(null);
    if (seg.type === 'Outro') {
      const list = siblingsRef.current;
      const idx = currentIndexRef.current;
      if (hasPlaylistRef.current && idx >= 0 && idx < list.length - 1) {
        playChannel(list[idx + 1]);
        return;
      }
    }
    const max = seekableDuration || duration;
    seekToSeconds(max ? Math.min(seg.end, max) : seg.end);
  }, [playChannel, seekToSeconds, seekableDuration, duration]);

  /**
   * Troca a faixa de áudio Jellyfin durante a reprodução.
   * Usa a prop selectedAudioTrack do react-native-video para instruir o ExoPlayer
   * diretamente — não recarrega o player (Direct Play envia o arquivo completo).
   */
  const switchAudioTrack = useCallback((streamIndex: number) => {
    setCurrentAudioIndex(streamIndex);
  }, []);

  /**
   * Troca a legenda durante a reprodução.
   * Se a legenda selecionada é diferente da carregada no VTT atual, salva a posição
   * e muda vttSubtitleIndex — isso causa setTextTracks → reloadSource no Java,
   * reiniciando o player que retoma via pendingSeekRef.
   * Se for a mesma legenda (ou desativar), só atualiza selectedSubtitleIndex — sem reload.
   */
  const switchSubtitleTrack = useCallback((index: number | null) => {
    setSelectedSubtitleIndex(index);
    if (index !== null && index !== vttSubtitleIndex) {
      // Nova legenda diferente: precisa carregar novo VTT → salva posição e recarrega
      pendingSeekRef.current = positionRef.current;
      setVttSubtitleIndex(index);
    }
    // index === null (desativar) ou mesma legenda: sem reload, selectedTextTrack lida via DISABLED/LANGUAGE
  }, [vttSubtitleIndex]);

  /**
   * Ajusta a sincronia da legenda ativa (ms absolutos). O PlayerScreen resolve o
   * VTT deslocado e muda a uri do textTrack sozinho (efeito reagindo a
   * subtitleOffsetMs) — aqui só guarda a posição antes do reload que isso causa.
   * Sem legenda VTT carregada ainda, só guarda o valor pra quando uma for ativada.
   */
  const setSubtitleOffset = useCallback((ms: number) => {
    setSubtitleOffsetMs(ms);
    if (vttSubtitleIndex !== null) {
      pendingSeekRef.current = positionRef.current;
    }
  }, [vttSubtitleIndex]);

  return {
    videoRef, osdAnim, videoKey, paused, sourceType,
    playingChannel, isPlaying, isBuffering,
    isMuted, volume, error,
    rate, setRate,
    sleepTimerMinutes, sleepTimerEndAt, setSleepTimer,
    retryCount, retryingIn,
    position, duration, seekableDuration,
    showOSD, showSidebar, seekHint,
    isLive, hasPlaylist, currentIndex, totalSiblings: siblings.length, siblings,
    subtitleTracks, selectedSubtitleIndex, setSelectedSubtitleIndex,
    vttSubtitleIndex,
    audioTracks, currentAudioIndex, audioReady, switchAudioTrack,
    switchSubtitleTrack, subtitleOffsetMs, setSubtitleOffset,
    setVolume, setIsMuted, setShowOSD, setShowSidebar,
    showOSDTemporarily, setOsdHover, handleScreenTap,
    togglePlay, playChannel, prevChannel, nextChannel, recallChannel, hasRecall: prevChannelRef.current !== null,
    manualRetry, seekBy, seekTo,
    activeSegment, skipSegment, trickplay,
    onLoad, onProgress, onBuffer, onError, onEnd,
  };
}