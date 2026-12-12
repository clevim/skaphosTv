import React, { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import {
  View, Text, StyleSheet, FlatList, ScrollView,
  ActivityIndicator, useWindowDimensions, Animated,
  BackHandler, DeviceEventEmitter, Platform,
} from 'react-native';
import { useNavigation, useIsFocused, useRoute, RouteProp } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useStore, IPTVSource, resolveChannelType } from '../store/useStore';
import ChannelCard, { LiveChannelRow, LIVE_ROW_STRIDE } from '../components/ChannelCard';
import HomeContent from '../components/HomeContent';
import { afterInteractions } from '../utils/afterInteractions';
import SearchContent from '../components/SearchContent';
import TVFocusable from '../components/TVFocusable';
import TopHeader from '../components/TopHeader';
import BottomTabBar from '../components/BottomTabBar';
import TVSideRail, { RAIL_W } from '../components/TVSideRail';
import { colors, spacing, fontSize, radius, fontFamily } from '../utils/theme';
import { RootStackParamList, Channel } from '../types';
import { loadSourceChannels } from '../utils/sourceLoader';
import { useChannelFilter } from '../hooks/useChannelFilter';
import { useAppLayout } from '../hooks/useAppLayout';
import { getSeriesBaseName, LAUNCH_YEAR, NAV_ITEMS, cleanGroupName } from '../utils/channelUtils';
import { searchChannels, SearchType } from '../utils/search';
import { useRecentSearches } from '../store/recentSearches';
import { useWatchEntries, watchStatusFor } from '../store/watchProgress';
import TVCatalogLayout from '../components/TVCatalogLayout';
import TVSearchContent from '../components/TVSearchContent';

import { IS_TV, IS_MOBILE, IS_WEB, IS_NATIVE_TV } from '../utils/tvDetect';
import { dlog } from '../utils/debugLog';
import { checkExpiringSources } from '../utils/xtreamApi';
import { lockLandscape } from '../utils/orientation';
import { useTVFocusMemory } from '../utils/tvFocusMemory';
import { whenNotPlaying } from '../utils/playbackGate';
import { splashIsCovering } from '../utils/bootSplash';
import { pageJumpTarget } from '../utils/gridJump';
import { useAccentColors } from '../hooks/useAccentColors';

// Barra de abas inferior: layout de smartphone (TV e web usam a top bar).
const HAS_BOTTOM_NAV = IS_MOBILE;

// Teclas do controle que o MainActivity repassa pro JS (android.view.KeyEvent).
// Fora do player ninguém as ouvia — o controle da Fire Stick tem ⏪ ⏩ e ☰
// parados enquanto o usuário segura o direcional por meio minuto num catálogo.
const KEY_MENU         = 82;
const KEY_REWIND       = 89;
const KEY_FAST_FORWARD = 90;

// Ordenação das grades — cicla nesta ordem ao tocar o botão de ordenar.
const SORT_CYCLE = ['default', 'az', 'rating'] as const;
const SORT_ICON: Record<typeof SORT_CYCLE[number], string> = {
  default: 'swap-vertical-outline', az: 'text-outline', rating: 'ribbon-outline',
};
const SORT_LABEL: Record<typeof SORT_CYCLE[number], string> = {
  default: 'Padrão', az: 'A-Z', rating: 'Avaliação',
};

// ── FlatItem ─────────────────────────────────────────────────────────────────
// Componente intermediário com React.memo + useCallback por item.
// Sem isso, inline arrows no renderCard criam novas refs para todos os 2288 itens
// a cada render, quebrando o memo do ChannelCard.
interface FlatItemProps {
  item: Channel;
  index: number;
  isPlaying: boolean;
  isFavorite: boolean;
  epCount: number;
  contentType: 'live' | 'movies' | 'series';
  cardWidth: number;
  cardHeight: number;
  displayName?: string;
  progress: number;
  watched: boolean;
  onPress: (channel: Channel) => void;
  onLongPress: (id: string) => void;
  /** Foco inicial da TV — concedido UMA vez por sessão (ver preferredGrantedRef). */
  preferredFocus?: boolean;
}

const FlatItem = memo(function FlatItem({
  item, index, isPlaying, isFavorite, epCount, contentType,
  cardWidth, cardHeight, displayName, progress, watched, onPress, onLongPress,
  preferredFocus,
}: FlatItemProps) {
  const handlePress     = useCallback(() => onPress(item),     [onPress, item]);
  const handleLongPress = useCallback(() => onLongPress(item.id), [onLongPress, item.id]);
  return (
    <ChannelCard
      channel={item}
      displayName={displayName}
      isPlaying={isPlaying}
      isFavorite={isFavorite}
      onPress={handlePress}
      onLongPress={handleLongPress}
      onToggleFavorite={handleLongPress}
      hasTVPreferredFocus={preferredFocus}
      episodeCount={epCount > 1 ? epCount : undefined}
      contentType={contentType}
      progress={progress}
      watched={watched}
      cardWidth={cardWidth}
      cardHeight={cardHeight}
    />
  );
}, (prev, next) =>
  prev.isPlaying  === next.isPlaying  &&
  prev.isFavorite === next.isFavorite &&
  prev.item       === next.item       &&
  prev.displayName === next.displayName &&
  prev.progress   === next.progress   &&
  prev.watched    === next.watched    &&
  prev.cardWidth  === next.cardWidth  &&
  prev.cardHeight === next.cardHeight &&
  // Precisa entrar na comparação: é a mudança de `preferredFocus` para true que
  // faz o Android chamar requestFocus() no card — memoizá-la fora mataria o
  // salto de página (a grade rolava e o foco ficava para trás).
  prev.preferredFocus === next.preferredFocus
);

