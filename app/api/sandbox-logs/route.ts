import { NextRequest, NextResponse } from 'next/server';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

// Preview server logs of the signed-in person's own sandbox
export async function GET(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    await sandboxManager.revive(who.owner).catch(() => {});
    const provider = sandboxManager.getProvider(who.owner);
    if (!provider) {
      return NextResponse.json({
        success: false,
        error: 'No active sandbox'
      }, { status: 400 });
    }

    console.log('[sandbox-logs] Fetching Vite dev server logs...');

    // Check if Vite processes are running
    const psResult = await provider.runCommand('ps aux');

    let viteRunning = false;
    const logContent: string[] = [];

    if (psResult.exitCode === 0) {
      const viteProcesses = psResult.stdout.split('\n').filter((line: string) =>
        line.toLowerCase().includes('vite') ||
        line.toLowerCase().includes('npm run dev')
      );

      viteRunning = viteProcesses.length > 0;

      if (viteRunning) {
        logContent.push("Vite is running");
        logContent.push(...viteProcesses.slice(0, 3)); // Show first 3 processes
      } else {
        logContent.push("Vite process not found");
      }
    }

    // Try to read any recent log files
    try {
      const findResult = await provider.runCommand('find /tmp -name *vite* -name *.log -type f');

      if (findResult.exitCode === 0) {
        const logFiles = findResult.stdout.split('\n').filter((f: string) => f.trim().startsWith('/'));

        for (const logFile of logFiles.slice(0, 2)) {
          try {
            const catResult = await provider.runCommand(`tail -n 10 ${logFile.trim()}`);

            if (catResult.exitCode === 0) {
              logContent.push(`--- ${logFile} ---`);
              logContent.push(catResult.stdout);
            }
          } catch {
            // Skip if can't read log file
          }
        }
      }
    } catch {
      // No log files found, that's OK
    }

    return NextResponse.json({
      success: true,
      hasErrors: false,
      logs: logContent,
      status: viteRunning ? 'running' : 'stopped'
    });

  } catch (error) {
    console.error('[sandbox-logs] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}
