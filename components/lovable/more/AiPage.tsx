'use client';

import AiPanel from '../AiPanel';
import { useMore } from './context';

/** AI Studio's own AI settings: the AI plan, keys and model it builds with. The panel scrolls by itself. */
export default function AiPage() {
  const { ai } = useMore();
  return (
    <div className="relative h-full">
      <AiPanel model={ai.model} onModelChange={ai.change} />
    </div>
  );
}
