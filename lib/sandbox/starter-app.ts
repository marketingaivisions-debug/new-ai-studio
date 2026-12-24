/**
 * What a new project's preview shows until the first message is built: a small picture of how it works, written as
 * the starter app's own src/App.jsx (the AI replaces that file). Kept free of backslashes and triple quotes, because
 * the E2B provider writes it from inside a Python string.
 */
import { brand } from '@/config/brand';
export const STARTER_APP = `const C = { line: '#2e3348', soft: '#1c2033', mid: '#3b4160', text: '#8f96b3', blue: '#5b7cfa', violet: '#8b5cf6', white: '#eef0fa' }

function Panel({ title, text, children }) {
  return (
    <li className="flex-1 min-w-0 flex sm:flex-col items-center gap-5 text-left sm:text-center">
      <svg viewBox="0 0 200 140" className="w-32 sm:w-full max-w-[220px] shrink-0" aria-hidden="true">
        <rect x="1" y="1" width="198" height="138" rx="14" fill="#131627" stroke={C.line} strokeWidth="1.5" />
        {children}
      </svg>
      <div>
        <h2 className="text-base sm:text-lg font-semibold text-[#eef0fa]">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-[#a3a9c2]">{text}</p>
      </div>
    </li>
  )
}

function Arrow() {
  return (
    <li aria-hidden="true" className="hidden sm:block shrink-0 w-8 lg:w-12 pt-[6%]">
      <svg viewBox="0 0 48 16" fill="none" stroke={C.mid} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 8h42M37 2l7 6-7 6" />
      </svg>
    </li>
  )
}

function App() {
  return (
    <main className="min-h-screen bg-[#0c0e18] flex items-center justify-center px-6 pt-10 pb-28">
      <div className="w-full max-w-4xl">
        <h1 className="text-center text-2xl sm:text-4xl font-semibold tracking-tight text-[#eef0fa]">Your website will appear here</h1>
        <p className="mt-3 text-center text-base text-[#a3a9c2]">Write what you want in the chat to start.</p>
        <ol className="mt-10 sm:mt-14 flex flex-col sm:flex-row sm:items-start gap-8 sm:gap-4 lg:gap-6">
          <Panel title="Describe it" text="One sentence is enough.">
            <rect x="46" y="26" width="130" height="38" rx="12" fill={C.blue} />
            <rect x="60" y="38" width="100" height="5" rx="2.5" fill={C.white} />
            <rect x="60" y="49" width="64" height="5" rx="2.5" fill={C.white} opacity="0.6" />
            <rect x="20" y="92" width="160" height="28" rx="14" fill={C.soft} stroke={C.line} />
            <rect x="34" y="103" width="58" height="5" rx="2.5" fill={C.text} />
            <rect className="animate-pulse motion-reduce:animate-none" x="97" y="99" width="2" height="13" fill={C.white} />
            <circle cx="165" cy="106" r="9" fill={C.violet} />
            <path d="M165 110v-8M161.500 105.500l3.500-3.500 3.500 3.500" stroke={C.white} strokeWidth="1.800" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Panel>
          <Arrow />
          <Panel title="${brand.shortName} builds it" text="The design, the words and the pages.">
            <rect x="20" y="20" width="160" height="16" rx="5" fill={C.violet} />
            <rect x="20" y="44" width="92" height="46" rx="6" fill={C.mid} />
            <rect x="120" y="44" width="60" height="46" rx="6" fill={C.blue} />
            <g className="animate-pulse motion-reduce:animate-none" fill={C.soft} stroke={C.mid} strokeDasharray="4 4">
              <rect x="20" y="98" width="48" height="24" rx="6" />
              <rect x="76" y="98" width="48" height="24" rx="6" />
              <rect x="132" y="98" width="48" height="24" rx="6" />
            </g>
          </Panel>
          <Arrow />
          <Panel title="See it and publish" text="Ask for changes, then put it online.">
            <rect x="16" y="16" width="168" height="108" rx="8" fill={C.white} />
            <path d="M16 24a8 8 0 0 1 8-8h152a8 8 0 0 1 8 8v8H16z" fill="#c9cee3" />
            <circle cx="26" cy="24" r="2.500" fill="#7d86a8" />
            <circle cx="34" cy="24" r="2.500" fill="#7d86a8" />
            <circle cx="42" cy="24" r="2.500" fill="#7d86a8" />
            <rect x="28" y="44" width="62" height="8" rx="4" fill="#23283d" />
            <rect x="28" y="58" width="48" height="4" rx="2" fill="#a3a9c2" />
            <rect x="28" y="70" width="32" height="11" rx="5.500" fill={C.violet} />
            <rect x="106" y="42" width="66" height="42" rx="6" fill={C.blue} />
            <rect x="28" y="94" width="42" height="20" rx="4" fill="#d9ddee" />
            <rect x="79" y="94" width="42" height="20" rx="4" fill="#d9ddee" />
            <rect x="130" y="94" width="42" height="20" rx="4" fill="#d9ddee" />
          </Panel>
        </ol>
      </div>
    </main>
  )
}

export default App`;
