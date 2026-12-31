import { createRequire } from 'node:module';
const require = createRequire(process.env.BENCH_ROOT + '/package.json');
const tseslint = require('typescript-eslint');

export default [
    { ignores: ['**/dist/**', '**/node_modules/**', 'examples/**', 'dev-docs/**'] },
    {
        files: ['**/*.ts', '**/*.tsx'],
        plugins: { '@typescript-eslint': tseslint.plugin },
        linterOptions: { reportUnusedDisableDirectives: 'off' },
        languageOptions: {
            parser: tseslint.parser,
            parserOptions: { projectService: true, tsconfigRootDir: process.cwd() },
        },
        rules: { '@typescript-eslint/no-floating-promises': 'error' },
    },
];
