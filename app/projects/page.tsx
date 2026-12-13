'use client';

import Link from 'next/link';
import { ArrowLeft, Plus } from 'lucide-react';
import Logo from '@/components/lovable/Logo';
import AccountMenu from '@/components/lovable/AccountMenu';
import ProjectsGallery from '@/components/lovable/ProjectsGallery';

export default function ProjectsPage() {
  return (
    <div className="lm-app min-h-screen relative overflow-x-clip">
      <div className="lm-sky lm-sky-soft" aria-hidden />
      <header className="h-60 border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1200px] mx-auto h-full px-16 sm:px-20 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-6">
            <Link href="/" className="lm-btn lm-btn-ghost">
              <ArrowLeft className="w-14 h-14" />
              <span className="hidden sm:inline">Back to workspace</span>
            </Link>
            <Link href="/" className="lm-btn lm-btn-dark">
              <Plus className="w-14 h-14" />
              <span className="hidden sm:inline">New project</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-[1200px] mx-auto px-16 sm:px-20 py-32">
        <ProjectsGallery browseAll={false} title="All projects" />
      </main>
    </div>
  );
}
