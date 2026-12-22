-- Each project keeps its chat with its code, so reopening a project shows the conversation again.
-- The existing row-level security on projects (owner only) covers this column too.
alter table public.projects add column if not exists chat jsonb not null default '[]'::jsonb;

comment on column public.projects.chat is 'The builder chat of this project: [{type, content, at, meta}], last 300 messages, no pictures or code.';
