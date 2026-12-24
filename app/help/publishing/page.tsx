import Logo from '@/components/lovable/Logo';
import { brand } from '@/config/brand';

export const metadata = { title: `Publishing your website - ${brand.name}` };

const SECTIONS: { id: string; heading: string; body: string[] }[] = [
  {
    id: 'publish',
    heading: 'Put your app online',
    body: [
      `Open your project and press Publish at the top right. ${brand.shortName} suggests an address made from your project’s name. Press the pencil to choose another one, then press Publish.`,
      'It usually takes about a minute. When it is done you see your website’s address, which you can open, copy or share.',
    ],
  },
  {
    id: 'changes',
    heading: 'Publish changes',
    body: [
      `Visitors don’t see the changes you make in ${brand.shortName} until you publish them. Open Publish: it says whether your website is up to date or has changes that aren’t published yet. Press Publish changes to put them online.`,
      'If a publish fails, visitors keep seeing the version before it. Press “See what went wrong” to read why.',
    ],
  },
  {
    id: 'address',
    heading: 'Change the address',
    body: [
      'Press the pencil next to your address and type another name. The old address stops working as soon as you save, so links you shared with it will no longer open. Publish again afterwards, so search engines and link previews use the new one.',
    ],
  },
  {
    id: 'domain',
    heading: 'Use your own domain',
    body: [
      'You need to own the domain, for example yourbusiness.com. Publish your app first, then press Add domain and type it.',
      `${brand.shortName} shows the records to add at the company where you bought the domain. Add them there, then come back and check the domain again. It can take from a few minutes up to 48 hours until it works.`,
    ],
  },
  {
    id: 'visibility',
    heading: 'Who can see your website',
    body: [
      'A published website is open to anyone who has the link. Press “Visible to anyone with the link” if you want search engines to leave it out. That does not lock it: people with the link can still open it.',
      'To let only some people in, ask AI to add a sign-in page to your app.',
    ],
  },
  {
    id: 'security',
    heading: 'Security findings',
    body: [
      `Each time you open Publish, ${brand.shortName} reads your app’s code and looks for common mistakes: secret keys or passwords in the code, personal details that everyone can read, and unsafe ways of showing text. Press “Ask AI to fix” to put the request in the chat, then send it.`,
      'You can publish with open findings, but fix the red ones first. The check can’t find every problem.',
    ],
  },
  {
    id: 'visits',
    heading: 'See your visits',
    body: [
      'The number next to the eye shows the visits of the last 30 days. Press it to open Analytics, with your pages, countries and where people came from. It appears for apps that use Studio Cloud.',
    ],
  },
  {
    id: 'unpublish',
    heading: 'Unpublish',
    body: ['Open Publish, press the three dots and choose Unpublish. Visitors no longer see your app. The address, domains and settings are kept, and publishing again brings it back.'],
  },
  {
    id: 'hosting',
    heading: 'Hosting',
    body: ['Websites are hosted by Vercel. Your administrator can connect hosting for everyone. You can also use your own Vercel account: open Publish, press the three dots, then Publish settings and Hosting.'],
  },
];

export default function PublishingHelpPage() {
  return (
    <div className="lm-app min-h-screen relative overflow-x-clip">
      <div className="lm-sky lm-sky-soft" aria-hidden />
      <header className="border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-20">
        <div className="max-w-[760px] mx-auto px-20 h-60 flex items-center">
          <Logo />
        </div>
      </header>
      <main className="relative z-10 max-w-[760px] mx-auto px-20 py-48">
        <h1 className="text-[32px] leading-[38px] font-semibold tracking-[-0.02em]">Publishing your website</h1>
        <nav aria-label="On this page" className="mt-18 flex flex-wrap gap-8">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="lm-btn lm-btn-outline !h-30 !px-12 !text-[12px]">
              {s.heading}
            </a>
          ))}
        </nav>
        <div className="mt-32 flex flex-col gap-28">
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-80">
              <h2 className="text-[17px] font-semibold">{s.heading}</h2>
              {s.body.map((p, i) => (
                <p key={i} className="mt-8 text-[15px] leading-[24px] text-[var(--lm-ink-2)]">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
