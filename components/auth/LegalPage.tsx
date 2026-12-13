import Link from 'next/link';
import Logo from '@/components/lovable/Logo';

// NOTE for the owner: this is a plain starting text that describes how the app works.
// Replace it with terms reviewed for your business before inviting customers.
export default function LegalPage({ title, updated, sections }: { title: string; updated: string; sections: { heading: string; body: string[] }[] }) {
  return (
    <div className="lm-app min-h-screen relative overflow-x-clip">
      <div className="lm-sky lm-sky-soft" aria-hidden />
      <header className="border-b border-[var(--lm-line)] bg-[var(--lm-glass)] backdrop-blur sticky top-0 z-20">
        <div className="max-w-[760px] mx-auto px-20 h-60 flex items-center justify-between">
          <Logo />
          <Link href="/signup" className="lm-btn lm-btn-ghost">
            Back to sign up
          </Link>
        </div>
      </header>
      <main className="relative z-10 max-w-[760px] mx-auto px-20 py-48">
        <h1 className="text-[32px] leading-[38px] font-semibold tracking-[-0.02em]">{title}</h1>
        <p className="mt-6 text-[13px] text-[var(--lm-ink-3)]">Last updated {updated}</p>
        <div className="mt-32 flex flex-col gap-28">
          {sections.map((s) => (
            <section key={s.heading}>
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
