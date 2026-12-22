import { NextRequest, NextResponse } from 'next/server';
import { parseJavaScriptFile, buildComponentTree } from '@/lib/file-parser';
import { FileManifest, FileInfo, RouteInfo } from '@/types/file-manifest';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';
import { isStudioFile } from '@/lib/ai/app-files';
import { MAX_FILE_CHARS } from '@/lib/ai/edit-context';

export async function GET(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    // Lumen: use the sandbox provider the app actually creates (local, E2B or Vercel). The original
    // only knew the legacy raw Vercel sandbox (`global.activeSandbox`) and always answered
    // "No active sandbox", so file sync and edit recovery after a restart did not work.
    // Only the signed-in person's own sandbox.
    const me = sandboxManager.person(who.owner);
    await sandboxManager.revive(who.owner).catch(() => {});
    const provider = sandboxManager.getProvider(who.owner);
    if (!provider) {
      return NextResponse.json({
        success: false,
        error: 'No active sandbox'
      }, { status: 404 });
    }

    console.log('[get-sandbox-files] Fetching and analyzing file structure...');

    const fileList: string[] = (await provider.listFiles())
      .map((p: string) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter((p: string) => p && !/(^|\/)(node_modules|\.git|dist|build)\//.test(p) && /\.(jsx?|tsx?|css|json)$/.test(p) && !isStudioFile(p));
    console.log('[get-sandbox-files] Found', fileList.length, 'files');

    // Read content of each file (skip very large ones, e.g. lock files)
    const filesContent: Record<string, string> = {};
    for (const relativePath of fileList) {
      try {
        const content: string = await provider.readFile(relativePath);
        if (content.length < MAX_FILE_CHARS) filesContent[relativePath] = content;
      } catch (readError) {
        console.debug('Error reading file:', relativePath, readError);
      }
    }

    // Directory structure, derived from the file paths
    const dirs = new Set<string>(['.']);
    for (const p of fileList) {
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) dirs.add('./' + parts.slice(0, i).join('/'));
    }
    const structure = Array.from(dirs).sort().slice(0, 50).join('\n');

    // Build enhanced file manifest
    const fileManifest: FileManifest = {
      files: {},
      routes: [],
      componentTree: {},
      entryPoint: '',
      styleFiles: [],
      timestamp: Date.now(),
    };
    
    // Process each file
    for (const [relativePath, content] of Object.entries(filesContent)) {
      const fullPath = `/${relativePath}`;
      
      // Create base file info
      const fileInfo: FileInfo = {
        content: content,
        type: 'utility',
        path: fullPath,
        relativePath,
        lastModified: Date.now(),
      };
      
      // Parse JavaScript/JSX files
      if (relativePath.match(/\.(jsx?|tsx?)$/)) {
        const parseResult = parseJavaScriptFile(content, fullPath);
        Object.assign(fileInfo, parseResult);
        
        // Identify entry point
        if (relativePath === 'src/main.jsx' || relativePath === 'src/index.jsx') {
          fileManifest.entryPoint = fullPath;
        }
        
        // Identify App.jsx
        if (relativePath === 'src/App.jsx' || relativePath === 'App.jsx') {
          fileManifest.entryPoint = fileManifest.entryPoint || fullPath;
        }
      }
      
      // Track style files
      if (relativePath.endsWith('.css')) {
        fileManifest.styleFiles.push(fullPath);
        fileInfo.type = 'style';
      }
      
      fileManifest.files[fullPath] = fileInfo;
    }
    
    // Build component tree
    fileManifest.componentTree = buildComponentTree(fileManifest.files);
    
    // Extract routes (simplified - looks for Route components or page pattern)
    fileManifest.routes = extractRoutes(fileManifest.files);
    
    // Update this person's file cache with the manifest (only if it still describes this sandbox)
    if (me.provider === provider && me.sandboxState?.fileCache) {
      me.sandboxState.fileCache.manifest = fileManifest;
    }

    return NextResponse.json({
      success: true,
      files: filesContent,
      structure,
      fileCount: Object.keys(filesContent).length,
      manifest: fileManifest,
    });

  } catch (error) {
    console.error('[get-sandbox-files] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}

function extractRoutes(files: Record<string, FileInfo>): RouteInfo[] {
  const routes: RouteInfo[] = [];
  
  // Look for React Router usage
  for (const [path, fileInfo] of Object.entries(files)) {
    if (fileInfo.content.includes('<Route') || fileInfo.content.includes('createBrowserRouter')) {
      // Extract route definitions (simplified)
      const routeMatches = fileInfo.content.matchAll(/path=["']([^"']+)["'].*(?:element|component)={([^}]+)}/g);
      
      for (const match of routeMatches) {
        const [, routePath] = match;
        // componentRef available in match but not used currently
        routes.push({
          path: routePath,
          component: path,
        });
      }
    }
    
    // Check for Next.js style pages
    if (fileInfo.relativePath.startsWith('pages/') || fileInfo.relativePath.startsWith('src/pages/')) {
      const routePath = '/' + fileInfo.relativePath
        .replace(/^(src\/)?pages\//, '')
        .replace(/\.(jsx?|tsx?)$/, '')
        .replace(/index$/, '');
        
      routes.push({
        path: routePath,
        component: path,
      });
    }
  }
  
  return routes;
}
