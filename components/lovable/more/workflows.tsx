'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Globe, Hash, Mail, Pencil, Plug, Send, Trash2 } from 'lucide-react';
import { useLumenProfile } from '@/lib/auth/browser';
import { ownerCall, type Connection } from '@/lib/cloud/backend-client';
import { dateTime, num, prettyName, useOwner, type Workflow, type WorkflowKind } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { useMore } from './context';
import { Card, Field, Modal, Pill, Spinner, Switch } from './ui';

/** What happens by itself after a form is sent or a chat starts. Used by Form Submissions and Chat Widgets. */

const KINDS: { id: WorkflowKind; label: string; hint: string; icon: React.ComponentType<{ className?: string }>; toolkit?: string; app?: string }[] = [
  { id: 'email', label: 'Send an email', hint: 'Through your connected Gmail', icon: Mail, toolkit: 'gmail', app: 'Gmail' },
  { id: 'slack', label: 'Post to Slack', hint: 'In a channel of your connected Slack', icon: Hash, toolkit: 'slack', app: 'Slack' },
  { id: 'webhook', label: 'Call a web address', hint: 'Zapier, Make, n8n or your own server', icon: Globe },
];

const goal = (w: Workflow) => (w.kind === 'email' ? `Emails ${w.config.to}` : w.kind === 'slack' ? `Posts to #${w.config.channel}` : `Calls ${w.config.url?.replace(/^https?:\/\//, '').split(/[/?]/)[0]}`);
const trigger = (w: Workflow) => (w.event === 'chat' ? 'A chat starts' : w.form ? `${prettyName(w.form)} is sent` : 'Any form is sent');

export function useWorkflows(appId: string | null) {
  return useOwner<{ workflows: Workflow[] }>('workflows', appId ? { appId } : null);
}

