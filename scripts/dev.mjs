// npm run dev: Vite (http://localhost:5173, HMR) + wrangler pages dev (API on :8788, proxied by Vite).
// Uses .dev.vars (copy .dev.vars.example). STORE_DRIVER=memory runs a seeded demo without Google.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';

if (!existsSync('.dev.vars')) {
  copyFileSync('.dev.vars.example', '.dev.vars');
  console.log('Created .dev.vars from .dev.vars.example (demo mode, in-memory data).');
}
if (!existsSync('dist/index.html')) {
  mkdirSync('dist', { recursive: true });
  writeFileSync('dist/index.html', '<!doctype html><p>Use http://localhost:5173 during development.</p>');
}
const shell = process.platform === 'win32';
const procs = [
  spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', '8788', '--compatibility-date=2025-01-01'], { stdio: 'inherit', shell }),
  spawn('npx', ['vite'], { stdio: 'inherit', shell }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => code && stop()));
console.log('\n  App: http://localhost:5173   (demo logins: admin@demo.local / admin1234, sara@demo.local / agent1234)\n');
