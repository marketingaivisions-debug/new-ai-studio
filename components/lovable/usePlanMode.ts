'use client';

import { useEffect, useState } from 'react';

/**
 * Where AI plans connect on this AI Studio: on the computer that runs it ("computer"), or inside AI Studio,
 * each person in their own private folder on its server ("server", AI_STUDIO_PLAN_SIGN_IN=server).
 * `lasting`: sign-ins are kept in a lasting folder (AI_STUDIO_DATA_DIR), so they outlast a restart.
 */
export interface PlanModeInfo {
  mode: 'server' | 'computer';
  lasting: boolean;
}

let pending: Promise<PlanModeInfo> | null = null;

function loadPlanMode(): Promise<PlanModeInfo> {
  pending ??= fetch('/api/ai-plan', { cache: 'no-store' })
    .then((res) => res.json())
    .then((json): PlanModeInfo => ({ mode: json?.mode === 'server' ? 'server' : 'computer', lasting: !!json?.lasting }))
    .catch((): PlanModeInfo => {
      pending = null;
      return { mode: 'computer', lasting: false };
    });
  return pending;
}

/** Null until known (one request per page). */
export function usePlanMode(): PlanModeInfo | null {
  const [info, setInfo] = useState<PlanModeInfo | null>(null);
  useEffect(() => {
    let alive = true;
    loadPlanMode().then((i) => alive && setInfo(i));
    return () => {
      alive = false;
    };
  }, []);
  return info;
}
