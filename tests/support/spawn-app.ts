/**
 * Test support: starts a second copy of the production build (`next start`) on its own port
 * with some environment variables changed (for example DEMO_MODE=true, or a Neo4j address
 * that refuses connections). Needs `npm run build` to have been run. The copy is stopped
 * with stop(); it only ever listens on 127.0.0.1.
 */
import { spawn, ChildProcess } from 'child_process';
import path from 'path';

export interface SpawnedApp {
  base: string;
  stop: () => Promise<void>;
  log: () => string;
}

export async function spawnApp(port: number, env: Record<string, string | undefined>): Promise<SpawnedApp> {
  const nextBin = path.resolve('node_modules', 'next', 'dist', 'bin', 'next');
  const child: ChildProcess = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    env: { ...process.env, NODE_ENV: 'production', COOKIE_SECURE: 'false', ...env } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (d) => { output += d; });
  child.stderr?.on('data', (d) => { output += d; });
  const base = `http://127.0.0.1:${port}`;

  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    });

  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`next start exited early:\n${output.slice(-2000)}`);
    try {
      const res = await fetch(`${base}/api/system/health`, { signal: AbortSignal.timeout(15_000) });
      if (res.status > 0) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) { await stop(); throw new Error(`next start did not answer in 60 s:\n${output.slice(-2000)}`); }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { base, stop, log: () => output };
}
