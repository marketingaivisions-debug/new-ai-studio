/**
 * Everything that makes the app look like one company's product: its names, its logo's colours and its shapes.
 * To give the app to another company under their own brand, change this file and the picture in
 * components/lovable/brand/. Pages take their colours from the CSS variables below and never name a colour of their own.
 */
export const brand = {
  /** The product: logo, browser tab, sign-in and legal pages */
  name: 'AI Studio',
  /** The same name, where it is used inside sentences ("AI Studio builds your apps…") */
  shortName: 'AI Studio',
  /** Who makes it: the picture logo at the top of the sign-in pages */
  company: 'Marketing AI OS',
  /** The company's own AI, which everyone can build with */
  aiName: 'AI STUDIO CORE',
  /** The same AI, under the name clients on the Pro plan can pick */
  aiProName: 'AI STUDIO PRO',
  /** The hosting and backend service that published apps run on */
  cloudName: 'Studio Cloud',
  tagline: 'Turn ideas into apps with AI',
  description: 'Describe what you want and AI Studio builds it: live preview, code, and cloud sandbox included.',

  look: {
    /** The neon line around the company's logo, from left to right */
    edge: ['#00c2f3', '#1463ff', '#d633ff'],
    /** Main buttons, switches and selected things. White text (onMain) must be readable on it. */
    main: '#1463ff',
    onMain: '#ffffff',
    /** The same colour, light enough for small text and lines on the dark pages */
    soft: '#8db4ff',
    /** The pages themselves */
    background: '#05070b',
    /** Buttons and tabs: 999 is a capsule like the logo, 8 is a box with soft corners */
    buttonRadius: 999,
  },
};

/** The brand as CSS variables, set on <html> (app/layout.tsx) and used in styles/lumen.css */
export const brandVars = {
  '--brand-edge-1': brand.look.edge[0],
  '--brand-edge-2': brand.look.edge[1],
  '--brand-edge-3': brand.look.edge[2],
  '--brand-main': brand.look.main,
  '--brand-on-main': brand.look.onMain,
  '--brand-soft': brand.look.soft,
  '--brand-bg': brand.look.background,
  '--brand-btn-r': `${brand.look.buttonRadius}px`,
};

/** The browser tab's picture: the logo's four-pointed star inside its neon line */
export const brandIcon = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="e" x1="0" y1="0" x2="1" y2=".3">${brand.look.edge
    .map((c, i) => `<stop offset="${i / 2}" stop-color="${c}"/>`)
    .join('')}</linearGradient></defs><rect width="32" height="32" rx="10" fill="url(#e)"/><rect x="2.500" y="2.500" width="27" height="27" rx="7.800" fill="${brand.look.background}"/><path d="M16 5.500L18.300 13.700L26.500 16L18.300 18.300L16 26.500L13.700 18.300L5.500 16L13.700 13.700Z" fill="#fff"/></svg>`,
)}`;
