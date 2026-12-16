'use client';

import { ExternalLink, Inbox, Lock, Settings2, Shield, Users } from 'lucide-react';
import type { TableKind } from '@/lib/cloud/more-client';
import { TurnOnCloud, useMore } from './context';
import { Card, Pill, Table, TD, TH } from './ui';

/** What the Cloud pages share: the notice while the backend is off, and the rules tables and files follow. */

interface Rule {
  name: string;
  allows: string;
  who: string;
  which: string;
}

/** Who may do what in a table. Its name decides, so the rules hold for every app without setting anything up. */
export const TABLE_RULES: Record<TableKind, { label: string; hint: string; icon: React.ReactNode; rules: Rule[] }> = {
  shared: {
    label: 'Anyone reads and adds',
    hint: 'Every visitor can read it and add to it. People change only what they added themselves.',
    icon: <Users className="w-11 h-11" />,
    rules: [
      { name: 'Everyone reads and adds', allows: 'Read, add', who: 'Every visitor', which: 'All rows' },
      { name: 'People keep their own', allows: 'Change, delete', who: 'Signed-in visitors', which: 'Rows they added' },
      { name: 'Admins manage everything', allows: 'Change, delete', who: 'App admins', which: 'All rows' },
    ],
  },
  private: {
    label: 'Private to each visitor',
    hint: 'Signed-in visitors see and change only their own rows.',
    icon: <Lock className="w-11 h-11" />,
    rules: [
      { name: 'People keep their own', allows: 'Everything', who: 'Signed-in visitors', which: 'Rows they added' },
      { name: 'Admins manage everything', allows: 'Everything', who: 'App admins', which: 'All rows' },
    ],
  },
  inbox: {
    label: 'Inbox, only admins read',
    hint: 'Anyone can send something in. Only you and the app’s admins can read it.',
    icon: <Inbox className="w-11 h-11" />,
    rules: [
      { name: 'Anyone sends', allows: 'Add', who: 'Every visitor', which: 'New rows' },
      { name: 'Admins read and manage', allows: 'Read, change, delete', who: 'App admins', which: 'All rows' },
    ],
  },
  admin: {
    label: 'Admins write, anyone reads',
    hint: 'Every visitor can read it. Only you and the app’s admins can change it.',
    icon: <Shield className="w-11 h-11" />,
    rules: [
      { name: 'Everyone reads', allows: 'Read', who: 'Every visitor', which: 'All rows' },
      { name: 'Admins write', allows: 'Add, change, delete', who: 'App admins', which: 'All rows' },
    ],
  },
};

/** One table's or bucket's rules, as a card */
export function RulesCard({ name, right, rules }: { name: string; right?: React.ReactNode; rules: Rule[] }) {
  return (
    <Card title={<span className="font-mono">{name}</span>} right={right ?? <span className="text-[12px] text-[var(--lm-ink-2)]">{rules.length} rules</span>}>
      <div className="mt-10">
        <Table label={`Rules of ${name}`} minWidth={520}>
          <thead>
            <tr>
              {['Rule', 'Allows', 'Applies to', 'Which'].map((h) => (
                <th key={h} scope="col" className={TH}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.name}>
                <td className={TD}>{r.name}</td>
                <td className={TD}>
                  <Pill>{r.allows}</Pill>
                </td>
                <td className={TD}>
                  <Pill>{r.who}</Pill>
                </td>
                <td className={`${TD} text-[var(--lm-ink-2)]`}>{r.which}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

/** What to show in place of a Cloud page while the app has no backend of ours, or null when it has one */
export function useCloudGate(what: string): React.ReactNode | null {
  const { backendId, ownSupabase, go } = useMore();
  if (ownSupabase) {
    return (
      <div className="lm-card p-20 md:p-28 flex flex-col items-center text-center">
        <h3 className="text-[15px] font-semibold">This app uses your own Supabase project</h3>
        <p className="mt-4 max-w-[460px] text-[13px] leading-[20px] text-[var(--lm-ink-2)]">Its tables, accounts and files are in your Supabase dashboard. Disconnect the project under Advanced settings to use Studio Cloud instead.</p>
        <div className="mt-16 flex flex-wrap justify-center gap-8">
          <a className="lm-btn lm-btn-dark" href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer">
            <ExternalLink className="w-14 h-14" /> Open Supabase
          </a>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('advanced')}>
            <Settings2 className="w-14 h-14" /> Advanced settings
          </button>
        </div>
      </div>
    );
  }
  return backendId ? null : <TurnOnCloud what={what} />;
}
