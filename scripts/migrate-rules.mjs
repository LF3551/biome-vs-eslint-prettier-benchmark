// Which ESLint rules that are really switched on survive `biome migrate eslint`?
// Usage: node scripts/migrate-rules.mjs <folder with eslint.config.js> <sample file> [...]
// The percentage Biome prints also counts rules that a config lists as "off",
// so the active set comes from ESLint itself.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, ...samples] = process.argv.slice(2);
const cwd = resolve(dir);
const { ESLint } = await import(pathToFileURL(createRequire(join(cwd, 'package.json')).resolve('eslint')));
const eslint = new ESLint({ cwd });
const active = new Set();
for (const s of samples) {
    const { rules } = await eslint.calculateConfigForFile(join(cwd, s));
    for (const [id, v] of Object.entries(rules)) if ([1, 2, 'warn', 'error'].includes([v].flat()[0])) active.add(id);
}

writeFileSync(join(cwd, 'biome.json'), '{ "root": true }');
const out = spawnSync(resolve('node_modules/.bin/biome'), ['migrate', 'eslint'], { cwd, encoding: 'utf8' });
rmSync(join(cwd, 'biome.json'));
const report = out.stdout + out.stderr;
console.log(
    report
        .match(/.*(rules found|have been migrated|fully covered|obsolete because).*/g)
        .map((l) => l.trim())
        .join('\n'),
);

const groups = {
    'migrated directly': [],
    'only with --include-inspired': [],
    'only with --include-nursery': [],
    'not carried over': [],
};
let current = 'not carried over';
const listed = new Map();
for (const line of report.split('\n')) {
    if (/(Migrated rules|Rules that can be migrated):/.test(line)) current = 'migrated directly';
    else if (/--include-inspired:/.test(line)) current = 'only with --include-inspired';
    else if (/--include-nursery:/.test(line)) current = 'only with --include-nursery';
    else if (/Unsupported rules/.test(line)) current = 'not carried over';
    const id = line.match(/^\s+- ([@\w/-]+)\s*$/)?.[1];
    if (id && !listed.has(id)) listed.set(id, current);
}
for (const id of [...active].sort()) groups[listed.get(id) ?? 'not carried over'].push(id);
console.log(`\nrules that are switched on: ${active.size}`);
for (const [g, ids] of Object.entries(groups))
    console.log(`${g}: ${ids.length}${g === 'migrated directly' ? '' : `\n    ${ids.join('\n    ')}`}`);
