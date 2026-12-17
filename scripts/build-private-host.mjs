import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopClientBuildEnv } from './shared/client-endpoint-build-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
assert.equal(process.platform + '-' + process.arch, 'linux-x64');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (process.env.GITHUB_ACTIONS) assert.equal(process.env.GITHUB_SHA, commit);
const runId = process.env.GITHUB_RUN_ID ?? String(Date.now());
const version = '0.0.0-private.' + runId + '.g' + commit.slice(0, 12);
const name = 'cindy-host-' + version + '-linux-x64-global';
const out = path.resolve(process.argv[2] ?? path.join(root, '..', 'cindy-builds'), name);
const target = path.join(out, name);
const archive = name + '.tar.gz';
const env = {
  ...process.env,
  NODE_ENV: 'production',
  NODE_OPTIONS: '--max-old-space-size=8192',
  CINDY_HOST_VERSION: version,
  CINDY_HOST_COMMIT: commit,
  CINDY_HOST_RUN_ID: runId,
};
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { env, stdio: 'inherit', ...options });
const host = path.join(root, 'apps/host');
const vec = process.env.CINDY_HOST_SQLITE_VEC_PATH ?? 'apps/desktop/native/sqlite-vec/linux-x64/vec0.so';
assert.equal((await readFile(vec)).subarray(0, 4).toString('hex'), '7f454c46', 'Fetch Linux sqlite-vec with Git LFS');
await mkdir(path.dirname(out), { recursive: true });
await mkdir(out);
run('pnpm', ['--filter', 'desktop', 'exec', 'vite', 'build', '--config', 'vite.renderer.config.ts'], {
  env: { ...env, ...desktopClientBuildEnv({ allowEnvOverride: false, authRegion: 'global' }) },
});
run(process.execPath, ['scripts/build.mjs', '--region', 'global', '--output', target], { cwd: host });
const release = JSON.parse(await readFile(path.join(target, 'release.json'), 'utf8'));
assert.equal(release.commit, commit);
assert.equal(release.version, version);
assert.equal(release.region, 'global');
assert.deepEqual(release.harnesses, ['claude-code-bin', 'codex-package-bin', 'pi-bin', 'ripgrep-bin']);
run(path.join(target, 'cindy-host'), ['--help'], { cwd: out });
run('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-czf', archive, name], { cwd: out });
const hash = createHash('sha256');
for await (const chunk of createReadStream(path.join(out, archive))) hash.update(chunk);
await writeFile(path.join(out, 'SHA256SUMS'), hash.digest('hex') + '  ' + archive + '\n');
await writeFile(path.join(out, 'release.json'), JSON.stringify(release, null, 2) + '\n');
run('sha256sum', ['-c', 'SHA256SUMS'], { cwd: out });
console.log(out);
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, 'name=' + name + '\ndir=' + out + '\n');
}
