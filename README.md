# Lumen (built on Open Lovable)

This fork keeps Open Lovable's backend (API routes, sandbox providers, scraping) and adds:

- **Claude as the default AI**: Claude Opus 5.5 by default, plus Sonnet 5.5 and Haiku 5.5 (`config/app.config.ts`).
- **Bring your own key**: users paste their own Anthropic API key in Settings or the **AI** panel. It stays in their
  browser and is sent per request as `x-user-anthropic-key`; without it the server's `ANTHROPIC_API_KEY` is used
  (`lib/ai/request-keys.ts`, `components/lovable/ApiKeyBridge.tsx`).
- **New UI**: prompt-first home page, chat + live preview workspace with **Preview / Code / Cloud / AI** tabs
  (`app/page.tsx`, `app/generation/page.tsx`, `components/lovable/*`, `styles/lumen.css`).
- Two read-only helper routes: `GET /api/ai-config` (what is configured, never key values) and
  `POST /api/verify-anthropic-key` (checks a user key via the Models API, no token cost).
- **Database and auth (Lumen Cloud, via Supabase)**: in the **Cloud** tab a user connects their own Supabase project
  (URL + anon key, and optionally a personal access token). Lumen then writes `src/lib/supabase.js` into the sandbox app,
  tells Claude about the connected backend and current schema, and runs the SQL Claude puts in `<migration>` blocks
  (with the access token; otherwise the SQL is shown in chat to paste into Supabase). The Cloud tab lists tables
  (with RLS status), runs SQL, and shows auth settings and user count. The connection lives only in the user's browser
  and is sent only to `/api/cloud/*` and the generation route (`lib/cloud/*`, `app/api/cloud/supabase/*`,
  `components/lovable/SupabaseCloud.tsx`). Only the public anon key is put into generated apps.
- **Local sandbox (no sandbox account needed)**: when neither E2B nor Vercel credentials are set (and
  `SANDBOX_PROVIDER` is unset), generated apps run on this computer via `lib/sandbox/providers/local-provider.ts`,
  served at `http://localhost:5173+`. React, Vite and Tailwind are installed once into `%TEMP%/lumen-sandboxes`
  (about a minute the first time). For safety it only writes inside its own folder, runs no arbitrary shell
  commands (only package installs and dev-server restarts), installs packages with `--ignore-scripts`, and keeps its
  own Vite/PostCSS config. Not available when Lumen itself is deployed on Vercel; use E2B or Vercel Sandbox there.
- **Use your own Claude Code or Codex subscription (no API key)**, the same way OpenMausBot does: Lumen runs the
  official `claude` / `codex` program that is installed and signed in on the user's computer (`claude auth login`,
  `codex login`) and reads its streamed output (`lib/ai/subscription-engines.ts`). Lumen never reads, stores or sends
  the login. Pick "Claude Code · Opus/Sonnet (your plan)" or "Codex (your ChatGPT plan)" in the AI tab, which also shows
  whether each program is installed and signed in. Claude Code runs with no tools, one turn, no saved session, in an
  empty temporary folder; Codex runs `codex exec` read-only and ephemeral. API-key variables (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, …) are removed from their environment so usage always comes from the plan.
  **This only works when Lumen runs on the user's own computer**: requests must come from `localhost` and it is off
  on Vercel. A hosted Lumen must not let visitors use the host's subscription (Anthropic's terms forbid offering
  Claude plan logins or routing other people's requests through them; OpenAI requires approval for hosted apps).
  Set `LUMEN_SUBSCRIPTIONS=off` to disable it, or `LUMEN_CLAUDE_BIN` / `LUMEN_CODEX_BIN` to point at the programs.
- Rename the product in `config/brand.ts`.

Minimum to run on your own computer: nothing in `.env.local` at all. Use your Claude Code / Codex plan, or paste an Anthropic key in the AI tab, and apps
run in the local sandbox. For a shared or deployed Lumen, set `ANTHROPIC_API_KEY` (or let each user bring their own)
plus cloud sandbox credentials (`VERCEL_OIDC_TOKEN`, or `E2B_API_KEY`). `FIRECRAWL_API_KEY` is only needed for "Clone a website". Leave `AI_GATEWAY_API_KEY` out unless
you use the Vercel AI Gateway: when it is set, server-side Claude calls go through the gateway.

---

# Open Lovable

Chat with AI to build React apps instantly. An example app made by the [Firecrawl](https://firecrawl.dev/?ref=open-lovable-github) team. For a complete cloud solution, check out [Lovable.dev](https://lovable.dev/) ❤️.

<img src="https://media1.giphy.com/media/v1.Y2lkPTc5MGI3NjExbmZtaHFleGRsMTNlaWNydGdianI4NGQ4dHhyZjB0d2VkcjRyeXBucCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/ZFVLWMa6dVskQX0qu1/giphy.gif" alt="Open Lovable Demo" width="100%"/>

## Setup

1. **Clone & Install**
```bash
git clone https://github.com/firecrawl/open-lovable.git
cd open-lovable
pnpm install  # or npm install / yarn install
```

2. **Add `.env.local`**

```env
# =================================================================
# REQUIRED
# =================================================================
FIRECRAWL_API_KEY=your_firecrawl_api_key    # https://firecrawl.dev

# =================================================================
# AI PROVIDER - Choose your LLM
# =================================================================
GEMINI_API_KEY=your_gemini_api_key        # https://aistudio.google.com/app/apikey
ANTHROPIC_API_KEY=your_anthropic_api_key  # https://console.anthropic.com
OPENAI_API_KEY=your_openai_api_key        # https://platform.openai.com
GROQ_API_KEY=your_groq_api_key            # https://console.groq.com

# =================================================================
# FAST APPLY (Optional - for faster edits)
# =================================================================
MORPH_API_KEY=your_morphllm_api_key    # https://morphllm.com/dashboard

# =================================================================
# SANDBOX PROVIDER - Choose ONE: Vercel (default) or E2B
# =================================================================
SANDBOX_PROVIDER=vercel  # or 'e2b'

# Option 1: Vercel Sandbox (default)
# Choose one authentication method:

# Method A: OIDC Token (recommended for development)
# Run `vercel link` then `vercel env pull` to get VERCEL_OIDC_TOKEN automatically
VERCEL_OIDC_TOKEN=auto_generated_by_vercel_env_pull

# Method B: Personal Access Token (for production or when OIDC unavailable)
# VERCEL_TEAM_ID=team_xxxxxxxxx      # Your Vercel team ID 
# VERCEL_PROJECT_ID=prj_xxxxxxxxx    # Your Vercel project ID
# VERCEL_TOKEN=vercel_xxxxxxxxxxxx   # Personal access token from Vercel dashboard

# Option 2: E2B Sandbox
# E2B_API_KEY=your_e2b_api_key      # https://e2b.dev
```

3. **Run**
```bash
pnpm dev  # or npm run dev / yarn dev
```

Open [http://localhost:3000](http://localhost:3000)

## License

MIT