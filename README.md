# Biome vs ESLint + Prettier benchmark

Scripts behind the article [Biome vs ESLint + Prettier: A Benchmark on Two Codebases, and the Rules You Lose](https://www.alekseialeinikov.com/en/blog/topics/programming/biome-2026-replace-eslint-prettier-benchmark).

They answer four questions with real open-source TypeScript code (Vue core, Excalidraw and Grafana, pinned in `config.json`):

1. How many files does Biome format differently from Prettier, right after `biome migrate prettier`?
2. Which ESLint rules that are switched on survive `biome migrate eslint`?
3. If every `await something()` statement loses its `await`, which linter notices?
4. How long do format check, lint and type-aware lint take, and how many cores do they use?

## Run it

Needs Node.js 24 or newer, git and hyperfine 2. Packages are installed without their install scripts.

```bash
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix react-stack
node scripts/fetch.mjs

# 1. formatter output
node scripts/format-diff.mjs

# 2. rule migration
node scripts/migrate-rules.mjs react-stack src/App.tsx

# 3. missing awaits (needs the type packages of the project)
(cd work/src/excalidraw && npx pnpm@11.28.12 install --ignore-scripts --frozen-lockfile)
node scripts/missing-await.mjs work/src/excalidraw packages excalidraw-app

# 4. timing
node scripts/prepare-timing.mjs
for p in excalidraw grafana; do scripts/bench.sh format $p; scripts/bench.sh lint $p; done
scripts/bench.sh threads grafana
node scripts/missing-await.mjs work/src/excalidraw packages excalidraw-app --prepare
RUNS=5 scripts/bench.sh typed excalidraw
node scripts/summary.mjs
```

`SLOW_RUNS=3` shortens the ESLint and Prettier runs on Grafana.

## What keeps the comparison fair

- Format check: every tool checks a TypeScript-only tree that it formatted itself, so nobody pays for printing diffs.
- Lint: only the 56 recommended rules that ESLint, Biome and Oxlint all implement. Same name does not mean same behaviour, so the finding counts differ.
- ESLint also runs with `--concurrency auto` and with a warm cache, Prettier with its parallel CLI and with a warm cache.
- `summary.mjs` prints busy cores and peak memory next to the wall time.
- Everything lands in `work/`, which git ignores.
