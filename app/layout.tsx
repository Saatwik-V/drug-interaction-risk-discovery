import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './legacy.css';
import './globals.css';
import './ui.css';
import './shell.css';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { ToastProvider } from '@/components/ui/Toast';
import DemoBanner from '@/components/DemoBanner';
import TourOverlay from '@/components/TourOverlay';
import Ambient from '@/components/ui/Ambient';
import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth/jwt';

// Manrope, Newsreader and JetBrains Mono are files in this repository (app/fonts, SIL Open Font License), served by next/font:
// no request to Google or any other host, which the Content-Security-Policy would block anyway.
const sans = localFont({
  src: './fonts/Manrope-latin-variable.woff2',
  variable: '--font-manrope',
  weight: '200 800',
  display: 'swap',
});
const serif = localFont({
  src: './fonts/Newsreader-latin-variable.woff2',
  variable: '--font-newsreader',
  weight: '200 800',
  display: 'swap',
  fallback: ['Georgia', 'Times New Roman', 'serif'],
  adjustFontFallback: 'Times New Roman',
});
const mono = localFont({
  src: './fonts/JetBrainsMono-latin-wght.woff2',
  variable: '--font-jbmono',
  weight: '100 800',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'RxGraph: patient-specific multi-hop drug interaction discovery',
  description:
    'An educational dual-database prototype (PostgreSQL and Neo4j) that finds the drug interactions a pairwise lookup cannot see. PES University DBMS Level 3.',
};

export const viewport: Viewport = { themeColor: '#070a12', colorScheme: 'dark' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const payload = token ? await verifySessionToken(token) : null;
  const session = payload ? { userId: payload.userId, username: payload.username, fullName: payload.fullName, role: payload.role } : null;
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${sans.variable} ${serif.variable} ${mono.variable}`}>
      <body>
        <ToastProvider>
          <Ambient />
          <a href="#main" className="skip-link">Skip to content</a>
          <DemoBanner />
          <Navbar session={session} />
          <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
            {children}
          </main>
          <Footer />
          <TourOverlay signedIn={!!session} />
        </ToastProvider>
      </body>
    </html>
  );
}