export default function HomeScreen() {
  const acc = useAccentColors();
  // Devolve o foco do D-pad pro item de onde o usuário saiu ao voltar pra cá
  useTVFocusMemory();

  const { width } = useWindowDimensions();
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  // Seletores por campo: a tela só re-renderiza quando o campo usado muda
  // (o destructure de useStore() re-renderizava a cada mudança de QUALQUER campo)
  const channels       = useStore(s => s.channels);
  const groups         = useStore(s => s.groups);
  const selectedGroup  = useStore(s => s.selectedGroup);
  const isLoading      = useStore(s => s.isLoading);
  // Booleano: o rótulo muda a cada 3000 itens e re-renderizaria a Home inteira.
  const bgLoad         = useStore(s => !!s.bgLoad);
  const loadError      = useStore(s => s.loadError);
  const sources        = useStore(s => s.sources);
  const favorites      = useStore(s => s.favorites);
  const recentChannels = useStore(s => s.recentChannels);
  const currentChannel = useStore(s => s.currentChannel);
  const watchEntries   = useWatchEntries();
  const channelIndex   = useStore(s => s.channelIndex);
  const sortMode       = useStore(s => s.settings.sortMode);
  const updateSettings = useStore(s => s.updateSettings);
  const setSelectedGroup      = useStore(s => s.setSelectedGroup);
  const setLoading            = useStore(s => s.setLoading);
  const setLoadError          = useStore(s => s.setLoadError);
  const setCurrentChannel     = useStore(s => s.setCurrentChannel);
  const toggleFavorite        = useStore(s => s.toggleFavorite);
  const loadFromStorage       = useStore(s => s.loadFromStorage);
  const replaceSourceChannels = useStore(s => s.replaceSourceChannels);

  const [navKey, setNavKey]         = useState('home');
  // true entre o toque na aba e o fim da montagem do novo catálogo (skeleton)
  const [switching, setSwitching]   = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // Query com debounce (evita re-buscar a cada tecla em listas grandes) + filtro de tipo
  const [searchDebounced, setSearchDebounced] = useState('');
  const [searchType, setSearchType] = useState<SearchType>('all');
  const [filterGenre, setFilterGenre] = useState<string | null>(null);
  const [filterYear, setFilterYear] = useState<string | null>(null);
  const [filterQuality, setFilterQuality] = useState<string | null>(null);
  const recentQueries = useRecentSearches(s => s.queries);
  const clearRecentSearches = useRecentSearches(s => s.clear);
  const [categorySearch, setCategorySearch] = useState('');
  const { mainContentH } = useAppLayout();

  // Grid: volta ao topo ao trocar seção/categoria (a lista NÃO é mais remontada
  // via key — remontar destruía o foco do D-pad e recriava todos os cards)
  const listRef = useRef<FlatList<Channel>>(null);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [navKey, selectedGroup]);

  // Refs para centralizar o chip ativo na barra horizontal de categorias
  const chipScrollRef    = useRef<ScrollView>(null);
  const chipLayoutsRef   = useRef<Record<string, { x: number; width: number }>>({});
  const chipScrollWRef   = useRef(0);
  const isLoadingSourcesRef = useRef(false);

  // "Atualizando catálogo": alguma fonte está sendo rebuscada da rede (boot com
  // cache parcial, refresh em background, retry de categoria vazia). Enquanto
  // ativo, categoria vazia mostra loading em vez de "Nenhum item encontrado" —
  // o conteúdo não sumiu, está recarregando. Contador (ref) porque recargas se
  // sobrepõem (retry do boot chama loadSomeSources dentro do próprio wrap).
  const [refreshingSources, setRefreshingSources] = useState(false);
  const refreshingCountRef = useRef(0);
  const beginRefreshing = useCallback(() => {
    refreshingCountRef.current++;
    setRefreshingSources(true);
  }, []);
  const endRefreshing = useCallback(() => {
    refreshingCountRef.current = Math.max(0, refreshingCountRef.current - 1);
    if (refreshingCountRef.current === 0) setRefreshingSources(false);
  }, []);

  // Quando a categoria ativa muda, centraliza o chip correspondente
  useEffect(() => {
    if (!selectedGroup) return;
    const layout = chipLayoutsRef.current[selectedGroup];
    if (!layout) return;
    const targetX = layout.x - chipScrollWRef.current / 2 + layout.width / 2;
    chipScrollRef.current?.scrollTo({ x: Math.max(0, targetX), animated: true });
  }, [selectedGroup]);


  useEffect(() => {
    const init = async () => {
      const tBoot = Date.now();
      dlog('[perf][boot] loadFromStorage iniciado');
      await loadFromStorage();
      const state = useStore.getState();
      dlog(`[perf][boot] loadFromStorage: ${Date.now() - tBoot}ms — ${state.channels.length} canais em memória, ${state.sources.length} fontes`);
      if (state.sources.length === 0) return;

      // Espera o primeiro paint/gestos assentarem antes de disparar reload de rede
      // pesado — senão ele compete pela thread JS bem na janela em que o usuário
      // acabou de abrir o app e já tenta tocar em algo (ficava "travado" ao reabrir).
      // Com prazo: preso aqui, a reconciliação de catálogo abaixo nunca rodava e
      // a Home ficava com o que houvesse (ou nada) em cache — ver afterInteractions.
      //
      // ATRÁS DA SPLASH essa espera não tem razão de existir: o usuário não
      // alcança a tela, então não há interação com que competir, e a animação roda
      // na UI thread (Reanimated) sem depender do JS. Adiantar o reload aqui é
      // exatamente o "prefire": a rede começa a trabalhar dentro da janela que a
      // animação de entrada já ia ocupar, em vez de só depois dela sair.
      if (!splashIsCovering()) {
        await new Promise<void>(resolve => afterInteractions(() => resolve()));
      }

      // Reconciliação por fonte: o cache de canais é debounced/serializado, então
      // pode ficar PARCIAL se o app fechar no meio. O Xtream carrega em 3 fases
      // (live → filmes → SÉRIES por último), cada uma com save debounced — se o app
      // fecha antes da fase de séries gravar, o cache fica com a fonte incompleta
      // (tipicamente sem as séries). Detectar só "fonte sem NENHUM canal" não pegava
      // esse caso: a fonte tinha live+filmes, era considerada completa e as séries
      // nunca voltavam. Aqui comparamos o que há em cache com o total esperado
      // (source.channelCount, gravado após a carga completa) e recarregamos a fonte
      // inteira quando o cache está abaixo do esperado.
      const incompleteSources = (srcs: IPTVSource[], chans: Channel[]): IPTVSource[] => {
        const counts = new Map<string, number>();
        for (const c of chans) {
          if (c.sourceId) counts.set(c.sourceId, (counts.get(c.sourceId) ?? 0) + 1);
        }
        return srcs.filter(s => {
          const have = counts.get(s.id) ?? 0;
          if (have === 0 || s.partial) return true;             // nada em cache / carga interrompida
          const expected = s.channelCount ?? 0;
          // Tolerância de 15%: o catálogo do servidor varia um pouco entre cargas.
          return expected > 0 && have < expected * 0.85;        // cache parcial (ex.: faltam séries)
        });
      };

      let missing = incompleteSources(state.sources, state.channels);
      if (missing.length > 0) {
        const counts = new Map<string, number>();
        for (const c of state.channels) if (c.sourceId) counts.set(c.sourceId, (counts.get(c.sourceId) ?? 0) + 1);
        for (const s of missing) {
          dlog(`[perf][boot] fonte "${s.name}" incompleta: tem ${counts.get(s.id) ?? 0} em cache, esperava ${s.channelCount ?? 0} → vai recarregar da rede`);
        }
      }

      // Cache completo porém VELHO: painéis Xtream rotacionam ids de VOD E de
      // canais ao vivo — URLs em cache passam a responder 406/404 e o canal "não
      // abre" até recarregar a fonte. Revalida TODAS as fontes em background (a
      // lista em cache continua na tela; os dados novos entram silenciosamente).
      // 3h (era 12h): o ao vivo é o que se abre logo ao reabrir o app, e era o
      // que mais sofria com a janela longa. ponytail: constante única; janela
      // por tipo de conteúdo exigiria cache por fase — só se 3h ainda doer.
      const CACHE_STALE_MS = 3 * 60 * 60 * 1000;
      const cacheStale = Date.now() - (state.channelsSavedAt || 0) > CACHE_STALE_MS;

      // Fontes completas que serão atualizadas em background:
      //  - Jellyfin sempre (API rápida);
      //  - todas quando o cache está velho (rotação de ids).
      const bgRefresh = state.sources.filter(
        s => !missing.some(m => m.id === s.id) && (cacheStale || s.type === 'jellyfin'),
      );

      // Fontes faltantes/incompletas → recarrega da rede (mostra loading se nada na tela).
      // Retry com backoff: no boot frio a rede/proxy pode ainda não estar pronta e a
      // carga falhava silenciosamente, deixando a fonte vazia/parcial até o reload manual.
      if (missing.length > 0) {
        // Segura o "atualizando" durante TODO o ciclo de retries (incluindo os
        // sleeps entre tentativas) — sem isso a categoria piscaria vazio↔loading.
        beginRefreshing();
        const RETRY_DELAYS = [3000, 6000, 12000];
        const missingIds = new Set(missing.map(s => s.id));
        for (let attempt = 0; ; attempt++) {
          const tReload = Date.now();
          dlog(`[perf][boot] recarregando ${missing.length} fonte(s) incompleta(s), tentativa ${attempt + 1}`);
          await loadSomeSources(missing);
          dlog(`[perf][boot] loadSomeSources terminou em ${Date.now() - tReload}ms`);
          // Reavalia com o MESMO critério de completude (presença não basta: uma fonte
          // parcial que falhou em recarregar continuaria "presente" e pararia o retry).
          // Relê as fontes da store: o channelCount pode ter sido atualizado pela recarga.
          const fresh = useStore.getState();
          missing = incompleteSources(
            fresh.sources.filter(s => missingIds.has(s.id)),
            fresh.channels,
          );
          if (missing.length === 0 || attempt >= RETRY_DELAYS.length) break;
          await new Promise(r => setTimeout(r, RETRY_DELAYS[attempt]));
        }
        endRefreshing();
      }

      dlog(`[perf][boot] bgRefresh: ${bgRefresh.length} fonte(s) (cacheStale=${cacheStale})`);
      // Atualização em background das fontes completas (Jellyfin sempre; todas se cache velho)
      if (bgRefresh.length > 0) beginRefreshing();
      // A ENTREGA espera o vídeo parar. replaceSourceChannels varre o catálogo
      // inteiro, refaz o índice, serializa megabytes pro disco e ainda troca o
      // `channels` da store — o que re-renderiza até o player, que assina esse
      // campo. Rodando por baixo de um filme, isso é travadinha na tela; e não
      // tem urgência nenhuma, o usuário está assistindo (ver playbackGate).
      const bgPromises = bgRefresh.map((src) => {
        const tBg = Date.now();
        return loadOneSource(src)
          .then(({ channels: chs, groups: grps }) => {
            dlog(`[perf][boot] bgRefresh "${src.name}" terminou em ${Date.now() - tBg}ms, ${chs.length} canais`);
            // ponytail: a lista fica retida em memória até o vídeo parar (uma
            // segunda cópia do catálogo). Se isso apertar a RAM da Fire Stick,
            // o caminho é descartar e refazer a busca depois, não segurar.
            if (chs.length > 0) whenNotPlaying(() => replaceSourceChannels(src.id, chs, grps));
          })
          .catch(() => {});
      });
      if (bgRefresh.length > 0) Promise.allSettled(bgPromises).then(endRefreshing);

      // Alerta proativo de fonte Xtream vencendo — no máximo 1 notificação por
      // fonte por dia (throttle em AsyncStorage), pra não repetir toda vez que
      // o app abre enquanto a conta estiver nos últimos dias de validade.
      checkExpiringSources(state.sources);
    };
    init();
  }, []);

  const loadOneSource = (source: IPTVSource) => loadSourceChannels(source);

  const loadAllSources = async (sourcesToLoad: IPTVSource[], forceRefresh = false) => {
    if (!forceRefresh && useStore.getState().channels.length > 0) return;
    if (isLoadingSourcesRef.current) return;
    isLoadingSourcesRef.current = true;
    beginRefreshing();
    setLoading(true);
    setLoadError(null);
    try {
      // Carrega todas as fontes em paralelo, cada uma marcada com seu sourceId.
      // Cada fonte é ENTREGUE assim que fica pronta, não no fim de todas.
      //
      // Antes o Promise.allSettled colhia tudo e só então o loop chamava
      // replaceSourceChannels. Duas consequências: uma fonte rápida ficava
      // refém da lenta (tela parada no spinner com o catálogo dela já baixado),
      // e os canais de TODAS as fontes coexistiam na memória até a última
      // terminar — o mesmo pico que o carregamento em fases foi criado para
      // evitar, reintroduzido um nível acima. Entregando na hora, o array de
      // cada fonte vira lixo assim que é commitado.
      //
      // O número de rebuilds do índice não muda: o loop antigo já chamava
      // replaceSourceChannels uma vez por fonte. Muda só QUANDO.
      let anyLoaded = false;
      await Promise.allSettled(
        sourcesToLoad.map(async (src) => {
          const data = await loadOneSource(src);
          if (data.channels.length === 0) return;
          await replaceSourceChannels(src.id, data.channels, data.groups);
          // Recarga completa: encerra uma carga em fases interrompida (senão o boot
          // veria `partial` e recarregaria a fonte de novo a cada abertura).
          if (src.partial) useStore.getState().updateSource(src.id, { partial: false });
          anyLoaded = true;
        }),
      );
      if (!anyLoaded) setLoadError('Nenhum canal encontrado nas fontes configuradas');
    } finally {
      setLoading(false);
      isLoadingSourcesRef.current = false;
      endRefreshing();
    }
  };

  /** Carrega da rede um subconjunto específico de fontes (sem o guard de "já tem canais"),
   *  preservando os canais das demais. Usado no boot para reconciliar fontes faltantes. */
  const loadSomeSources = async (sourcesToLoad: IPTVSource[]) => {
    if (sourcesToLoad.length === 0 || isLoadingSourcesRef.current) return;
    isLoadingSourcesRef.current = true;
    beginRefreshing();
    // Só exibe o spinner global se ainda não há nada na tela
    const showSpinner = useStore.getState().channels.length === 0;
    if (showSpinner) { setLoading(true); setLoadError(null); }
    try {
      // Cada fonte é ENTREGUE assim que fica pronta, não no fim de todas.
      //
      // Antes o Promise.allSettled colhia tudo e só então o loop chamava
      // replaceSourceChannels. Duas consequências: uma fonte rápida ficava
      // refém da lenta (tela parada no spinner com o catálogo dela já baixado),
      // e os canais de TODAS as fontes coexistiam na memória até a última
      // terminar — o mesmo pico que o carregamento em fases foi criado para
      // evitar, reintroduzido um nível acima. Entregando na hora, o array de
      // cada fonte vira lixo assim que é commitado.
      //
      // O número de rebuilds do índice não muda: o loop antigo já chamava
      // replaceSourceChannels uma vez por fonte. Muda só QUANDO.
      let anyLoaded = false;
      await Promise.allSettled(
        sourcesToLoad.map(async (src) => {
          const data = await loadOneSource(src);
          if (data.channels.length === 0) return;
          await replaceSourceChannels(src.id, data.channels, data.groups);
          // Recarga completa: encerra uma carga em fases interrompida (senão o boot
          // veria `partial` e recarregaria a fonte de novo a cada abertura).
          if (src.partial) useStore.getState().updateSource(src.id, { partial: false });
          anyLoaded = true;
        }),
      );
      if (showSpinner && !anyLoaded) setLoadError('Nenhum canal encontrado nas fontes configuradas');
    } finally {
      if (showSpinner) setLoading(false);
      isLoadingSourcesRef.current = false;
      endRefreshing();
    }
  };

  const handleRefresh = useCallback(() => {
    const state = useStore.getState();
    if (state.sources.length > 0) loadAllSources(state.sources, true);
  }, []);

  const jellyfinSources = useMemo(
    () => sources.filter(s => s.type === 'jellyfin'),
    [sources],
  );

  const {
    filteredGroups,
    filteredChannels,
    favoritesSet,
    favChannels,
    episodeCountMap,
  } = useChannelFilter({ navKey, selectedGroup, channels, groups, favorites, categorySearch, channelIndex, sources, sortMode });

  const fadeAnim      = useRef(new Animated.Value(1)).current;
  const isFirstMount  = useRef(true);

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      setCategorySearch('');
      return;
    }
    Animated.timing(fadeAnim, { toValue: 0, duration: 110, useNativeDriver: true }).start(() => {
      setCategorySearch('');
      Animated.timing(fadeAnim, { toValue: 1, duration: 190, useNativeDriver: true }).start();
    });
  }, [navKey, selectedGroup]);

  // Debounce da query (200ms) — evita re-buscar a cada tecla na lista inteira
  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(searchQuery), 200);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const searchResults = useMemo(() => {
    if (navKey !== 'search') return [];
    return searchChannels(channels, searchDebounced, searchType, 100, sources, {
      genre: filterGenre, year: filterYear, quality: filterQuality,
    });
  }, [channels, searchDebounced, searchType, navKey, sources, filterGenre, filterYear, filterQuality]);

  // Opções disponíveis pros filtros combinados — gêneros já vêm prontos do
  // channelIndex; qualidade é um conjunto fixo; anos são extraídos sob demanda
  // (só quando a busca está aberta) pra não escanear o catálogo à toa.
  const genreOptions = useMemo(
    () => (channelIndex?.topGenres ?? []).map(g => g.genre),
    [channelIndex],
  );
  const yearOptions = useMemo(() => {
    if (navKey !== 'search') return [];
    const years = new Set<string>();
    for (const c of channels) {
      const y = c.releaseDate?.slice(0, 4);
      if (y && /^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a)).slice(0, 20);
  }, [channels, navKey]);
  const QUALITY_OPTIONS = ['4K', 'FHD', 'HD', 'SD'];

  const handleChannelPress = useCallback((channel: Channel) => {
    // Xtream/Jellyfin definem streamType explicitamente — tem precedência sobre heurística
    const isSingleEpisodeSeries = channel.streamType === 'series';
    const type = resolveChannelType(channel);

    if (type === 'series') {
      if (isSingleEpisodeSeries) {
        // Xtream/Jellyfin: um canal por série; a SeriesScreen busca os episódios via API
        // usando o id da SÉRIE. Se o que chegou aqui for um EPISÓDIO solto (recente salvo
        // por versões antigas, ou hero), o id/URL são do episódio e a API não acha nada
        // ("Nenhum episódio disponível"). Então recuperamos a série-pai:
        //   1) seriesRef embutido (episódios criados nesta versão);
        //   2) casamento pelo nome-base na lista de canais (cobre recentes antigos).
        const looksLikeEpisode = /S\d+\s*E\d+/i.test(channel.name) || channel.id?.startsWith('ep-');
        const seriesEntry =
          channel.seriesRef ??
          (looksLikeEpisode
            ? channels.find(c => c.streamType === 'series' &&
                getSeriesBaseName(c.name) === getSeriesBaseName(channel.name))
            : undefined) ??
          channel;
        navigation.navigate('Series', { seriesName: seriesEntry.name, channels: [seriesEntry] });
        return;
      }
      // M3U: agrupa todos os episódios pelo nome base (comportamento original)
      const baseName = getSeriesBaseName(channel.name);
      const seriesChannels = channels
        .filter(c => getSeriesBaseName(c.name) === baseName && resolveChannelType(c) === 'series')
        .sort((a, b) => {
          const ma = a.name.match(/S(\d+)\s*E(\d+)/i);
          const mb = b.name.match(/S(\d+)\s*E(\d+)/i);
          if (!ma || !mb) return 0;
          return (parseInt(ma[1]) * 1000 + parseInt(ma[2])) - (parseInt(mb[1]) * 1000 + parseInt(mb[2]));
        });
      if (seriesChannels.length > 0) {
        navigation.navigate('Series', { seriesName: baseName, channels: seriesChannels });
        return;
      }
    }

    if (type === 'movies') {
      const isJellyfinMovie = channel.id?.startsWith('jf-') && channel.streamType === 'movie';
      // `byGroup` já entrega só os canais deste grupo — antes cada OK num filme
      // varria o catálogo INTEIRO para achar 9 relacionados, e é a última coisa
      // que roda antes de navegar: era demora sentida entre apertar e a tela abrir.
      const sameGroup = channelIndex?.byGroup.get(channel.group ?? '') ?? [];
      const related = (isJellyfinMovie
        ? sameGroup.filter(c => c.id !== channel.id)
        : sameGroup.filter(c => c.id !== channel.id && resolveChannelType(c) === 'movies')
      ).slice(0, 9);
      navigation.navigate('Detail', { channel, relatedChannels: related });
      return;
    }

    setCurrentChannel(channel);
    // Inicia o lock de orientação antes de navegar para evitar a rotação visível ao entrar no player
    lockLandscape();
    navigation.navigate('Player', { channel });
  }, [navigation, setCurrentChannel, channels, channelIndex]);

  // Hero "Assistir": inicia a reprodução direto (filme/ao vivo → player). Para série,
  // vai à tela da série (precisa escolher episódio). Diferente de handleChannelPress,
  // que para filme abre os Detalhes — esse é o comportamento do botão "Detalhes".
  const handleHeroWatch = useCallback((channel: Channel) => {
    const type = resolveChannelType(channel);
    if (type === 'series') { handleChannelPress(channel); return; }
    setCurrentChannel(channel);
    lockLandscape();
    navigation.navigate('Player', { channel });
  }, [navigation, setCurrentChannel, handleChannelPress]);

  // Busca: ao abrir um resultado, registra a query nas buscas recentes
  const handleSearchResultPress = useCallback((channel: Channel) => {
    if (searchQuery.trim()) useRecentSearches.getState().add(searchQuery.trim());
    handleChannelPress(channel);
  }, [searchQuery, handleChannelPress]);

  // Categoria (Ao Vivo/Filmes/Séries) aberta VAZIA com fontes ativas → o catálogo
  // provavelmente ficou incompleto (carga interrompida no meio das fases do Xtream).
  // Recarrega as fontes da rede pra não deixar o usuário abrir um catálogo pela
  // metade. No máximo 1 tentativa por categoria por sessão (Set), pra não
  // martelar a rede quando a fonte realmente não tem aquele tipo de conteúdo.
  const emptyReloadTriedRef = useRef(new Set<string>());
  const handleNavPress = useCallback((key: string) => {
    // Guia de programação é uma TELA (não uma seção da Home)
    if (key === 'epg') {
      navigation.navigate('EPG');
      return;
    }
    if (key === 'live' || key === 'movies' || key === 'series') {
      const state = useStore.getState();
      const count = state.channelIndex?.counts[key] ?? 0;
      // bgLoad: a fonte nova ainda está trazendo filmes/séries — recarregar duplicaria.
      if (count === 0 && state.sources.length > 0 && !state.bgLoad && !emptyReloadTriedRef.current.has(key)) {
        emptyReloadTriedRef.current.add(key);
        loadSomeSources(state.sources);
      }
    }
    // Pinta o skeleton ANTES do commit pesado do novo catálogo (que bloqueia a JS
    // thread por segundos); sem o adiamento o skeleton nem chegava a aparecer.
    setSwitching(true);
    setTimeout(() => {
      setNavKey(key);
      setSelectedGroup(null);
      setSearchQuery('');
      // Timeout separado: roda só depois do commit (batch) do novo catálogo.
      setTimeout(() => setSwitching(false), 0);
    }, 60);
  }, [navigation]);

  // Trilho da TV usado em outra tela: navigate('Home', { tab }) abre a aba aqui.
  const route = useRoute<RouteProp<RootStackParamList, 'Home'>>();
  const routeTab = route.params?.tab;
  useEffect(() => {
    if (!routeTab) return;
    handleNavPress(routeTab);
    navigation.setParams({ tab: undefined });
  }, [routeTab]);

  // "Estou com sorte": abre uma mídia aleatória dentro do que está filtrado no momento
  // (categoria + subcategoria selecionada). Usa a mesma lista exibida no grid.
  const handleRandomPick = useCallback(() => {
    if (filteredChannels.length === 0) return;
    const pick = filteredChannels[Math.floor(Math.random() * filteredChannels.length)];
    handleChannelPress(pick);
  }, [filteredChannels, handleChannelPress]);

  // Ordenação das grades — cicla Padrão → A-Z → Mais assistido → Padrão.
  const handleCycleSort = useCallback(() => {
    const idx = SORT_CYCLE.indexOf(sortMode);
    updateSettings({ sortMode: SORT_CYCLE[(idx + 1) % SORT_CYCLE.length] });
  }, [sortMode, updateSettings]);

  // ── Controle remoto ────────────────────────────────────────────────────────
  //
  // A Home é UMA tela só do stack, mas tem três níveis próprios dentro dela
  // (seção → subcategoria → busca) que o histórico de navegação não enxerga.
  // Sem isto, o Voltar do controle caía direto no comportamento padrão do
  // Android e MINIMIZAVA o app de dentro de "Filmes › Ação" — a tecla que em
  // qualquer app de TV significa "um nível acima" jogava o usuário pra fora.
  //
  // A Home continua MONTADA embaixo de Detalhe/Série/Player, e listener de
  // BackHandler montado continua recebendo tecla. `focusedRef` é o que impede
  // esta tela de roubar o Voltar (e as teclas de mídia) da tela de cima.
  const isScreenFocused = useIsFocused();
  const focusedRef = useRef(isScreenFocused);
  focusedRef.current = isScreenFocused;

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!focusedRef.current) return false;
      if (navKey === 'search' && searchQuery) { setSearchQuery(''); return true; }
      if (selectedGroup)                      { setSelectedGroup(null); return true; }
      if (navKey !== 'home')                  { setNavKey('home'); return true; }
      return false;   // já está na raiz: deixa o Android minimizar
    });
    return () => sub.remove();
  }, [navKey, selectedGroup, searchQuery, setSelectedGroup]);

  // Responsive card grid — formato portrait (poster 2:3)
  const CARD_MARGIN = IS_TV ? 6 : 4;
  const gridPadding = spacing.md;
  // Em TV o layout tem sidebar de 240px + 1px divisor — subtrair para não vazar
  const TV_SIDEBAR_W = 241;
  const availableW = IS_TV ? width - TV_SIDEBAR_W - RAIL_W : width;
  // slot base: card + margens dos dois lados
  const SLOT_BASE = IS_TV ? 160 + CARD_MARGIN * 2 : 110 + CARD_MARGIN * 2;
  const numColumns = Math.max(1, Math.floor((availableW - gridPadding * 2) / SLOT_BASE));
  const cardWidth = Math.floor((availableW - gridPadding * 2) / numColumns) - CARD_MARGIN * 2;
  // altura 2:3 (height = width * 1.4 → levemente maior que 2:3 puro para caber badges)
  const cardHeight = Math.round(cardWidth * 1.4);

  // Ao vivo na TV: lista densa de canais (2 colunas de linhas) em vez de pôsteres 2:3.
  const liveList = IS_TV && navKey === 'live';
  // Uma coluna larga (estilo guia): sobra espaço pro que importa no ao vivo —
  // o que está passando agora e o que vem a seguir. Em 2 colunas só cabia o nome.
  const LIVE_COLS = 1;
  const liveRowW = Math.floor((availableW - gridPadding * 2) / LIVE_COLS) - 8; // 8 = 2 × LIVE_ROW_MARGIN (TV)

  // Fixed info-section height (matches ChannelCard minHeight) → enables getItemLayout
  const INFO_H = IS_TV ? 72 : 56;
  // Full row height: poster + info + card margins (top + bottom)
  const ROW_H = liveList ? LIVE_ROW_STRIDE : cardHeight + INFO_H + CARD_MARGIN * 2;
  const gridCols = liveList ? LIVE_COLS : numColumns;

  // Mobile: altura REAL do ListHeaderComponent (título + chips). Sem somá-la ao
  // offset, todos os offsets do getItemLayout ficavam ~110px errados — a
  // virtualização errava a janela visível e os cards "pulavam" de posição.
  // Na TV/web não há header na lista (fica 0).
  const [listHeaderH, setListHeaderH] = useState(0);

  // ⚠️ Com numColumns > 1 a FlatList empacota N cards por linha e a
  // VirtualizedList passa a indexar LINHAS — o `index` que chega aqui já é o da
  // linha, não o do card. Dividir por numColumns de novo fazia N linhas
  // seguidas devolverem o MESMO offset: a altura total do conteúdo saía
  // numColumns× menor que a real e a busca binária da janela visível caía em
  // quadros sobrepostos. É a grade "pulando de posição" e travando ao rolar
  // catálogo grande. (O `index` do renderItem continua sendo o do CARD — os dois
  // espaços de índice convivem na mesma FlatList.)
  const getItemLayout = useCallback(
    (_: any, rowIndex: number) => ({
      length: ROW_H,
      offset: listHeaderH + gridPadding + ROW_H * rowIndex,
      index: rowIndex,
    }),
    [ROW_H, gridPadding, listHeaderH]
  );

  // ── Salto de página (⏩ / ⏪) ───────────────────────────────────────────────
  // Deslocamento atual da grade, anotado num ref: o onScroll já é entregue à
  // FlatList para virtualizar, então piggyback nele não custa render nem
  // travessia de bridge a mais.
  const gridOffsetRef = useRef(0);
  const onGridScroll = useCallback((e: any) => {
    gridOffsetRef.current = e.nativeEvent.contentOffset.y;
  }, []);

  // Card que deve receber o foco no próximo render. No Android
  // `hasTVPreferredFocus` chama requestFocus() toda vez que a prop VIRA true —
  // serve tanto pro card que acabou de montar depois do salto quanto pro que já
  // estava na tela, então o salto funciona a qualquer distância.
  const [jumpIndex, setJumpIndex] = useState<number | null>(null);
  useEffect(() => {
    if (jumpIndex == null) return;
    // Solta a concessão: mantida, remontar aquele card (rolagem, troca de
    // filtro) puxaria o foco de volta pra ele do nada.
    const t = setTimeout(() => setJumpIndex(null), 400);
    return () => clearTimeout(t);
  }, [jumpIndex]);

  const pageJump = useCallback((dir: 1 | -1) => {
    const target = pageJumpTarget({
      dir,
      total: filteredChannels.length,
      numColumns: gridCols,
      rowHeight: ROW_H,
      viewportHeight: mainContentH,
      scrollY: gridOffsetRef.current,
      contentTop: listHeaderH + gridPadding,
    });
    if (!target) return;
    // scrollToIndex indexa LINHAS aqui (ver getItemLayout acima).
    listRef.current?.scrollToIndex({ index: target.row, animated: false });
    // Adianta o offset em vez de esperar o onScroll voltar: o MainActivity solta
    // uma repetição a cada 130 ms enquanto ⏩ está segurado, e o evento de rolagem
    // não fecha esse ciclo a tempo — sem isto o segundo salto lia a posição do
    // primeiro e o avanço empacava no lugar.
    gridOffsetRef.current = listHeaderH + gridPadding + target.row * ROW_H;
    setJumpIndex(target.cardIndex);
  }, [filteredChannels.length, mainContentH, ROW_H, gridCols, listHeaderH, gridPadding]);

  // ⏩/⏪ saltam uma tela de conteúdo; ☰ cicla a ordenação (A-Z é o que torna um
  // catálogo de 15 mil itens navegável, e estava escondido num ícone da sidebar).
  // As três teclas já chegam do nativo; só o player as escutava.
  useEffect(() => {
    if (!IS_NATIVE_TV) return;
    const sub = DeviceEventEmitter.addListener('SkaphosKeyDown', (keyCode: number) => {
      if (!focusedRef.current || navKey === 'home' || navKey === 'search') return;
      if (keyCode === KEY_FAST_FORWARD)  pageJump(1);
      else if (keyCode === KEY_REWIND)   pageJump(-1);
      else if (keyCode === KEY_MENU)     handleCycleSort();
    });
    return () => sub.remove();
  }, [navKey, pageJump, handleCycleSort]);

  // hasTVPreferredFocus chama requestFocus() TODA vez que a view MONTA no
  // Android. O card 0 vive numa lista virtualizada: rolar longe e voltar, trocar
  // filtro ou reordenar favoritos REMONTA o item 0 → o foco "resetava pro início
  // da página" em toda ação. Concede o foco inicial UMA única vez por montagem
  // da tela; depois disso a continuidade de foco fica com o Android.
  const preferredGrantedRef = useRef(false);

  const renderCard = useCallback(
    (item: Channel, index: number) => {
      const type: 'live' | 'movies' | 'series' = resolveChannelType(item);
      const isSeries = type === 'series';
      const baseName = isSeries ? getSeriesBaseName(item.name) : item.name;
      const epCount = isSeries ? (episodeCountMap.get(baseName) || 0) : 0;
      // Badge de "assistindo"/"assistido": filme mapeia 1:1 pro watchProgress (id
      // estável), então mostra os dois. Série na grade geral é só o pick arbitrário
      // do dedup do catálogo (sem noção de progresso) — mostrar "assistido" aqui
      // seria enganoso (pode não ser o episódio certo), então só a barra de "em
      // curso" quando o PRÓPRIO pick tiver progresso; sem check de concluído.
      const status = type === 'live' ? { watched: false, progress: 0 } : watchStatusFor(watchEntries[item.id]);
      const watched = type === 'movies' && status.watched;
      const progress = type === 'live' ? 0 : status.progress;
      // Passa o item com referência ESTÁVEL + displayName separado — evita criar
      // objeto novo por render (que quebrava o memo das séries).
      let preferredFocus = false;
      if (jumpIndex != null) {
        preferredFocus = index === jumpIndex;
      } else if (index === 0 && IS_TV && !preferredGrantedRef.current) {
        preferredGrantedRef.current = true;
        preferredFocus = true;
      }
      if (liveList) {
        return (
          <LiveChannelRow
            key={item.id}
            channel={item}
            width={liveRowW}
            number={index + 1}
            isPlaying={currentChannel?.id === item.id}
            isFavorite={favoritesSet.has(item.id)}
            onPress={() => handleChannelPress(item)}
            onLongPress={() => toggleFavorite(item.id)}
            hasTVPreferredFocus={preferredFocus}
          />
        );
      }
      return (
        <FlatItem
          key={item.id}
          item={item}
          displayName={isSeries ? baseName : undefined}
          index={index}
          isPlaying={currentChannel?.id === item.id}
          isFavorite={favoritesSet.has(item.id)}
          epCount={epCount}
          contentType={type}
          progress={progress}
          watched={watched}
          cardWidth={cardWidth}
          cardHeight={cardHeight}
          onPress={handleChannelPress}
          onLongPress={toggleFavorite}
          preferredFocus={preferredFocus}
        />
      );
    },
    [currentChannel?.id, favoritesSet, handleChannelPress, toggleFavorite, episodeCountMap, cardWidth, cardHeight, watchEntries, jumpIndex, liveList, liveRowW]
  );

  const renderFlatItem = useCallback(
    ({ item, index }: { item: Channel; index: number }) => renderCard(item, index),
    [renderCard]
  );

  const keyExtractor = useCallback((item: Channel) => item.id, []);


  const sectionTitle = selectedGroup
    ? (navKey === 'year'
        ? `${selectedGroup} ${LAUNCH_YEAR}`
        : cleanGroupName(selectedGroup))
    : NAV_ITEMS.find(n => n.key === navKey)?.label || '';

  // Vem pronta do useChannelFilter — antes esta linha refazia, idêntica, a
  // varredura que o hook já fazia: dois passes no catálogo inteiro para o mesmo
  // array, refeitos a cada favoritar/desfavoritar.
  const favoriteChannels = favChannels;

  // Content area height: subtract tab bar on mobile, top bar on TV
  const contentH = HAS_BOTTOM_NAV ? mainContentH - 60 : mainContentH;

  const renderContent = () => {
    if (switching) return <CatalogSkeleton />;
    if (isLoading) {
      return (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={acc.accent2} />
          <Text style={styles.loadingText}>Carregando canais...</Text>
        </View>
      );
    }
    if (loadError) {
      return (
        <View style={styles.center}>
          <Ionicons name="warning" size={48} color={colors.red} />
          <Text style={styles.errorText}>{loadError}</Text>
          {/* Foco preferido: sem ele o D-pad fica órfão quando o grid some */}
          <TVFocusable onPress={() => navigation.navigate('Setup')} style={[styles.retryBtn, { backgroundColor: acc.accent }]} focusStyle={{ backgroundColor: acc.accent2 }} hasTVPreferredFocus={IS_TV}>
            <Text style={styles.retryBtnText}>Configurar Fonte</Text>
          </TVFocusable>
        </View>
      );
    }
    if (navKey === 'home') {
      return (
        <HomeContent
          recentChannels={recentChannels}
          favoriteChannels={favoriteChannels}
          sourcesEmpty={sources.length === 0}
          renderCard={renderCard}
          cardWidth={cardWidth}
          contentH={contentH}
          channels={channels}
          topGenres={channelIndex?.topGenres ?? []}
          recentlyAdded={channelIndex?.recentlyAdded ?? []}
          onChannelPress={handleChannelPress}
          onWatch={handleHeroWatch}
          onDetails={handleChannelPress}
          onNavPress={handleNavPress}
        />
      );
    }
    if (navKey === 'search') {
      if (IS_TV) {
        return (
          <TVSearchContent
            query={searchQuery}
            onQueryChange={setSearchQuery}
            results={searchResults}
            onResultPress={handleSearchResultPress}
            searchType={searchType}
            onSearchTypeChange={setSearchType}
            recent={recentQueries}
            onRecentPress={setSearchQuery}
            onClearRecent={clearRecentSearches}
            genreOptions={genreOptions}
            filterGenre={filterGenre}
            onFilterGenreChange={setFilterGenre}
            yearOptions={yearOptions}
            filterYear={filterYear}
            onFilterYearChange={setFilterYear}
            qualityOptions={QUALITY_OPTIONS}
            filterQuality={filterQuality}
            onFilterQualityChange={setFilterQuality}
          />
        );
      }
      return (
        <SearchContent
          query={searchQuery}
          onQueryChange={setSearchQuery}
          results={searchResults}
          onResultPress={handleSearchResultPress}
          searchType={searchType}
          onSearchTypeChange={setSearchType}
          recent={recentQueries}
          onRecentPress={setSearchQuery}
          onClearRecent={clearRecentSearches}
          genreOptions={genreOptions}
          filterGenre={filterGenre}
          onFilterGenreChange={setFilterGenre}
          yearOptions={yearOptions}
          filterYear={filterYear}
          onFilterYearChange={setFilterYear}
          qualityOptions={QUALITY_OPTIONS}
          filterQuality={filterQuality}
          onFilterQualityChange={setFilterQuality}
        />
      );
    }
    if (filteredChannels.length === 0) {
      // Favoritos vazio não é "nada encontrado" — é a chance de ensinar como favoritar
      const isEmptyFavorites = navKey === 'favorites';
      // Categoria vazia ENQUANTO as fontes recarregam: o conteúdo não sumiu, está
      // sendo rebuscado — mostra loading em vez do vazio (que induziria o usuário
      // a achar que não há nada).
      const awaitingBg = bgLoad && !searchQuery && (navKey === 'movies' || navKey === 'series' || navKey === 'year');
      if ((refreshingSources || awaitingBg) && !isEmptyFavorites) {
        return (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={acc.accent2} />
            <Text style={styles.loadingText}>{bgLoad ? 'Carregando filmes e séries...' : 'Atualizando catálogo...'}</Text>
          </View>
        );
      }
      return (
        <View style={styles.center}>
          <Ionicons name={isEmptyFavorites ? 'star-outline' : 'tv-outline'} size={64} color={colors.text3} />
          <Text style={styles.emptyTitle}>
            {isEmptyFavorites ? 'Sua lista está vazia' : 'Nenhum item encontrado'}
          </Text>
          <Text style={styles.emptySubtitle}>
            {isEmptyFavorites
              ? (IS_TV
                ? 'Segure OK em qualquer canal, filme ou série para guardar aqui'
                : 'Toque e segure um item — ou toque na ★ — para guardar aqui')
              : 'Tente outro filtro ou categoria'}
          </Text>
          {navKey.startsWith('jf-') && (
            <TVFocusable onPress={handleRefresh} style={[styles.retryBtn, { backgroundColor: acc.accent }]} focusStyle={{ backgroundColor: acc.accent2 }} hasTVPreferredFocus={IS_TV}>
              <Text style={styles.retryBtnText}>Recarregar</Text>
            </TVFocusable>
          )}
        </View>
      );
    }
    // TV: two-panel layout (sidebar + grid)
    if (IS_TV) {
      return (
        <TVCatalogLayout
          title={sectionTitle}
          count={filteredChannels.length}
          groups={filteredGroups}
          selectedGroup={selectedGroup}
          onGroupSelect={setSelectedGroup}
          onReload={handleRefresh}
          onRandom={handleRandomPick}
          onSort={handleCycleSort}
          sortLabel={SORT_LABEL[sortMode]}
          sortIcon={SORT_ICON[sortMode]}
        >
          <Animated.View style={{ flex: 1, minHeight: 0, opacity: fadeAnim }}>
            <FlatList
              ref={listRef}
              style={{ flex: 1 }}
              data={filteredChannels}
              keyExtractor={keyExtractor}
              numColumns={gridCols}
              // Web: remonta a lista ao trocar seção/subcategoria — trocar só o `data`
              // re-renderiza SÍNCRONO toda a janela virtualizada já montada (~200 cards
              // num desktop com windowSize 9), que era a demora sentida ao filtrar.
              // Remontar renderiza apenas o lote inicial (~4 linhas). Na TV física o
              // key fixo fica: remontar destruía o foco do D-pad.
              key={IS_WEB ? `${gridCols}-${navKey}-${selectedGroup ?? ''}` : (liveList ? 'live' : numColumns)}
              renderItem={renderFlatItem}
              contentContainerStyle={styles.grid}
              showsVerticalScrollIndicator={false}
              // Virtualização nativa da FlatList renderiza só a janela visível —
              // sem paginação manual (que causava solavanco e perda de foco).
              initialNumToRender={gridCols * (liveList ? 8 : 4)}
              maxToRenderPerBatch={gridCols * 4}
              updateCellsBatchingPeriod={50}
              // 5 viewports (~110 cards) em vez de 9 (~200): na TV cada card montado
              // é um listener de foco e entra no re-render síncrono da troca de filtro
              windowSize={5}
              removeClippedSubviews={false}
              getItemLayout={getItemLayout}
              onScroll={onGridScroll}
            />
          </Animated.View>
        </TVCatalogLayout>
      );
    }

    // Mobile: header + chips live inside ListHeaderComponent so FlatList
    // is the sole flex child and fills all remaining space correctly.
    const listHeader = (
      <View onLayout={(e) => setListHeaderH(Math.round(e.nativeEvent.layout.height))}>
        {/* Section header */}
        <View style={styles.sectionHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sectionTitle} numberOfLines={1}>{sectionTitle}</Text>
            <Text style={styles.sectionCount}>
              {`${filteredChannels.length.toLocaleString('pt-BR')} ${filteredChannels.length === 1 ? 'título' : 'títulos'}`}
              {sortMode !== 'default' ? ` · ${SORT_LABEL[sortMode]}` : ''}
            </Text>
          </View>
          <TVFocusable accessibilityLabel="Ordenar" onPress={handleCycleSort} style={[styles.topbarIconBtn, { marginRight: 8 }]}>
            <Ionicons name={SORT_ICON[sortMode] as any} size={18} color={acc.accent} />
          </TVFocusable>
          <TVFocusable accessibilityLabel="Item aleatório" onPress={handleRandomPick} style={[styles.topbarIconBtn, { marginRight: 8 }]}>
            <Ionicons name="dice-outline" size={18} color={acc.accent} />
          </TVFocusable>
          <TVFocusable accessibilityLabel="Recarregar" onPress={handleRefresh} style={styles.topbarIconBtn}>
            <Ionicons name="refresh-outline" size={18} color={colors.text2} />
          </TVFocusable>
        </View>

        {/* Category chips */}
        {filteredGroups.length > 0 && (
          <ScrollView
            ref={chipScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipScroll}
            contentContainerStyle={styles.chipRow}
            onLayout={(e) => { chipScrollWRef.current = e.nativeEvent.layout.width; }}
          >
            {/* ponytail: barra de chips do MOBILE, não virtualizada — um painel
                Xtream com 400 categorias monta 400 chips. Na TV este caminho não
                existe (usa TVCatalogLayout, já virtualizado). Fica assim porque a
                centralização do chip ativo depende do onLayout de CADA chip
                (chipLayoutsRef); virtualizar exige trocar isso por getItemLayout
                com largura fixa — mexe no visual. Fazer quando doer no celular. */}
            {filteredGroups.map((g) => {
              const cleanName = cleanGroupName(g);
              const isActive = selectedGroup === g;
              return (
                <View
                  key={g}
                  onLayout={(e) => {
                    chipLayoutsRef.current[g] = {
                      x: e.nativeEvent.layout.x,
                      width: e.nativeEvent.layout.width,
                    };
                  }}
                >
                  <TVFocusable
                    onPress={() => setSelectedGroup(selectedGroup === g ? null : g)}
                    style={[styles.chip, isActive && styles.chipActive]}
                    focusStyle={isActive ? { backgroundColor: acc.accent2 } : undefined}
                  >
                    <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                      {cleanName}
                    </Text>
                  </TVFocusable>
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    );

    return (
      <Animated.View style={{ flex: 1, minHeight: 0, opacity: fadeAnim }}>
        <FlatList
          ref={listRef}
          style={{ flex: 1 }}
          data={filteredChannels}
          keyExtractor={keyExtractor}
          numColumns={numColumns}
          key={numColumns}
          renderItem={renderFlatItem}
          ListHeaderComponent={listHeader}
          contentContainerStyle={styles.grid}
          showsVerticalScrollIndicator={false}
          initialNumToRender={numColumns * 4}
          maxToRenderPerBatch={numColumns * 3}
          updateCellsBatchingPeriod={50}
          windowSize={5}
          removeClippedSubviews
          getItemLayout={getItemLayout}
        />
      </Animated.View>
    );
  };

  return (
    <View style={styles.root}>
      {/* TV: conteúdo começa depois do trilho lateral (absoluto, expande por cima) */}
      <View style={IS_TV ? styles.mainTV : styles.main}>
        {/* Mobile top header inside main */}
        {!IS_TV && (
          <TopHeader
            onSettingsPress={() => navigation.navigate('Settings')}
            onAddPress={() => navigation.navigate('Setup')}
            onSearchPress={() => handleNavPress('search')}
            onGuidePress={() => handleNavPress('epg')}
          />
        )}
        {renderContent()}
      </View>

      {IS_TV && (
        <TVSideRail
          active={navKey}
          onNavPress={handleNavPress}
          onSettingsPress={() => navigation.navigate('Settings')}
          jellyfinSources={jellyfinSources}
        />
      )}

      {/* Bottom tab bar — mobile e web (TV usa a top bar) */}
      {HAS_BOTTOM_NAV && (
        <BottomTabBar active={navKey} onPress={handleNavPress} jellyfinSources={jellyfinSources} />
      )}

      {/* Sem faixa fixa de dicas: OK/setas/Voltar são óbvios e a faixa comia o
          rodapé de toda tela. Os atalhos que ninguém descobriria (⏩/⏪/☰) moram
          no rodapé da sidebar do catálogo, onde valem. */}
    </View>
  );
}


// Skeleton de troca de aba: o catálogo grande leva 2-5 s para montar e a tela
// antiga ficava congelada sem feedback. Blocos pulsantes (driver nativo).
function CatalogSkeleton() {
  const pulse = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.9, duration: 700, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      accessibilityLabel="Carregando"
      style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 14, padding: spacing.xl, opacity: pulse, overflow: 'hidden' }}
    >
      {Array.from({ length: 18 }, (_, i) => (
        <View key={i} style={{ width: 120, height: 170, borderRadius: radius.md, backgroundColor: colors.bg2 }} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg0,
  },
  main: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  mainTV: {
    flex: 1,
    // minHeight:0 é o que faz o grid de cards (FlatList) rolar no web — sem
    // ele, este item flex não encolhe abaixo da altura TOTAL do conteúdo
    // virtualizado (pode passar de 500.000px em listas de 15k+ itens), e a
    // página inteira tenta crescer para caber tudo (fica cortada, sem scroll,
    // e o FlatList acha que a "janela visível" é gigante e renderiza milhares
    // de cards de uma vez — daí a lentidão). O Yoga nativo não tem essa regra
    // de CSS, por isso só quebrava no web.
    // (overflow: 'hidden' removido — bloqueia o FocusFinder do Android TV)
    minHeight: 0,
    marginLeft: RAIL_W,
  },

  // Section header for list views
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: IS_TV ? spacing.xxxl : 22,
    paddingTop: IS_TV ? spacing.lg : 6,
    paddingBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: IS_TV ? 28 : 24,
    fontFamily: fontFamily.semiBold,
    color: colors.text1,
    letterSpacing: -0.6,
  },
  sectionCount: {
    fontFamily: fontFamily.medium, fontVariant: ['tabular-nums'],
    fontSize: 13,
    color: colors.text3,
    marginTop: 2,
  },

  // Category chips
  chipScroll: {
    paddingBottom: 14,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: IS_TV ? spacing.xxxl : 22,
    paddingBottom: 2,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.bg1,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // Foco CLAREIA o controle claro/ativo — o FOCUS_BG translúcido padrão o escurecia
  chipFocused: { backgroundColor: colors.accent2 },
  chipActive: {
    backgroundColor: colors.text1,
    borderColor: colors.text1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.text1,
  },
  chipTextActive: {
    color: colors.textInverse,
    fontWeight: '600',
  },

  // Top bar buttons
  topbarIconBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg1,
    borderWidth: 1,
    borderColor: colors.border,
  },

  grid: {
    padding: spacing.md,
    // Folga extra: foco escala o card (não pode ser cortado) e a barra de dicas
    // (RemoteHints) flutua sobre o rodapé da TV.
    paddingTop: IS_TV ? spacing.lg : spacing.md,
    paddingBottom: HAS_BOTTOM_NAV ? 80 : (IS_TV ? 96 : spacing.md),
  },
  skeletonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: spacing.md,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  loadingText: { color: colors.text2, fontSize: fontSize.md, marginTop: 12 },
  errorText: { color: colors.text2, fontSize: fontSize.sm, textAlign: 'center', maxWidth: 300 },
  retryBtn: {
    backgroundColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  // Foco CLAREIA o botão accent (The Texto Inverso Rule / Salto de Foco — DESIGN.md)
  retryBtnFocused: { backgroundColor: colors.accent2 },
  retryBtnText: { color: colors.textInverse, fontWeight: '600' },
  emptyTitle: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.text1,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: fontSize.sm,
    color: colors.text3,
    textAlign: 'center',
    maxWidth: 320,
  },
});
