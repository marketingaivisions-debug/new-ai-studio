import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { authForRequest } from '@/lib/auth/server';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

export const dynamic = 'force-dynamic';

// Lumen: the original route only worked with the legacy raw Vercel sandbox (`global.activeSandbox`)
// and ran `zip`/`base64` inside it, so Export failed with "No active sandbox" for the sandbox
// providers the app actually uses. This builds the zip here from the provider's own file list,
// so it works the same for the local, E2B and Vercel sandboxes.

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|pdf|zip|gz)$/i;
const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|\.vite)\//;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A standard .zip with the files stored uncompressed (opens in Windows, macOS and every unzip tool). */
function buildZip(files: { name: string; data: Buffer }[]) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(f.data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, f.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(f.data.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.length + f.data.length;
  }

  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  // An admin can turn downloading off for an account
  const { data: refusal } = (await authForRequest(request)?.rpc('my_account_refusal', { p_what: 'download' })) ?? { data: null };
  if (refusal) return NextResponse.json({ success: false, error: refusal }, { status: 403 });

  try {
    // Only the signed-in person's own app
    await sandboxManager.revive(who.owner).catch(() => {});
    const provider = sandboxManager.getProvider(who.owner);
    if (!provider) {
      return NextResponse.json({ success: false, error: 'No active sandbox. Build something first, then export.' }, { status: 400 });
    }

    console.log('[create-zip] Creating project zip...');
    const paths = (await provider.listFiles())
      .map((p: string) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter((p: string) => p && !SKIP.test(p) && !p.endsWith('.log'));

    const files: { name: string; data: Buffer }[] = [];
    const skipped: string[] = [];
    for (const p of paths.sort()) {
      if (BINARY.test(p)) {
        skipped.push(p);
        continue;
      }
      files.push({ name: p, data: Buffer.from(await provider.readFile(p), 'utf8') });
    }
    if (files.length === 0) throw new Error('The project has no files to export yet');

    const zip = buildZip(files);
    console.log(`[create-zip] Created project.zip with ${files.length} files (${zip.length} bytes)`);

    return NextResponse.json({
      success: true,
      dataUrl: `data:application/zip;base64,${zip.toString('base64')}`,
      fileName: 'lumen-project.zip',
      fileCount: files.length,
      skipped,
      message: 'Zip file created successfully',
    });
  } catch (error) {
    console.error('[create-zip] Error:', error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 500 });
  }
}
