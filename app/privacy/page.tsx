import LegalPage from '@/components/auth/LegalPage';
import { brand } from '@/config/brand';

export const metadata = { title: `Privacy Policy - ${brand.name}` };

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="December 11, 2026"
      sections={[
        {
          heading: 'What we collect',
          body: [
            'Your name, email address, and when you accepted these policies.',
            'Sign-in records: when you sign in or out, the device and browser you used, and its IP address. We use these to keep your account to one device and to protect it.',
            'Your password is never stored in readable form; only a secure hash is kept by our authentication provider.',
          ],
        },
        {
          heading: 'Who can see it',
          body: [
            `Only you and ${brand.name} administrators who need it to review and support accounts. Each administrator role sees only what that role is allowed to.`,
            'Administrator actions on accounts (approvals, suspensions, role changes) are recorded in an audit log.',
          ],
        },
        {
          heading: 'Where it is stored',
          body: ['Account data is stored with our database and authentication provider, Supabase.'],
        },
        {
          heading: 'Your choices',
          body: ['You can update your name in your account settings, and ask an administrator to delete your account and its data.'],
        },
      ]}
    />
  );
}
