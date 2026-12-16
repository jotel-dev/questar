import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

const apiDir = resolve(repoRoot, 'apps', 'api');
const apiPkg = resolve(apiDir, 'package.json');
const rootPkgPath = resolve(repoRoot, 'package.json');
const webViteConfig = resolve(repoRoot, 'vite.config.ts');

const children = [];
let shuttingDown = false;

function hasRootScript(name) {
  if (!existsSync(rootPkgPath)) return false;
  try {
    const pkg = JSON.parse(readFileSync(rootPkgPath, 'utf8'));
    return Boolean(pkg.scripts && typeof pkg.scripts[name] === 'string');
  } catch {
    return false;
  }
}

function prefixStream(stream, label, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`[${label}] ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`[${label}] ${buffer}\n`);
    }
  });
}

function killProcessTree(child) {
  return new Promise((resolveKill) => {
    if (!child || child.killed || !child.pid || child.exitCode !== null) {
      resolveKill();
      return;
    }

    if (isWindows) {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      killer.on('error', () => resolveKill());
      killer.on('exit', () => resolveKill());
      return;
    }

    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already-exited child processes.
    }
    resolveKill();
  });
}

function startService(label, command, args, cwd, envOverrides = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...envOverrides },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWindows,
  });

  prefixStream(child.stdout, label, process.stdout);
  prefixStream(child.stderr, label, process.stderr);

  child.on('error', (err) => {
    if (!shuttingDown) {
      console.error(`[dev-runner] Failed to start ${label}: ${err.message}`);
      void shutdown(1);
    }
  });

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `exit code ${code ?? 0}`;
      console.error(`[dev-runner] ${label} stopped (${reason}). Shutting down...`);
      void shutdown(code ?? 1);
    }
  });

  children.push(child);
  return child;
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  const fallback = setTimeout(() => {
    process.exit(exitCode);
  }, 1500);
  fallback.unref();

  await Promise.all(children.map((child) => killProcessTree(child)));
  clearTimeout(fallback);
  process.exit(exitCode);
}

process.on('SIGINT', () => {
  void shutdown(0);
});
process.on('SIGTERM', () => {
  void shutdown(0);
});

const hasApi = existsSync(apiPkg);
const hasWeb = existsSync(webViteConfig) && hasRootScript('dev:web');

if (!hasApi && !hasWeb) {
  console.log('[dev-runner] Neither apps/api nor the root Vite frontend is scaffolded yet.');
  console.log('[dev-runner] Planned services:');
  console.log('  - Fastify API   (apps/api) -> http://localhost:3001 (Phase 4)');
  console.log('  - Vite Frontend (src/)     -> http://localhost:5173 (Phase 5)');
  process.exit(0);
}

if (hasApi) {
  console.log('[dev-runner] Starting Fastify API on http://localhost:3001 ...');
  startService('api', npmCmd, ['--prefix', 'apps/api', 'run', 'dev'], repoRoot, {
    API_PORT: process.env.API_PORT || '3001',
  });
} else {
  console.log('[dev-runner] Skipping apps/api (not created yet — planned for Phase 4).');
}

if (hasWeb) {
  console.log('[dev-runner] Starting Vite frontend on http://localhost:5173 ...');
  startService('web', npmCmd, ['run', 'dev:web'], repoRoot, {
    PORT: '5173',
  });
} else {
  console.log('[dev-runner] Skipping root Vite frontend (not created yet — planned for Phase 5).');
}
