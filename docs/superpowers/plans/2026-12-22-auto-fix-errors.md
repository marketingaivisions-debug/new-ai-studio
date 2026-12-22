# Automatic Error Fixing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Code errors in a customer's website are fixed by the AI on its own, and every chat error has a one-click button.

**Architecture:** A small pure module recognises the kind of an error and writes the fix request. The builder page sends fixes through the existing queued-send path (`sendQueued`), marks those prompts as automatic, watches the preview's own error reports to start and judge fixes, and adds buttons to error cards.

**Tech Stack:** Next.js 15, React 19, TypeScript. Tests are plain node scripts (no test runner in the repo).

**Spec:** `docs/superpowers/specs/2026-12-22-auto-fix-errors-design.md`

## Global Constraints

- New builds and changes are still sent only on Send; only fixes go out without it.
- At most 2 automatic fixes in a row; the count resets when the customer sends a message themselves.
- Fixes count toward limits like any build (no special path around the normal send).
- No "Claude", DeepSeek or provider names in customer-facing text.

## Review Focus

- A fix that produces a different error: counts toward the same 2-in-a-row cap, no loop.
- The preview reports an error while a build is running or the page is opening: no automatic fix until it settles.
- AI not connected / paused / limit reached when an automatic fix starts: the normal send shows its usual message; no retry storm.
- The customer starts typing or sends their own prompt mid-fix: their message isn't overwritten (sendQueued keeps the draft).
- Reopening a saved project with an error already showing: auto-fix still capped at 2.

---

### Task 1: Error kinds and fix requests

**Files:**
- Create: `lib/ai/error-fix.ts`
- Test: `tests/error-fix.test.mjs`

**Interfaces:**
- Produces: `type ErrorKind = 'reconnect' | 'limit' | 'retry'`; `errorKind(text: string): ErrorKind`; `previewFixPrompt(issue: { kind: 'missing' | 'error'; detail: string; parts?: string[] }): string`; `chatErrorFixPrompt(text: string): string`; `MAX_AUTO_FIXES = 2`; `shortError(text: string): string` (first non-empty line, at most 140 chars).

- [ ] Test: "authentication failed or timed out" → reconnect; "Connect your Google account" → reconnect; "You have reached your monthly limit" → limit; "Server is busy" → retry; "Failed to apply code" → retry; previewFixPrompt keeps the error text and the missing file names (without `src/`).
- [ ] Run, see it fail; write the module (keyword matching, case-insensitive); run, see it pass.

### Task 2: Builder page

**Files:**
- Modify: `app/generation/page.tsx`

**Interfaces:**
- Consumes: Task 1 exports.

- [ ] `ChatMessage.metadata.autoFix?: boolean`; the user bubble for an automatic fix shows an "Automatic fix" chip (full request in its tooltip) instead of the long text.
- [ ] `fixNow(text: string, auto: boolean)` sends through `sendQueued` and flags the next user message as automatic; customer-sent messages reset the automatic count.
- [ ] Effect: when `previewIssue` is stable 3 s, nothing is building, the page isn't opening, and the count is under 2 → chat line "I found an error in your website: … Fixing it now…" and `fixNow(previewFixPrompt(issue), true)`; at the cap → "I couldn't fix this automatically after 2 tries. Click Fix it to try again, or describe what you see."
- [ ] After an automatic fix's build ends, wait for the preview to report: clean → "Fixed. Your website works again."
- [ ] Preview bar's Fix button: `fixNow(..., false)` (sends at once).
- [ ] Error cards: buttons by `errorKind` (Reconnect AI + Retry / Choose another AI / Retry + Fix it); Antigravity limit buttons unchanged.
- [ ] Type-check, lint, click through on the local stand-in, production build.
