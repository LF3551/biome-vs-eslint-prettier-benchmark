// Median, min-max, average busy cores and peak memory for every timing file (hyperfine 2 export).
import { readdirSync, readFileSync } from 'node:fs';
const median = (a) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];
for (const f of readdirSync('work/time')
    .filter((f) => f.endsWith('.json'))
    .sort())
    for (const { name, measurements: m } of JSON.parse(readFileSync(`work/time/${f}`, 'utf8')).results) {
        const get = (k) => m.map((x) => x[k].value);
        const wall = get('time_wall_clock');
        const ms = (s) => `${Math.round(s * 1000)} ms`;
        const mb = `${Math.round(median(get('memory_peak_resident')) / 1e6)} MB`;
        const cores = (median(get('time_cpu')) / median(wall)).toFixed(1);
        console.log(
            f.replace('.json', '').padEnd(27),
            name.padEnd(36),
            ms(median(wall)).padStart(9),
            `${ms(Math.min(...wall))} - ${ms(Math.max(...wall))}`.padEnd(22),
            `${cores} cores`.padEnd(11),
            mb.padEnd(9),
            `${m.length} runs, exit ${[...new Set(m.map((x) => x.exit_code))]}`,
        );
    }
