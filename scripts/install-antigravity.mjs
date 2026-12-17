/**
 * Installs Google's official Antigravity program (agy) into vendor/antigravity while AI Studio is built on a Linux
 * server, so people can connect their own Google account (lib/ai/antigravity.ts). It follows Google's own installer
 * (https://antigravity.google/cli/install.sh): read Google's manifest for this platform, download the archive, check
 * its SHA-512 against the manifest, and unpack the program. Never fails the build: without it, Antigravity shows as
 * not available.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MANIFESTS = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests';
const DOWNLOAD_HOSTS = ['storage.googleapis.com', 'antigravity.google', 'dl.google.com'];

const skip = (why) => {
  console.log(`[antigravity] not installed: ${why}`);
  process.exit(0);
};

if (process.platform !== 'linux') skip('only installed on the Linux server');
if ((process.env.AI_STUDIO_SKIP_ANTIGRAVITY || '').toLowerCase() === '1') skip('AI_STUDIO_SKIP_ANTIGRAVITY is set');
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
if (!arch) skip(`no build for ${process.arch}`);

const dir = path.join(process.cwd(), 'vendor', 'antigravity');
const target = path.join(dir, 'agy');

try {
  const res = await fetch(`${MANIFESTS}/linux_${arch}.json`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) skip(`manifest answered ${res.status}`);
  const manifest = await res.json();
  const url = new URL(String(manifest.url || ''));
  const sha512 = String(manifest.sha512 || '').toLowerCase();
  if (url.protocol !== 'https:' || !DOWNLOAD_HOSTS.includes(url.hostname)) skip('unexpected download address');
  if (!/^[0-9a-f]{128}$/.test(sha512)) skip('manifest has no checksum');

  const file = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!file.ok) skip(`download answered ${file.status}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (createHash('sha512').update(bytes).digest('hex') !== sha512) skip('checksum did not match');

  const staging = mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const binary = path.join(staging, 'antigravity');
  if (url.pathname.endsWith('.tar.gz')) {
    writeFileSync(path.join(staging, 'agy.tar.gz'), bytes);
    const tar = spawnSync('tar', ['-xzf', path.join(staging, 'agy.tar.gz'), '-C', staging, 'antigravity'], { stdio: 'inherit' });
    if (tar.status !== 0 || !existsSync(binary)) skip('could not unpack the archive');
  } else {
    writeFileSync(binary, bytes);
  }
  mkdirSync(dir, { recursive: true });
  chmodSync(binary, 0o755);
  renameSync(binary, target);
  rmSync(staging, { recursive: true, force: true });
  const v = spawnSync(target, ['--version'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, HOME: os.tmpdir() } });
  console.log(`[antigravity] installed ${manifest.version} (${(v.stdout || v.stderr || '').trim().split('\n')[0] || 'version not shown'})`);
} catch (e) {
  skip(e instanceof Error ? e.message : 'error');
}
