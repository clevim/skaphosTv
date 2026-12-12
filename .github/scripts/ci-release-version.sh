#!/usr/bin/env bash
# ci-release-version.sh — usado pelo workflow Release a cada push na master.
#
# Decide a versão do release, grava nos arquivos (sync-version.js), commita o
# bump e cria a tag. Imprime no $GITHUB_OUTPUT: tag=vX.Y.Z
#
# Regras:
#   - Versão do app.json ainda SEM tag (você rodou set-version à mão) → usa ela.
#   - Já tem tag → incrementa a partir da maior entre app.json e a última tag
#     (BUMP = patch | minor | major; padrão patch).
#   - Mudou código nativo desde a última tag (android/ fora das linhas de versão,
#     patches/ ou dependências do package.json) e o runtimeVersion não foi
#     trocado à mão → roda com --native (o release exige APK novo).
set -euo pipefail
cd "$(dirname "$0")/../.."

BUMP="${BUMP:-patch}"
OUT="${GITHUB_OUTPUT:-/dev/stdout}"

semver_max() { printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1; }

CUR="$(node -p "require('./app.json').expo.version")"
LAST_TAG="$(git tag -l 'v*.*.*' --sort=-v:refname | head -1)"
LAST="${LAST_TAG#v}"

if [ -z "$LAST_TAG" ] || ! git rev-parse -q --verify "refs/tags/v$CUR" >/dev/null; then
  NEXT="$CUR"
else
  BASE="$(semver_max "$CUR" "$LAST")"
  IFS=. read -r MA MI PA <<<"$BASE"
  case "$BUMP" in
    major) NEXT="$((MA + 1)).0.0" ;;
    minor) NEXT="$MA.$((MI + 1)).0" ;;
    *)     NEXT="$MA.$MI.$((PA + 1))" ;;
  esac
fi

NATIVE=""
if [ -n "$LAST_TAG" ]; then
  changed() { git diff --name-only "$LAST_TAG" HEAD -- "$@"; }
  # Linhas de versão que o próprio sync-version.js reescreve não contam
  noise='versionName|versionCode|expo_runtime_version'
  real_android="$(
    changed android/ | grep -v -e '^android/app/build.gradle$' -e '^android/app/src/main/res/values/strings.xml$' || true
  )"
  gradle_real="$(git diff -U0 "$LAST_TAG" HEAD -- android/app/build.gradle android/app/src/main/res/values/strings.xml \
    | grep -E '^[+-][^+-]' | grep -vE "$noise" || true)"
  deps_changed="$(node -e "
    const {execSync}=require('child_process');
    const old=JSON.parse(execSync('git show $LAST_TAG:package.json'));
    const cur=require('./package.json');
    const pick=p=>JSON.stringify({d:p.dependencies||{},o:p.overrides||{}});
    process.stdout.write(pick(old)!==pick(cur)?'1':'');
  ")"
  rt_old="$(git show "$LAST_TAG:app.json" | node -p "JSON.parse(require('fs').readFileSync(0)).expo.runtimeVersion")"
  rt_cur="$(node -p "require('./app.json').expo.runtimeVersion")"
  if [ "$rt_old" = "$rt_cur" ] && { [ -n "$real_android" ] || [ -n "$gradle_real" ] || [ -n "$(changed patches/)" ] || [ -n "$deps_changed" ]; }; then
    NATIVE="--native"
  fi
fi

echo "Versão: app.json=$CUR · última tag=${LAST_TAG:-nenhuma} → v$NEXT ${NATIVE:+(nativo: runtime novo)}"
node scripts/sync-version.js "$NEXT" $NATIVE

if ! git diff --quiet; then
  git add -A app.json package.json android/app/build.gradle android/app/src/main/res/values/strings.xml src/generated/appVersion.ts
  # Push feito com o GITHUB_TOKEN não dispara workflows → sem loop de release.
  git commit -q -m "v$NEXT"
  git push origin HEAD:master
fi

git tag "v$NEXT"
git push origin "refs/tags/v$NEXT"
echo "tag=v$NEXT" >> "$OUT"
