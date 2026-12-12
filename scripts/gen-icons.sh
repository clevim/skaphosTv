#!/usr/bin/env bash
# Gera todos os ícones/logos do app a partir de assets/brand/ (emblem.png, emblem-mono.png, banner.png).
# Uso: bash scripts/gen-icons.sh   (precisa do ImageMagick 7: magick)
set -euo pipefail
cd "$(dirname "$0")/.."
B=assets/brand R=android/app/src/main/res T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
BG='#0a0714'

# Emblema recortado e centralizado num quadrado transparente.
sq() { magick "$1" -trim +repage -background none -gravity center -extent "%[fx:max(w,h)]x%[fx:max(w,h)]" "$2"; }
sq $B/emblem.png $T/e.png
sq $B/emblem-mono.png $T/m.png
# fit <src> <canvas> <pct do emblema> <fundo> <saida>
fit() { magick -size ${2}x${2} "$4" \( "$1" -resize $(( $2 * $3 / 100 ))x \) -gravity center -composite "$5"; }

magick $T/e.png -resize 1024x1024 assets/logo.png                       # logo no app (splash animada)
magick -size 1024x1024 radial-gradient:'#1c1238'-"$BG" $T/bg.png
fit $T/e.png 1024 86 $T/bg.png assets/icon.png                          # ícone cheio (iOS/web/cabeçalho)
fit $T/e.png 1024 62 xc:none assets/adaptive-icon.png                   # frente do adaptativo: zona segura 66%
fit $T/m.png 1024 54 xc:none $T/mono.png
magick assets/icon.png -resize 64x64 assets/favicon.png
fit $T/e.png 1242 34 xc:'#06030d' assets/splash.png

for p in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
  IFS=: read d s f <<<"$p"
  magick assets/icon.png -resize ${s}x${s} $R/mipmap-$d/ic_launcher.png
  magick assets/icon.png -resize ${s}x${s} \( -size ${s}x${s} xc:none -fill white -draw "circle $((s/2)),$((s/2)) $((s/2)),0" \) \
    -compose DstIn -composite $R/mipmap-$d/ic_launcher_round.png
  magick assets/adaptive-icon.png -resize ${f}x${f} $R/mipmap-$d/ic_launcher_foreground.png
  magick $T/mono.png -resize ${f}x${f} $R/mipmap-$d/ic_launcher_monochrome.png
done
for p in mdpi:160 hdpi:240 xhdpi:320 xxhdpi:480 xxxhdpi:640; do
  IFS=: read d w <<<"$p"
  magick $B/banner.png -resize ${w}x$((w*9/16))! $R/mipmap-television-$d/ic_launcher.png
done
for d in drawable drawable-xhdpi; do magick $B/banner.png -resize 640x360! $R/$d/tv_banner.png; done
echo ok
