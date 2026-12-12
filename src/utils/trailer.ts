import { Linking } from 'react-native';
import { IS_WEB } from './tvDetect';

/** Aceita o id puro ("dQw4w9WgXcQ") ou uma URL do YouTube vinda do painel. */
export function youtubeIdFrom(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/);
  return m ? m[1] : null;
}

/**
 * Abre o trailer no app do YouTube (celular, Android TV, Google TV). Sem app —
 * caso comum no Fire Stick — cai na URL https, que o sistema entrega ao
 * navegador ou ao app que a reivindicar.
 */
export async function openTrailer(youtubeId: string): Promise<void> {
  const web = `https://www.youtube.com/watch?v=${youtubeId}`;
  if (IS_WEB) { window.open(web, '_blank', 'noopener'); return; }
  try {
    await Linking.openURL(`vnd.youtube:${youtubeId}`);
  } catch {
    await Linking.openURL(web).catch(() => {});
  }
}
