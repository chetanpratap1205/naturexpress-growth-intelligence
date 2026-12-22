import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Inter } from 'next/font/google';
import './globals.css';
import { AppShell } from '@/components/AppShell';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'NatureXpress Relationship Intelligence (NRI)',
  description:
    'Enterprise AI revenue intelligence platform for Doctor Diary, TaxoBrain, EUDR Compliance, Strategic Partnerships, and Investor Relations.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans bg-[#F7F9FC] text-slate-800 antialiased">
        <Suspense fallback={<div className="min-h-screen bg-[#F7F9FC]" />}>
          <AppShell>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
