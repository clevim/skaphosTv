/**
 * widgetSync.ts — empurra os itens de "continuar assistindo" pro widget de
 * tela inicial (Android). Sem o módulo nativo (iOS/web/dev client antigo sem
 * rebuild), a chamada é um no-op silencioso — nunca deve derrubar o app.
 */
import { NativeModules, Platform } from 'react-native';
import { Channel } from '../types';
import { getSeriesBaseName } from './channelUtils';
import { ContinueWatchingItem } from '../store/watchProgress';
import { resolveChannelType } from '../store/useStore';
import { IS_NATIVE_TV } from './tvDetect';

const SkaphosWidget = (NativeModules as any)?.SkaphosWidget;
const SkaphosWatchNext = (NativeModules as any)?.SkaphosWatchNext;

function deepLinkFor(channel: Channel): string {
  const series = channel.seriesRef;
  if (series) {
    const id = series.tvgId || series.id;
    return `com.skaphostv.app://open?type=series&id=${encodeURIComponent(id)}&name=${encodeURIComponent(getSeriesBaseName(series.name))}`;
  }
  const id = channel.tvgId || channel.id;
  // Recentes da Home guardam a SÉRIE (sem seriesRef) — abre a tela da série, não Detail
  if (resolveChannelType(channel) === 'series') {
    return `com.skaphostv.app://open?type=series&id=${encodeURIComponent(id)}&name=${encodeURIComponent(getSeriesBaseName(channel.name))}`;
  }
  return `com.skaphostv.app://open?type=movie&id=${encodeURIComponent(id)}`;
}

/** Envia até 3 itens realmente em progresso pro widget (o resto não ajuda ali). */
export function syncContinueWatchingWidget(items: ContinueWatchingItem[]): void {
  if (Platform.OS !== 'android' || !SkaphosWidget?.updateContinueWatching) return;
  const payload = items
    .filter(i => i.progress > 0)
    .slice(0, 3)
    .map(({ channel, progress }) => ({
      name: channel.seriesRef ? getSeriesBaseName(channel.seriesRef.name) : channel.name,
      sub: `${Math.round(progress * 100)}% assistido`,
      deepLink: deepLinkFor(channel),
    }));
  try { SkaphosWidget.updateContinueWatching(JSON.stringify(payload)); } catch (_) { /* noop */ }
}

/**
 * Android TV: publica os itens em andamento na linha "Continuar assistindo"
 * (Watch Next) da tela inicial do launcher. O nativo reconcilia — o que sai
 * desta lista sai do launcher também. Sem módulo (APK antigo) → no-op.
 */
export function syncWatchNext(items: ContinueWatchingItem[]): void {
  if (!IS_NATIVE_TV || !SkaphosWatchNext?.sync) return;
  const payload = items
    .filter(i => i.progress > 0 && i.entry)
    .slice(0, 10)
    .map(({ channel, entry }) => {
      const series = channel.seriesRef;
      const isEpisode = !!series || resolveChannelType(channel) === 'series';
      return {
        id: channel.id,
        type: isEpisode ? 'episode' : 'movie',
        title: series ? getSeriesBaseName(series.name) : isEpisode ? getSeriesBaseName(channel.name) : channel.name,
        episodeTitle: series ? channel.name : undefined,
        description: channel.plot,
        poster: channel.logo || series?.logo,
        durationMs: Math.round((entry!.durationSec || 0) * 1000),
        positionMs: Math.round((entry!.positionSec || 0) * 1000),
        lastEngagementMs: entry!.updatedAt,
        deepLink: deepLinkFor(channel),
      };
    });
  try { SkaphosWatchNext.sync(JSON.stringify(payload)); } catch (_) { /* noop */ }
}
