// Clones each project at its pinned commit into work/src and copies the files
// both formatters claim to support into work/corpus, without any project config.
import { execFileSync as run } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';

const { projects } = JSON.parse(readFileSync('config.json', 'utf8'));
const EXT = /\.(ts|tsx|css|scss|json|md|ya?ml)$/;
// Lock files and generated API dumps are data, not code.
const SKIP = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.[^/]+)($|\/)|openapi|\.gen\.|_gen\./;

for (const [name, { repo, commit }] of Object.entries(projects)) {
    const src = join('work/src', name);
    if (!existsSync(src)) {
        mkdirSync(src, { recursive: true });
        run('git', ['init', '-q', src]);
        run('git', ['-C', src, 'fetch', '-q', '--depth', '1', repo, commit]);
        run('git', ['-C', src, 'checkout', '-q', 'FETCH_HEAD']);
    }
    const out = join('work/corpus', name);
    rmSync(out, { recursive: true, force: true });
    const files = run('git', ['-C', src, 'ls-files', '-z'], { maxBuffer: 1e9 }).toString().split('\0');
    let n = 0;
    for (const f of files) {
        if (!EXT.test(f) || SKIP.test(f) || !lstatSync(join(src, f)).isFile()) continue;
        mkdirSync(dirname(join(out, f)), { recursive: true });
        cpSync(join(src, f), join(out, f));
        n++;
    }
    console.log(name, n, 'files');
}
