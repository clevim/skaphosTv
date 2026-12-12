// TrickplayThumb — miniatura do quadro (Jellyfin trickplay) acima da barra de
// progresso enquanto o usuário arrasta (celular/web) ou está no modo scrubbing (TV).
//
// O servidor entrega as miniaturas em grades (ex.: 10×10 por imagem). Aqui a
// grade inteira é desenhada dentro de uma "janela" do tamanho de uma miniatura,
// deslocada para mostrar só a célula do instante atual — sem recortar imagem.
import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { JellyfinTrickplay } from '../utils/jellyfinLoader';
import { IS_TV } from '../utils/tvDetect';
import { colors } from '../utils/theme';

const DISPLAY_W = IS_TV ? 256 : 168;

interface Props {
  tp: JellyfinTrickplay;
  /** segundos */
  position: number;
  /** 0..1 — posição do marcador na barra */
  pct: number;
  /** largura da barra, px (para centralizar a prévia no marcador sem vazar) */
  barWidth: number;
}

export default function TrickplayThumb({ tp, position, pct, barWidth }: Props) {
  const perTile = tp.tileWidth * tp.tileHeight;
  const idx = Math.max(0, Math.min(tp.count - 1, Math.floor((position * 1000) / tp.intervalMs)));
  const tile = Math.floor(idx / perTile);
  const cell = idx % perTile;
  const col = cell % tp.tileWidth;
  const row = Math.floor(cell / tp.tileWidth);

  const w = DISPLAY_W;
  const h = Math.round((w * tp.height) / tp.width);
  const left = Math.max(0, Math.min(Math.max(0, barWidth - w), pct * barWidth - w / 2));

  return (
    <View pointerEvents="none" style={[styles.frame, { width: w, height: h, left }]}>
      <Image
        source={{ uri: tp.tileUrl(tile) }}
        style={{ position: 'absolute', width: w * tp.tileWidth, height: h * tp.tileHeight, left: -col * w, top: -row * h }}
        contentFit="fill"
        cachePolicy="memory-disk"
        // Sem fade: a prévia acompanha o dedo/D-pad quadro a quadro
        transition={0}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    position: 'absolute',
    bottom: 26,
    overflow: 'hidden',
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.white,
    backgroundColor: '#000',
  },
});
