import LegalPage from '@/components/auth/LegalPage';
import { brand } from '@/config/brand';

export const metadata = { title: `Terms of Service - ${brand.name}` };

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated="December 11, 2026"
      sections={[
        {
          heading: 'Your account',
          body: [
            `To use ${brand.name} you need an account. New accounts are reviewed, and you can sign in once an administrator approves yours.`,
            'Keep your password secret. Your account can be signed in on one device at a time; signing in on a new device signs out the previous one.',
          ],
        },
        {
          heading: 'Acceptable use',
          body: [
            `Use ${brand.name} only for lawful purposes. Don't try to access other people's accounts or data, or interfere with the service.`,
            'We may suspend accounts that break these terms, and we tell you the reason when you try to sign in.',
          ],
        },
        {
          heading: 'What you build',
          body: [
            `The apps and code you create with ${brand.name} are yours. You are responsible for what you publish with them.`,
          ],
        },
        {
          heading: 'Changes',
          body: ['We may update these terms. If the changes are significant, we will let you know before they take effect.'],
        },
      ]}
    />
  );
}
