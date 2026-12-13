// Types for sandbox file management. Each person's sandbox keeps its own state in
// lib/sandbox/sandbox-manager.ts; there is no server-wide sandbox state.

export interface SandboxFile {
  content: string;
  lastModified: number;
}

export interface SandboxFileCache {
  files: Record<string, SandboxFile>;
  lastSync: number;
  sandboxId: string;
  manifest?: any; // FileManifest type from file-manifest.ts
}

export interface SandboxState {
  fileCache: SandboxFileCache | null;
  sandbox: any; // the sandbox provider
  sandboxData: {
    sandboxId: string;
    url: string;
  } | null;
}