export interface Channel {
  id: string;
  name: string;
  url: string;
  logo?: string;
  group?: string;
  /** Fonte (IPTVSource.id) a que este canal pertence — permite múltiplas fontes coexistirem */
  sourceId?: string;
  tvgId?: string;
  quality?: string;
  isFavorite?: boolean;
  // Tipo explícito da Xtream API — mais confiável que heurística de grupo
  streamType?: 'live' | 'movie' | 'series';
  // Metadata rica da Xtream API (séries e filmes)
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  rating?: string;
  releaseDate?: string;
  backdrop?: string;
  /**
   * Cabeçalhos HTTP exigidos por ESTE stream, declarados na lista M3U via
   * #EXTVLCOPT (http-user-agent / http-referrer). Vários provedores recusam
   * (403) qualquer requisição que não use o agente que eles publicam na lista.
   * Ausentes na esmagadora maioria dos canais — só ocupam espaço quando existem.
   */
  httpUserAgent?: string;
  httpReferrer?: string;
  /**
   * Quando o item entrou no catálogo do provedor (epoch em SEGUNDOS).
   *
   * Vem do `added` (live/VOD) ou `last_modified` (séries) da API Xtream — dados
   * que já eram baixados e descartados. É o que permite uma fileira de
   * "Adicionados recentemente" de VERDADE, em vez de adivinhar pelo ano escrito
   * no título (que é o ano de LANÇAMENTO da obra, coisa diferente).
   */
  addedAt?: number;
  /** Episódios: título humano ("Pilot") — o `name` fica padronizado como "Série SxxEyy" */
  epTitle?: string;
  /** Episódios: duração real em segundos (Xtream duration_secs / Jellyfin RunTimeTicks) */
  durationSecs?: number;
  // Jellyfin: posição de retomada em ticks de 100ns (dividir por 10_000_000 para segundos)
  resumePositionTicks?: number;
  /**
   * Episódios de série (Xtream/Jellyfin) carregam uma referência ao canal da SÉRIE-pai.
   * Usado para que "continuar assistindo" guarde a série (e reabra a SeriesScreen) em vez
   * do episódio solto — cujo id/URL não permitem rebuscar a lista de episódios.
   * Nunca é persistido (só o canal da série, que é plano, vai para os recentes).
   */
  seriesRef?: Channel;
}

/** Shape compartilhado das faixas de legenda Jellyfin (evita importação circular com jellyfinLoader) */
export interface SubtitleTrack {
  index: number;
  displayTitle: string;
  language: string;
  isExternal: boolean;
  vttUrl: string;
}

/** Shape compartilhado das faixas de áudio Jellyfin (evita importação circular com jellyfinLoader) */
export interface AudioTrack {
  index: number;
  displayTitle: string;
  language: string;
  isDefault: boolean;
}

export type RootStackParamList = {
  /** tab: aba a abrir (trilho da TV chamado de outra tela). */
  Home: { tab?: string } | undefined;
  Player: {
    channel: Channel;
    initialSubtitleIndex?: number | null;
    initialSubtitleTracks?: SubtitleTrack[];
    initialAudioIndex?: number | null;
    initialAudioTracks?: AudioTrack[];
    /** Lista ordenada de episódios (séries) para auto-play do próximo ao terminar. */
    playlist?: Channel[];
    /** Índice de `channel` dentro de `playlist`. */
    playlistIndex?: number;
  };
  Setup: undefined;
  Settings: undefined;
  Series: { seriesName: string; channels: Channel[] };
  Detail: { channel: Channel; relatedChannels?: Channel[] };
  EPG: undefined;
};
