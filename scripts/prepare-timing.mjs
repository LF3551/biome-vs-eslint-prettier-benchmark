// Builds the trees and the shared rule set used by bench.sh.
// Format: every tool checks a TypeScript-only tree that it formatted itself, so nobody pays for diffs.
// Lint: only rules that `biome migrate eslint` maps directly and that Oxlint knows by the same name.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = process.cwd();
const bin = (n) => join(root, 'node_modules/.bin', n);
const { projects } = JSON.parse(readFileSync('config.json', 'utf8'));
const find = (d) =>
    execFileSync('find', ['.', '-name', '*.ts', '-o', '-name', '*.tsx'], { cwd: d, maxBuffer: 1e9 })
        .toString()
        .trim()
        .split('\n');
const copyTs = (from, to) => {
    rmSync(to, { recursive: true, force: true });
    for (const f of find(from)) cpSync(join(from, f), join(to, f));
};

// ── shared lint rules ──
const lintDir = resolve('work/time/rules');
rmSync(lintDir, { recursive: true, force: true });
mkdirSync(lintDir, { recursive: true });
writeFileSync(join(lintDir, 'package.json'), '{"type":"module"}');
writeFileSync(join(lintDir, 'biome.json'), '{ "root": true }');
writeFileSync(
    join(lintDir, 'eslint.config.js'),
    `import js from '@eslint/js';\nimport ts from 'typescript-eslint';\nexport default [js.configs.recommended, ...ts.configs.recommended];\n`,
);
const report = spawnSync(bin('biome'), ['migrate', 'eslint'], { cwd: lintDir, encoding: 'utf8' });
const text = report.stdout + report.stderr;
const direct = new Set(
    [
        ...text
            .split(/Rules that can be migrated:/)[1]
            .split(/\n  i /)[0]
            .matchAll(/- ([@\w/-]+)/g),
    ].map((m) => m[1]),
);
const require = createRequire(import.meta.url);
const js = require('@eslint/js').configs.recommended.rules;
const ts = Object.assign({}, ...require('typescript-eslint').configs.recommended.map((c) => c.rules ?? {}));
const on = Object.entries({ ...js, ...ts })
    .filter(([, v]) => ![v].flat().includes('off'))
    .map(([k]) => k);
const known = spawnSync(bin('oxlint'), ['--rules', '-f', 'json'], { encoding: 'utf8', maxBuffer: 1e9 }).stdout;
const ox = new Set(JSON.parse(known).map((r) => `${r.scope}/${r.value}`));
// Oxlint folds a few typescript-eslint rules into the core rule of the same name.
const oxName = (id) => {
    const own = id.replace('@typescript-eslint', 'typescript');
    return id.startsWith('@') && ox.has(own) ? own : `eslint/${id.split('/').at(-1)}`;
};
const shared = on.filter((id) => direct.has(id) && ox.has(oxName(id)));
console.log(
    'shared rules:',
    shared.length,
    'of',
    on.length,
    'recommended;',
    'not shared:',
    on.filter((id) => !shared.includes(id)).join(' '),
);

const dropped = on.filter((id) => !shared.includes(id));
writeFileSync(
    join(lintDir, 'eslint.shared.config.js'),
    `import { createRequire } from 'node:module';
const require = createRequire(${JSON.stringify(join(root, 'package.json'))});
const ts = require('typescript-eslint');
export default [{ files: ['**/*.ts', '**/*.tsx'], plugins: { '@typescript-eslint': ts.plugin }, languageOptions: { parser: ts.parser }, linterOptions: { reportUnusedDisableDirectives: 'off' }, rules: ${JSON.stringify(Object.fromEntries(shared.map((id) => [id, 'error'])))} }];
`,
);
// Biome gets the same list through its own migration.
writeFileSync(
    join(lintDir, 'eslint.config.js'),
    `import ts from 'typescript-eslint';\nexport default [{ plugins: { '@typescript-eslint': ts.plugin }, rules: ${JSON.stringify(Object.fromEntries(shared.map((id) => [id, 'error'])))} }];\n`,
);
execFileSync(bin('biome'), ['migrate', 'eslint', '--write'], { cwd: lintDir, stdio: 'ignore' });
const biome = JSON.parse(readFileSync(join(lintDir, 'biome.json'), 'utf8'));
Object.assign(biome, { formatter: { enabled: false }, assist: { enabled: false } });
biome.linter.domains = { types: 'none', project: 'none', react: 'none', test: 'none' };
const oxlint = {
    plugins: ['typescript'],
    categories: { correctness: 'off' },
    rules: Object.fromEntries(shared.map((id) => [oxName(id).replace('eslint/', ''), 'error'])),
};

for (const [name, { prettier }] of Object.entries(projects)) {
    const out = resolve('work/time', name);
    for (const tool of ['prettier', 'biome', 'oxfmt']) {
        copyTs(resolve('work/format', name, tool === 'biome' ? 'biome-fixed' : tool), join(out, tool));
        if (tool === 'prettier') {
            writeFileSync(join(out, tool, '.prettierrc'), JSON.stringify(prettier));
            writeFileSync(join(out, tool, '.prettierignore'), '.prettierrc\n');
        }
        if (tool === 'biome')
            cpSync(resolve('work/format', name, 'biome-fixed/biome.json'), join(out, tool, 'biome.json'));
        if (tool === 'oxfmt')
            cpSync(resolve('work/format', name, 'oxfmt/.oxfmtrc.json'), join(out, tool, '.oxfmtrc.json'));
    }
    copyTs(resolve('work/format', name, 'prettier'), join(out, 'lint'));
    writeFileSync(join(out, 'lint/package.json'), '{"type":"module"}');
    cpSync(join(lintDir, 'eslint.shared.config.js'), join(out, 'lint/eslint.config.js'));
    writeFileSync(join(out, 'lint/biome.json'), JSON.stringify(biome, null, 2));
    writeFileSync(join(out, 'lint/.oxlintrc.json'), JSON.stringify(oxlint, null, 2));
    const files = find(join(out, 'lint'));
    const lines = files.reduce((n, f) => n + readFileSync(join(out, 'lint', f), 'utf8').split('\n').length, 0);
    console.log(name, files.length, 'files', lines, 'lines');
}
