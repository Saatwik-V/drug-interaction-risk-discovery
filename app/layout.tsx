import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import Navbar from '@/components/Navbar';
import { ToastProvider } from '@/components/ui/Toast';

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
          <Navbar />
          <main style={{ minHeight: 'calc(100vh - 75px)', padding: '32px 0 64px' }}>
            {children}
          </main>
        </ToastProvider>
      </body>
    </html>
  );
}
