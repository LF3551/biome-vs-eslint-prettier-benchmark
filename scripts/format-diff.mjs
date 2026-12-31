// How many files does each formatter leave different from Prettier's output?
// 1. Prettier writes the baseline. 2. `biome migrate prettier` converts the config.
// 3. Biome (as migrated, then with the quote settings repaired) and Oxfmt format a copy of the baseline. 4. The trees are compared.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const { projects } = JSON.parse(readFileSync('config.json', 'utf8'));
const bin = (n) => resolve('node_modules/.bin', n);
const sh = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1e9 });
const only = process.argv[2];

for (const [name, { prettier }] of Object.entries(projects)) {
    if (only && only !== name) continue;
    const base = resolve('work/format', name, 'prettier');
    rmSync(resolve('work/format', name), { recursive: true, force: true });
    mkdirSync(base, { recursive: true });
    cpSync(join('work/corpus', name), base, { recursive: true });
    writeFileSync(join(base, '.prettierrc'), JSON.stringify(prettier));
    const p = sh(bin('prettier'), ['--write', '--log-level=error', '--config', '.prettierrc', '.'], base);
    if (/Invalid configuration|Cannot find/.test(p.stderr)) throw new Error(p.stderr);
    const broken = new Set([...p.stderr.matchAll(/\[error\] ([^:\n]+): SyntaxError/g)].map((m) => m[1]));

    for (const tool of ['biome', 'biome-fixed', 'oxfmt']) {
        const dir = resolve('work/format', name, tool);
        cpSync(base, dir, { recursive: true });
        if (tool !== 'oxfmt') {
            writeFileSync(join(dir, 'biome.json'), '{ "root": true }');
            const m = sh(bin('biome'), ['migrate', 'prettier', '--write'], dir);
            writeFileSync(resolve('work/format', name, 'migrate.log'), m.stdout + m.stderr);
            if (tool === 'biome-fixed') {
                // The migration writes quoteStyle for JavaScript only and drops proseWrap.
                const file = join(dir, 'biome.json');
                const cfg = JSON.parse(readFileSync(file, 'utf8'));
                const quoteStyle = prettier.singleQuote ? 'single' : 'double';
                cfg.css = { formatter: { quoteStyle } };
                cfg.yaml = { formatter: { quoteStyle } };
                cfg.markdown.formatter = { proseWrap: prettier.proseWrap ?? 'preserve' };
                writeFileSync(file, JSON.stringify(cfg, null, 2));
            }
            const r = sh(
                bin('biome'),
                ['format', '--write', '--max-diagnostics=none', '--files-max-size=5000000', '.'],
                dir,
            );
            writeFileSync(resolve('work/format', name, `${tool}.log`), r.stdout + r.stderr);
        } else {
            writeFileSync(
                join(dir, '.oxfmtrc.json'),
                JSON.stringify({ sortPackageJson: false, printWidth: 80, ...prettier }),
            );
            rmSync(join(dir, '.prettierrc'));
            const r = sh(bin('oxfmt'), ['.'], dir);
            writeFileSync(resolve('work/format', name, 'oxfmt.log'), r.stdout + r.stderr);
        }
        const files = execFileSync('find', ['.', '-type', 'f'], { cwd: base, maxBuffer: 1e9 })
            .toString()
            .trim()
            .split('\n');
        const by = {};
        for (const f of files) {
            const rel = f.slice(2);
            const ext = extname(f).replace('.yml', '.yaml').slice(1);
            if (!ext || rel === '.prettierrc' || broken.has(rel)) continue;
            const a = readFileSync(join(base, f), 'utf8');
            const b = readFileSync(join(dir, f), 'utf8');
            const s = (by[ext] ??= { files: 0, changed: 0, lines: 0, changedLines: 0, examples: [] });
            s.files++;
            s.lines += a.split('\n').length;
            if (a !== b) {
                s.changed++;
                const d = sh('diff', [join(base, f), join(dir, f)]).stdout;
                s.changedLines += (d.match(/^</gm) ?? []).length;
                s.examples.push(rel);
            }
        }
        for (const [ext, s] of Object.entries(by))
            console.log(
                [
                    name,
                    tool,
                    ext,
                    `${s.changed}/${s.files} files`,
                    `${s.changedLines}/${s.lines} lines`,
                    s.examples.slice(0, 2).join(' '),
                ].join('\t'),
            );
    }
    if (broken.size) console.log(name, 'skipped, Prettier cannot parse:', broken.size);
}
