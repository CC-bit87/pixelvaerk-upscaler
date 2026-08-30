import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.SITE_URL?.startsWith('http')
      ? process.env.SITE_URL
      : 'http://localhost:3000',
  ),
  title: 'Pixelværk — præcis AI image upscaler',
  description:
    'Opskalér billeder lokalt med ikke-generativ Swin2SR super-resolution, og sammenlign resultatet før download.',
  openGraph: {
    title: 'Pixelværk — præcis AI image upscaler',
    description: 'Opskalér billeder fra 2× til 32× med ikke-generativ Swin2SR super-resolution.',
    type: 'website',
    locale: 'da_DK',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Pixelværk — præcis AI image upscaling' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Pixelværk — præcis AI image upscaler',
    description: 'Opskalér billeder fra 2× til 32× med ikke-generativ Swin2SR super-resolution.',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="da" className="dark">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        {children}
      </body>
    </html>
  );
}
