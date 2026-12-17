/**
 * Prompt polishing: before a new app is built, a short request ("a gym website") is turned into a
 * detailed design brief, and the build follows that brief. The person's own words always win: the
 * brief only fills in what they left out. Small edits skip this step so they stay fast.
 *
 * The brief is written by the same AI the person picked (their own plan, the workspace key, a
 * provider key or the free models), so it costs nothing on someone else's account.
 */

/** Requests longer than this already say what they want in detail */
const MAX_POLISH_CHARS = 900;
/** The brief itself is kept short so the build has room for the code */
const MAX_BRIEF_CHARS = 4000;

/** Whether this request should get a brief first: new apps from a short, plain request */
export function shouldPolish(prompt: string, { isEdit }: { isEdit: boolean }): boolean {
  if (isEdit) return false;
  const text = prompt.trim();
  if (text.length < 3 || text.length > MAX_POLISH_CHARS) return false;
  // Copying a website brings its own content and structure
  if (/https?:\/\//i.test(text)) return false;
  return true;
}

export const POLISH_SYSTEM = `You are the product designer of AI Studio, an app builder. A person typed a short request for a new web app or website. Turn it into a clear design brief that a developer will build from in React with Tailwind CSS.

Rules:
- Keep everything the person asked for, exactly. Never drop, change or contradict any of it. If they named colours, fonts, sections, pages, a name or any text, use those.
- Fill in only what they left out, with choices that fit their business and audience.
- It is a front-end app: no sign-in, payments or database unless they asked for them.
- Write real, specific content: the business name (invent a fitting one only if none was given), headings, short paragraphs, button labels, prices, testimonials, contact details that look real but are clearly examples. No "Lorem ipsum".
- Be concrete and short. Plain text with short headings and bullet points. At most 350 words.
- Answer with the brief only: no greeting, no code, no questions.

Use these headings:
GOAL: one sentence on what the app is for and who uses it.
STYLE: mood, colour palette (3 to 5 hex colours with their use), font pairing from Google Fonts, corner roundness, light or dark.
LAYOUT: the sections or screens in order, each with what it shows and its real content.
INTERACTIONS: what responds to the person (menus, tabs, forms with validation, filters, hover and scroll effects, a mobile menu).
DETAILS: pictures (describe them; use https://images.unsplash.com photos that fit), icons (lucide-react), and anything that makes it feel finished.`;

/** Quality rules added to every new build, whatever the model */
export const DESIGN_QUALITY_RULES = `

DESIGN QUALITY (new apps)
Build it like a polished product a design agency would ship, not a template:
- A consistent design system: one font pairing (loaded from Google Fonts in index.html), a small colour palette used everywhere, an 8px spacing scale, consistent corner radius and shadows.
- Strong visual hierarchy: a confident hero with a clear headline and call to action, generous white space, sections that alternate rhythm, and readable line lengths.
- Real content everywhere: specific headings, copy, prices, names and numbers. Never "Lorem ipsum", "Feature 1" or empty sections.
- Pictures that fit the subject (https://images.unsplash.com/... with ?w=1200&q=80), always with alt text, and icons from lucide-react.
- Fully responsive from 360px phones to wide screens, with a working mobile menu.
- Everything that looks clickable works: links scroll to their sections, tabs switch, forms validate and show a success message, buttons have hover, focus and active states.
- Subtle motion: smooth scrolling, gentle hover transitions and fade or slide-in on scroll. Nothing distracting.
- Accessible: real buttons and links, labelled form fields, visible focus, enough colour contrast.
- Split the app into clear components in src/components, and finish every file.`;

/** The user's message with the brief added under it */
export function withBrief(request: string, brief: string): string {
  return `${request}

DESIGN BRIEF (prepared from the request above by AI Studio's designer. The request always wins where they differ. Follow the brief for everything else, and build every section it lists):
${brief}`;
}

/** Cleans what the AI wrote: plain text, bounded, or null when it isn't a usable brief */
export function cleanBrief(text: string | null | undefined): string | null {
  if (!text) return null;
  let brief = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[a-z]*\n?|```/gi, '')
    .trim();
  if (brief.length < 80) return null;
  // A model that started writing code instead of a brief: not usable
  if (/<file\s+path=|import\s+React|export\s+default/.test(brief)) return null;
  if (brief.length > MAX_BRIEF_CHARS) brief = brief.slice(0, MAX_BRIEF_CHARS).replace(/\s+\S*$/, '') + ' …';
  return brief;
}
