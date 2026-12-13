import { spawn } from 'child_process';
import { existsSync, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Folders and files that are never saved with a project. */
const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|\.vite|\.vercel)(\/|$)/;
/** Secrets stay out of saved projects (connector keys live on the host, not in code). */
const PRIVATE = /(^|\/)\.env(\..*)?$|\.(log|pem|key)$/i;
/** Saved projects keep source text only; pictures and fonts come back from the app's own code or URLs. */
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|pdf|zip|gz)$/i;
export const MAX_PROJECT_BYTES = 6 * 1024 * 1024;
const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[\w@.\-/ ]{1,200}$/;

export function isSafeProjectPath(p: string) {
  return SAFE_PATH.test(p) && !SKIP.test(p) && !PRIVATE.test(p) && !BINARY.test(p);
}

/** Reads the app's source files from the active sandbox. */
export async function readProjectFiles(provider: any): Promise<Record<string, string>> {
  const paths: string[] = (await provider.listFiles())
    .map((p: string) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter((p: string) => p && isSafeProjectPath(p));
  const files: Record<string, string> = {};
  let total = 0;
  for (const p of paths.sort()) {
    const text: string = await provider.readFile(p);
    total += Buffer.byteLength(text, 'utf8');
    if (total > MAX_PROJECT_BYTES) throw new Error('This app is larger than 6 MB of code, so it could not be saved.');
    files[p] = text;
  }
  return files;
}

function findBrowser(): string | null {
  const candidates = [
    process.env.LUMEN_CHROME_PATH,
    process.env.CHROME_PATH,
    process.platform === 'win32' && `${process.env['ProgramFiles']}\\Google\\Chrome\\Application\\chrome.exe`,
    process.platform === 'win32' && `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
    process.platform === 'win32' && `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    process.platform === 'win32' && `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    process.platform === 'win32' && `${process.env['ProgramFiles']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    process.platform === 'darwin' && '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

/**
 * Takes a picture of the running app with a headless browser on this computer and returns a
 * small WebP, or null when no browser is installed or the page did not load.
 */
export async function screenshotApp(url: string): Promise<{ data: Buffer; type: string; ext: string } | null> {
  const browser = findBrowser();
  if (!browser || !/^https?:\/\//.test(url)) return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-shot-'));
  const out = path.join(dir, 'shot.png');
  try {
    await new Promise<void>((resolve) => {
      const child = spawn(
        browser,
        [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--mute-audio',
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-extensions',
          '--disable-background-networking',
          `--user-data-dir=${path.join(dir, 'profile')}`,
          // A 1280×800 page drawn at half scale: a 640×400 picture straight from the browser
          '--window-size=1280,800',
          '--force-device-scale-factor=0.5',
          '--virtual-time-budget=5000',
          `--screenshot=${out}`,
          url,
        ],
        { stdio: 'ignore', windowsHide: true },
      );
      const timer = setTimeout(() => child.kill(), 30_000);
      child.on('error', () => { clearTimeout(timer); resolve(); });
      child.on('close', () => { clearTimeout(timer); resolve(); });
    });
    if (!existsSync(out)) return null;
    const png = await fs.readFile(out);
    // Smaller WebP when the image library works on this computer; otherwise keep the PNG
    try {
      const sharp = (await import('sharp')).default;
      return { data: await sharp(png).webp({ quality: 72 }).toBuffer(), type: 'image/webp', ext: 'webp' };
    } catch {
      return png.length <= 1024 * 1024 ? { data: png, type: 'image/png', ext: 'png' } : null;
    }
  } catch (e) {
    console.warn('[projects] screenshot failed:', (e as Error).message);
    return null;
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Takes the picture and stores it as the project's thumbnail. Runs after the save has answered. */
export async function refreshThumbnail(sb: SupabaseClient, userId: string, projectId: string, url: string) {
  const image = await screenshotApp(url);
  if (!image) return;
  const objectPath = `${userId}/${projectId}.${image.ext}`;
  const { error } = await sb.storage.from('project-thumbs').upload(objectPath, image.data, { contentType: image.type, upsert: true });
  if (error) {
    console.warn('[projects] thumbnail upload failed:', error.message);
    return;
  }
  await sb.from('projects').update({ thumbnail_path: objectPath }).eq('id', projectId);
}
