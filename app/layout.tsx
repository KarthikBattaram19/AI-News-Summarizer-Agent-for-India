import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'India News Agent',
  description: 'AI-powered India news briefing',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
