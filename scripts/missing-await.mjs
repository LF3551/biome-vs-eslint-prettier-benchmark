// Deletes `await` from every statement of the form `await something()` whose value
// the TypeScript checker calls a promise, then asks each linter to find the holes.
// Usage: node scripts/missing-await.mjs work/src/excalidraw packages excalidraw-app
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const prepareOnly = process.argv.includes('--prepare');
const [dir, ...folders] = process.argv.slice(2).filter((a) => a !== '--prepare');
const cwd = realpathSync(dir);
const root = process.cwd();
const bin = (n) => join(root, 'node_modules/.bin', n);
const env = {
    ...process.env,
    BENCH_ROOT: root,
    OXLINT_TSGOLINT_PATH: bin('tsgolint'),
};
const isTest = (f) => /(^|[/.])(tests?|__tests__|spec)([/.]|$)/.test(f);

const tracked = execFileSync('git', ['ls-files', '-z', ...folders], { cwd })
    .toString()
    .split('\0');
const files = tracked.filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts')).map((f) => join(cwd, f));
// The packages' own tsconfig files leave tests out, so every tool gets the root project instead.
// baseUrl goes because TypeScript 7 (inside tsgolint) no longer accepts it; no `paths` depend on it.
const nested = tracked.filter((f) => f.endsWith('/tsconfig.json'));
for (const f of nested) rmSync(join(cwd, f), { force: true });
const { config } = ts.readConfigFile(join(cwd, 'tsconfig.json'), ts.sys.readFile);
delete config.compilerOptions.baseUrl;
writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify(config, null, 2));
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, cwd);
if (prepareOnly) {
    copyFileSync('configs/typed.eslint.config.js', join(cwd, 'bench.eslint.config.mjs'));
    copyFileSync('configs/typed.biome.json', join(cwd, 'biome.json'));
    copyFileSync('configs/typed.oxlintrc.json', join(cwd, 'bench.oxlintrc.json'));
    process.exit();
}
const program = ts.createProgram(files, { ...options, noEmit: true });
const checker = program.getTypeChecker();

const holes = new Map(); // "file:line" -> true
let notPromise = 0;
const edited = [];
for (const file of files) {
    const sf = program.getSourceFile(file);
    const cuts = [];
    (function walk(n) {
        if (ts.isExpressionStatement(n) && ts.isAwaitExpression(n.expression)) {
            const inner = n.expression.expression;
            const type = checker.getTypeAtLocation(inner);
            const isPromise = !(type.flags & ts.TypeFlags.Any) && checker.getPropertyOfType(type, 'then');
            if (isPromise) cuts.push([n.expression.getStart(sf), inner.getStart(sf)]);
            else notPromise++;
        }
        ts.forEachChild(n, walk);
    })(sf);
    if (!cuts.length) continue;
    let text = sf.text;
    for (const [a, b] of cuts.toReversed()) text = text.slice(0, a) + text.slice(b);
    const rel = relative(cwd, file);
    let shift = 0;
    for (const [a, b] of cuts) {
        const line = text.slice(0, a - shift).split('\n').length;
        holes.set(`${rel}:${line}`, true);
        shift += b - a;
    }
    edited.push([file, sf.text, text]);
}

const hit = {
    'typescript-eslint'() {
        copyFileSync(join(root, 'configs/typed.eslint.config.js'), join(cwd, 'bench.eslint.config.mjs'));
        const r = spawnSync(
            bin('eslint'),
            ['--no-inline-config', '-c', 'bench.eslint.config.mjs', '-f', 'json', ...folders],
            { cwd, env, encoding: 'utf8', maxBuffer: 1e9 },
        );
        if (r.status === 2) throw new Error(r.stderr);
        const msgs = JSON.parse(r.stdout).flatMap((f) => f.messages.map((m) => [relative(cwd, f.filePath), m]));
        for (const [f, m] of msgs.filter(([, m]) => m.fatal).slice(0, 3))
            console.log('  fatal', f, m.message.slice(0, 160));
        return msgs.filter(([, m]) => m.ruleId).map(([f, m]) => `${f}:${m.line}`);
    },
    biome() {
        copyFileSync(join(root, 'configs/typed.biome.json'), join(cwd, 'biome.json'));
        const r = spawnSync(bin('biome'), ['lint', '--reporter=github', '--max-diagnostics=none', ...folders], {
            cwd,
            encoding: 'utf8',
            maxBuffer: 1e9,
        });
        return [...r.stdout.matchAll(/title=lint\/nursery\/noFloatingPromises,file=([^,]+),line=(\d+)/g)].map(
            (m) => `${relative(cwd, resolve(cwd, m[1]))}:${m[2]}`,
        );
    },
    oxlint() {
        copyFileSync(join(root, 'configs/typed.oxlintrc.json'), join(cwd, 'bench.oxlintrc.json'));
        const r = spawnSync(bin('oxlint'), ['--type-aware', '-c', 'bench.oxlintrc.json', '-f', 'json', ...folders], {
            cwd,
            env,
            encoding: 'utf8',
            maxBuffer: 1e9,
        });
        const d = JSON.parse(r.stdout).diagnostics;
        for (const x of d.filter((x) => !/no-floating-promises/.test(x.code)).slice(0, 3))
            console.log('  other', x.code, x.message.slice(0, 200));
        return d
            .filter((x) => /no-floating-promises/.test(x.code))
            .map((x) => `${x.filename}:${x.labels[0].span.line}`);
    },
};
const clean = () =>
    ['bench.eslint.config.mjs', 'biome.json', 'bench.oxlintrc.json'].forEach((f) =>
        rmSync(join(cwd, f), { force: true }),
    );

console.log(
    `awaits deleted: ${holes.size} (tests ${[...holes.keys()].filter(isTest).length}), awaits left alone because the value is no promise: ${notPromise}`,
);
const save = {};
for (const phase of ['untouched', 'awaits deleted']) {
    if (phase !== 'untouched') for (const [f, , text] of edited) writeFileSync(f, text);
    for (const [name, run] of Object.entries(hit)) {
        const found = new Set(run());
        const hits = [...holes.keys()].filter((h) => found.has(h));
        save[`${phase}/${name}`] = [...found];
        console.log(
            phase.padEnd(15),
            name.padEnd(18),
            `reports ${found.size}`,
            phase === 'untouched'
                ? ''
                : `| holes found ${hits.length}/${holes.size} | app code ${hits.filter((h) => !isTest(h)).length}/${[...holes.keys()].filter((h) => !isTest(h)).length}`,
        );
    }
}
for (const [f, original] of edited) writeFileSync(f, original);
execFileSync('git', ['checkout', '-q', '--', 'tsconfig.json', ...nested], { cwd });
clean();
writeFileSync('work/missing-await.json', JSON.stringify({ holes: [...holes.keys()], ...save }, null, 1));
