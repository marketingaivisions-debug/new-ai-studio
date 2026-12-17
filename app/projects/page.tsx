'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import AppSidebar from '@/components/lovable/AppSidebar';
import ProjectsGallery from '@/components/lovable/ProjectsGallery';
import SettingsDialog from '@/components/lovable/SettingsDialog';

function ProjectsContent() {
  const starred = useSearchParams().get('tab') === 'starred';
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="lm-app min-h-screen md:flex">
      <AppSidebar page={starred ? 'starred' : 'all'} onOpenSettings={() => setSettingsOpen(true)} />
      <main className="flex-1 min-w-0 px-16 sm:px-32 py-28">
        <div className="max-w-[1200px] mx-auto">
          <div className="flex justify-end -mb-8">
            <Link href="/" className="lm-btn lm-btn-accent">
              <Plus className="w-14 h-14" /> New project
            </Link>
          </div>
          <ProjectsGallery browseAll={false} title={starred ? 'Starred' : 'All projects'} initialTab={starred ? 'pinned' : 'mine'} />
        </div>
      </main>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense>
      <ProjectsContent />
    </Suspense>
  );
}