/** The app's workflows for forms or for chats, with a switch each */
export function WorkflowList({ event, forms, state }: { event: Workflow['event']; forms: string[]; state: ReturnType<typeof useWorkflows> }) {
  const { backendId } = useMore();
  const { data, reload, setData } = state;
  const [editing, setEditing] = useState<Workflow | null>(null);
  const [testing, setTesting] = useState('');
  const mine = (data?.workflows ?? []).filter((w) => w.event === event);
  if (!mine.length) return null;

  const turn = async (w: Workflow, enabled: boolean) => {
    setData((d) => ({ workflows: d.workflows.map((x) => (x.id === w.id ? { ...x, enabled } : x)) }));
    try {
      await ownerCall('save_workflow', { appId: backendId, id: w.id, name: w.name, event: w.event, form: w.form, kind: w.kind, config: w.config, enabled });
    } catch (e) {
      toast.error((e as Error).message);
      reload();
    }
  };
  const test = async (w: Workflow) => {
    setTesting(w.id);
    try {
      const r = await ownerCall<{ ok: boolean; error: string | null }>('test_workflow', { appId: backendId, id: w.id });
      if (r.ok) toast.success('Test sent');
      else toast.error('The test didn’t go through', { description: r.error ?? undefined });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTesting('');
      reload();
    }
  };
  const remove = async (w: Workflow) => {
    if (!(await confirmDialog({ title: `Delete “${w.name}”?`, message: 'It stops running right away.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_workflow', { appId: backendId, id: w.id });
      setData((d) => ({ workflows: d.workflows.filter((x) => x.id !== w.id) }));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Card title="Workflows" sub={event === 'chat' ? 'What happens by itself when a visitor starts a chat.' : 'What happens by itself when a form is sent.'}>
      <ul className="mt-8 divide-y divide-[var(--lm-line)]">
        {mine.map((w) => {
          const Icon = KINDS.find((k) => k.id === w.kind)!.icon;
          return (
            <li key={w.id} className="flex flex-wrap items-center gap-x-12 gap-y-8 py-12">
              <span className="w-32 h-32 rounded-8 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
                <Icon className="w-15 h-15" />
              </span>
              <div className="flex-1 min-w-[180px]">
                <div className="flex items-center gap-8 text-[14px] font-medium">
                  <span className="truncate">{w.name}</span>
                  {w.last_status === 'failed' && <Pill tone="bad">Last run failed</Pill>}
                </div>
                <div className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
                  {trigger(w)} → {goal(w)}
                  {w.runs > 0 && ` · ${num(w.runs)} ${w.runs === 1 ? 'run' : 'runs'}, last ${dateTime(w.last_run_at)}`}
                </div>
                {w.last_status === 'failed' && w.last_error && <div className="mt-2 text-[12px] text-[var(--lm-danger-ink)]">{w.last_error}</div>}
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button type="button" className="lm-btn lm-btn-ghost !h-30 !px-10 !text-[12px]" onClick={() => test(w)} disabled={!!testing}>
                  {testing === w.id ? <Spinner className="w-12 h-12" /> : <Send className="w-12 h-12" />} Test
                </button>
                <button type="button" className="lm-btn lm-btn-ghost !h-30 !w-30 !px-0" onClick={() => setEditing(w)} aria-label={`Change ${w.name}`} title="Change">
                  <Pencil className="w-13 h-13" />
                </button>
                <button type="button" className="lm-btn lm-btn-ghost !h-30 !w-30 !px-0 mr-8" onClick={() => remove(w)} aria-label={`Delete ${w.name}`} title="Delete">
                  <Trash2 className="w-13 h-13" />
                </button>
                <Switch on={w.enabled} onChange={(on) => turn(w, on)} label={`${w.name} is on`} />
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <WorkflowDialog
          key={editing.id}
          event={event}
          forms={forms}
          workflow={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </Card>
  );
}

/** Creates or changes a workflow */
export function WorkflowDialog({ event, forms, form: firstForm = '', workflow, onClose, onSaved }: { event: Workflow['event']; forms: string[]; form?: string; workflow?: Workflow; onClose: () => void; onSaved: () => void }) {
  const { backendId, go } = useMore();
  const { profile } = useLumenProfile();
  const [kind, setKind] = useState<WorkflowKind>(workflow?.kind ?? 'email');
  const [form, setForm] = useState(workflow ? workflow.form ?? '' : firstForm);
  const [to, setTo] = useState(workflow?.config.to ?? '');
  const [channel, setChannel] = useState(workflow?.config.channel ?? '');
  const [url, setUrl] = useState(workflow?.config.url ?? '');
  const [name, setName] = useState(workflow?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { data: accounts } = useOwner<{ connections: Connection[] }>('connections', { refresh: false });

  // Their own address is the usual choice
  useEffect(() => {
    if (!workflow && profile?.email) setTo((t) => t || profile.email);
  }, [workflow, profile?.email]);

  const chosen = KINDS.find((k) => k.id === kind)!;
  const missing = !!chosen.toolkit && !!accounts && !accounts.connections.some((c) => c.toolkit === chosen.toolkit && c.status === 'ACTIVE');
  const suggested = `${chosen.label} for ${event === 'chat' ? 'new chats' : form ? `new ${prettyName(form).toLowerCase()}` : 'every form'}`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await ownerCall('save_workflow', {
        appId: backendId,
        id: workflow?.id,
        name: name.trim() || suggested,
        event,
        form: form || null,
        kind,
        config: kind === 'email' ? { to } : kind === 'slack' ? { channel } : { url },
        enabled: workflow?.enabled ?? true,
      });
      toast.success(workflow ? 'Workflow saved' : 'Workflow created', missing ? { description: `It starts working once ${chosen.app} is connected.` } : undefined);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={workflow ? 'Change workflow' : 'Create workflow'}
      guide="workflows"
      sub={event === 'chat' ? 'Runs each time a visitor starts a chat.' : 'Runs each time a form is sent, on your published app and in the preview.'}
    >
      <form className="flex flex-col gap-16" onSubmit={save}>
        {event === 'form' && (
          <Field label="When this form is sent" hint="Your forms are listed here after their first submission.">
            <select className="lm-input !h-36" value={form} onChange={(e) => setForm(e.target.value)}>
              <option value="">Any form</option>
              {[...new Set([...forms, ...(form ? [form] : [])])].map((f) => (
                <option key={f} value={f}>
                  {prettyName(f)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <fieldset>
          <legend className="text-[13px] font-medium">Do this</legend>
          <div className="mt-6 grid gap-8">
            {KINDS.map((k) => (
              <label key={k.id} className="flex items-center gap-12 rounded-12 border border-[var(--lm-line)] px-12 py-10 cursor-pointer hover:border-[var(--lm-line-2)] has-[:checked]:border-[var(--brand-main)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--lm-brand)]">
                <input type="radio" name="kind" className="lm-sr-only" checked={kind === k.id} onChange={() => setKind(k.id)} />
                <k.icon className="w-16 h-16 shrink-0 text-[var(--lm-ink-2)]" />
                <span>
                  <span className="block text-[13px] font-medium">{k.label}</span>
                  <span className="block text-[12px] text-[var(--lm-ink-3)]">{k.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {missing && (
          <div className="flex flex-wrap items-center justify-between gap-10 rounded-12 bg-[var(--lm-warn-bg)] px-12 py-10 text-[13px] text-[var(--lm-warn-ink)]">
            <span>{chosen.app} isn&rsquo;t connected yet.</span>
            <button
              type="button"
              className="lm-btn lm-btn-outline !h-28 !text-[12px]"
              onClick={() => {
                onClose();
                go('connectors');
              }}
            >
              <Plug className="w-12 h-12" /> Connect {chosen.app}
            </button>
          </div>
        )}
        {kind === 'email' && (
          <Field label="Send to" hint="The address that gets an email each time, for example your own.">
            <input className="lm-input !h-36" type="email" required maxLength={254} placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        )}
        {kind === 'slack' && (
          <Field label="Channel" hint="The channel’s name, for example leads. For a private channel, add the Composio app to it first.">
            <input className="lm-input !h-36" required maxLength={100} placeholder="leads" value={channel} onChange={(e) => setChannel(e.target.value)} />
          </Field>
        )}
        {kind === 'webhook' && (
          <Field label="Web address" tip="Also called a webhook. Tools like Zapier, Make and n8n give you such an address. Paste it here, and they can pass each answer on to hundreds of other apps." hint="It receives the form’s answers as JSON (POST). Use an https:// address that only you know.">
            <input className="lm-input !h-36" type="url" required maxLength={500} placeholder="https://hooks.zapier.com/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          </Field>
        )}
        <Field label="Name" optional hint="Helps you tell your workflows apart. Only you see it.">
          <input className="lm-input !h-36" maxLength={80} placeholder={suggested} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving}>
            {saving && <Spinner />} {workflow ? 'Save' : 'Create workflow'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
