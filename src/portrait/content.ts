export interface PortfolioContent {
  name: string;
  role: string;
  aboutLines: readonly string[];
  globeArcLeft: string;
  globeArcRight: string;
  indiaLabel: string;
  cityLabel: string;
  waveTagline: string;
  selectedWorksEyebrow: string;
  closingStatement: string;
  getInTouchLabel: string;
  contactEmail: string;
  linkedInLabel: string;
  linkedInUrl: string;
  footerCopy: string;
}

/** Editable copy for the Hero, About, Globe, India Map, Flowing Wave, Selected Works, and Contact sections. */
export const PORTFOLIO_CONTENT: PortfolioContent = {
  name: 'Kavya Chaudhari',
  role: 'AI & Web Engineer',
  aboutLines: [
    'I engineer clean web interfaces and practical AI systems.',
    'Frontend, WebGL, and applied AI — built for speed,',
    'clarity, and real-world impact.',
  ],
  globeArcLeft: 'Available everywhere',
  globeArcRight: 'Working globally',
  indiaLabel: 'Based in India',
  cityLabel: 'Mumbai',
  waveTagline: 'I engineer clean web interfaces and practical AI systems.',
  selectedWorksEyebrow: 'SOME SELECTED WORKS',
  closingStatement: 'And still working on plenty more.',
  getInTouchLabel: 'GET IN TOUCH',
  contactEmail: 'kavyachaudhari69@gmail.com',
  linkedInLabel: 'LinkedIn',
  linkedInUrl: 'https://www.linkedin.com/in/kavya-chaudhari-91b82b457/',
  footerCopy: 'Kavya Chaudhari — © 2026',
};
