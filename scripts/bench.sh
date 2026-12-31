#!/bin/bash
# Usage: scripts/bench.sh <format|lint|threads|typed> <project>
# Wall time, CPU time and exit codes come from hyperfine. Every tool writes to /dev/null.
set -euo pipefail
root=$(pwd -P); bin=$root/node_modules/.bin; t=$root/work/time/$2; out=$root/work/time/$1-$2
runs=${RUNS:-10}; slow=${SLOW_RUNS:-$runs}
hf() { hyperfine -i -w 1 --style basic "$@"; }
case $1 in
format)
    (cd "$t/prettier" && rm -rf node_modules/.cache && "$bin/prettier" --check --cache . >/dev/null
     hf -r "$slow" --export-json "$out-prettier.json" -n 'Prettier' "$bin/prettier --check ." -n 'Prettier, parallel CLI' "env PRETTIER_EXPERIMENTAL_CLI=1 $bin/prettier --check --no-cache ." -n 'Prettier, warm cache' "$bin/prettier --check --cache .")
    (cd "$t/biome" && hf -r "$runs" --export-json "$out-biome.json" -n 'Biome' "$bin/biome format --files-max-size=5000000 .")
    (cd "$t/oxfmt" && hf -r "$runs" --export-json "$out-oxfmt.json" -n 'Oxfmt' "$bin/oxfmt --check .")
    ;;
lint)
    cd "$t/lint"
    "$bin/eslint" --cache --cache-location "$t/.eslintcache" . >/dev/null || true
    hf -r "$slow" --export-json "$out-eslint.json" -n 'ESLint' "$bin/eslint ." -n 'ESLint --concurrency auto' "$bin/eslint --concurrency auto ." -n 'ESLint, warm cache' "$bin/eslint --cache --cache-location $t/.eslintcache ."
    hf -r "$runs" --export-json "$out-native.json" -n 'Biome' "$bin/biome lint --max-diagnostics=1 --files-max-size=5000000 ." -n 'Oxlint' "$bin/oxlint --quiet -f json ."
    ;;
threads) # how much of the gap is plain parallelism (BIOME_THREADS only affects `biome ci`)
    for n in 1 4; do
        (cd "$t/biome" && hf -r "$runs" --export-json "$out-format-biome-$n.json" -n "Biome format, $n threads" "env RAYON_NUM_THREADS=$n $bin/biome format --files-max-size=5000000 .")
        (cd "$t/oxfmt" && hf -r "$runs" --export-json "$out-format-oxfmt-$n.json" -n "Oxfmt, $n threads" "$bin/oxfmt --check --threads=$n .")
        (cd "$t/lint" && hf -r "$runs" --export-json "$out-lint-$n.json" -n "Biome lint, $n threads" "env RAYON_NUM_THREADS=$n $bin/biome lint --max-diagnostics=1 --files-max-size=5000000 ." -n "Oxlint, $n threads" "$bin/oxlint --quiet -f json --threads=$n .")
    done
    ;;
typed) # run `node scripts/missing-await.mjs work/src/excalidraw packages excalidraw-app --prepare` first
    cd "$root/work/src/$2"; export BENCH_ROOT=$root OXLINT_TSGOLINT_PATH=$bin/tsgolint
    hf -r "$runs" --export-json "$root/work/time/typed-$2.json" \
        -n 'typescript-eslint' "$bin/eslint --no-inline-config -c bench.eslint.config.mjs packages excalidraw-app" \
        -n 'typescript-eslint --concurrency auto' "$bin/eslint --concurrency auto --no-inline-config -c bench.eslint.config.mjs packages excalidraw-app" \
        -n 'Oxlint + tsgolint' "$bin/oxlint --type-aware -c bench.oxlintrc.json packages excalidraw-app" \
        -n 'Biome' "$bin/biome lint --max-diagnostics=1 packages excalidraw-app"
    ;;
esac
