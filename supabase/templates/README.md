# Marketing AI Studio auth emails

Branded versions of the emails Supabase Auth sends. Supabase only lets you edit them
after custom SMTP is set up (Authentication → Emails → SMTP Settings).

## Before sign-up emails work (2026-12-13: step 2 is done, steps 1, 3 and 4 are not)

1. **Custom SMTP** (Authentication → Emails → SMTP Settings). Without it Supabase uses its
   own test mail server: it only delivers to the Supabase project's team members, sends a
   few emails an hour, and uses its default emails, which have a link but no code. Any SMTP
   service works, for example Gmail with an app password (smtp.gmail.com, port 587), Brevo,
   or Resend with a verified domain. The SMTP password is entered by the project owner.
2. **URL configuration** (Authentication → URL Configuration). Site URL: the live site,
   `https://marketing-ai-studio-production.up.railway.app`. Redirect URLs: that site's
   `/**` and `http://localhost:3000/**`. Set on 2026-12-13 (before that the Site URL was
   `http://localhost:3000`, so email links from the live site opened localhost). Email links
   land on `/auth/callback`, which must answer with relative redirects: behind Railway's proxy
   `request.nextUrl.origin` is `https://localhost:3000`, not the site's address.
3. **These templates**, at least `confirmation.html` (it has the code the sign-up screen can ask for).
4. **`NEXT_PUBLIC_LUMEN_EMAIL_CODE=1`** in the app's variables (Railway and `.env.local`), then
   rebuild. It switches the sign-up screen from "open the link in your email" to "enter the
   code". Set it only after step 3: until then the email has a link and no code.

Until steps 1 and 3 are done, Supabase sends its own email, which has only a link, and the app's
sign-up screen says so ("Check your email").

To apply the templates, open Authentication → Emails → Templates in the Supabase dashboard.
For each template below, set the subject, paste the file into **Source**, and save.

| Supabase template    | File                    | Subject                                          |
| -------------------- | ----------------------- | ------------------------------------------------ |
| Confirm sign up      | `confirmation.html`     | Confirm your email for Marketing AI Studio       |
| Invite user          | `invite.html`           | You're invited to Marketing AI Studio            |
| Magic link           | `magic_link.html`       | Your Marketing AI Studio sign-in link            |
| Change email address | `email_change.html`     | Confirm your new email for Marketing AI Studio   |
| Reset password       | `recovery.html`         | Reset your Marketing AI Studio password          |
| Reauthentication     | `reauthentication.html` | Your Marketing AI Studio verification code       |

The file names match the Supabase CLI's template keys (`[auth.email.template.<name>]`
in `config.toml`), in case the project moves to the CLI later.

## Things that must stay in step

- **Code or link.** The sign-up screen asks for a code only when `NEXT_PUBLIC_LUMEN_EMAIL_CODE=1`
  (`emailCodeEnabled` in `lib/auth/config.ts`). That must be on exactly when the email being
  sent is `confirmation.html`.
- **Code length.** `confirmation.html` shows `{{ .Token }}`, the code the sign-up screen
  asks for. Its length comes from "Email OTP length" (Authentication → Sign In / Providers
  → Email), now 8 digits. `OTP_LENGTH` in `components/auth/VerifyEmail.tsx` must match.
- **Expiry.** The emails say codes and links expire in 1 hour. That is "Email OTP
  expiration" (3600 seconds), and `OTP_EXPIRY_MIN` in `VerifyEmail.tsx`.
- **Approval.** `confirmation.html` tells people an administrator approves new accounts.
  Change that line if sign-up stops needing approval.

## Writing rules

- Keep the files ASCII: write `&rsquo;`, `&middot;` and `&#10022;` (the star) as entities.
- Inline styles only, table layout, no images or web fonts: Gmail, Outlook and Apple Mail
  all render it the same way, and nothing depends on a hosted logo file.
- Supabase variables: `{{ .ConfirmationURL }}`, `{{ .Token }}`, `{{ .Email }}`,
  `{{ .NewEmail }}` (change email only). See supabase.com/docs/guides/auth/auth-email-templates.
