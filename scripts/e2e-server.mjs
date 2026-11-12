// Build the app and start wrangler pages dev in demo mode (used by Playwright's webServer).
import { execSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';

if (!existsSync('.dev.vars')) copyFileSync('.dev.vars.example', '.dev.vars');
execSync('npx vite build', { stdio: 'inherit' });
spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', '8788', '--compatibility-date=2025-01-01'], { stdio: 'inherit', shell: process.platform === 'win32' });
