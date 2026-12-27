import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import Navbar from '@/components/Navbar';
import { ToastProvider } from '@/components/ui/Toast';
import DemoBanner from '@/components/DemoBanner';

// Fonts are npm packages (bundled at build time): no request to Google at build
// or run time, so `next build` works offline and in CI.

export const metadata: Metadata = {
  title: 'RxGraph — Patient-Specific Multi-Hop Drug Interaction Risk Discovery',
  description:
    'An experiential learning dual-database prototype comparing relational lookups with bounded graph traversals for polypharmacy risk discovery. PES University DBMS Level 3.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>
          <a href="#main" className="skip-link">Skip to content</a>
          <DemoBanner />
          <Navbar />
          <main id="main" tabIndex={-1} style={{ minHeight: 'calc(100vh - 75px)', padding: '32px 0 64px', outline: 'none' }}>
            {children}
          </main>
        </ToastProvider>
      </body>
    </html>
  );
}
