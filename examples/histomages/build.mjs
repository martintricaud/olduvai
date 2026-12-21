// Builds the example into one page: node examples/histomages/build.mjs [esbuild command]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [command, ...first] = (process.argv[2] ?? 'pnpm dlx esbuild@0.28.2').split(' ');
const options = ['--bundle', '--minify', '--format=iife', '--target=es2022'];
const code = execFileSync(command, [...first, join(here, 'main.ts'), ...options], { encoding: 'utf8' });
const page = readFileSync(join(here, 'page.html'), 'utf8');
writeFileSync(join(here, 'index.html'), page.replace('/*APP*/', () => code.replaceAll('</script', '<\\/script')));
