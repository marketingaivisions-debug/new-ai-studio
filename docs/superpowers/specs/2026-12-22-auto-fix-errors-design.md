# Automatic error fixing in the builder (design)

## Intent
When a customer's website or the builder hits an error, the AI fixes it without the customer typing.
Where it can't, the customer gets one button that does the whole job. The chat always says what is
happening ("Found an error, fixing it now…", "Fixed", "Still not working").

## Goals
- Code errors in the website (preview mistake, missing part) are fixed automatically.
- Every error in the chat has a button that acts on one click: no typing, no Send.
- Errors that code can't fix get the right action instead (Reconnect, Retry, choose another AI).

## Non-goals / anti-goals
- No automatic sending of new builds or changes: the Send-click rule stays for everything but fixes.
- No endless loops: automatic fixing must never burn tokens repeatedly on one stubborn error.

## Decisions (owner)
- Automatic, not only a button (owner, 2026-12-22).
- Fixes count toward the customer's 8-hour and monthly limits like any build (owner, 2026-12-22).

## Approaches considered
1. Automatic fix for code errors + buttons for the rest (picked: one sensible way).
2. Button only: rejected, the owner asked for automatic.
3. Automatic for every error, including sign-in and limits: rejected, code changes can't fix those and
   would spend tokens for nothing.

## Behaviour
- Preview reports a code mistake or missing parts, nothing is building, the issue is stable for ~3 s:
  chat shows "I found an error in your website: <first line>. Fixing it now…" and the fix request is sent
  at once. The prompt bubble shows as a short "Automatic fix" chip, not the long request.
- At most 2 automatic fixes in a row. The count resets when the customer sends a message themselves.
  After 2, the chat says it couldn't fix it automatically, and the preview bar keeps a Fix it button.
- After a fix finishes and the preview reloads cleanly: "Fixed. Your website works again."
- The preview bar's Fix button sends the fix at once (it used to only fill the message box).
- Error cards in the chat get buttons by kind:
  - AI sign-in failed / not connected: Reconnect AI (opens More → AI) and Retry.
  - Usage or plan limit reached: Choose another AI (opens More → AI).
  - Anything else (server busy, code couldn't be saved, build failed): Retry (resends the last prompt) and
    Fix it (asks the AI to fix that error).
  - The existing Google Antigravity limit buttons stay as they are.
- Every automatic fix can be undone with the Undo already on replies.

## Left to the builder (Claude's calls)
- Exact wording, the 3 s settle time, how the kind of error is recognised from its text.
