import { spawnSync } from 'node:child_process'

/**
 * Asks git about a folder that may come from somebody else, with settings of its own. Those could start a program to
 * watch files, or to fetch what is missing. Only for commands that read, and that start no other program.
 */
export function git(dir: string, args: string[], input?: string | Buffer): { ok: boolean; status: number | null; out: Buffer } {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], {
    input, stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0' },
  })
  return { ok: !r.error && r.status === 0, status: r.error ? null : r.status, out: r.stdout ?? Buffer.alloc(0) }
}
