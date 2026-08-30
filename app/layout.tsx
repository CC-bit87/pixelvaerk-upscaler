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
  title: 'Pixelværk — precision AI image upscaler',
  description:
    'Upscale images locally with non-generative Swin2SR super-resolution and compare the result before downloading.',
  openGraph: {
    title: 'Pixelværk — precision AI image upscaler',
    description: 'Upscale images from 2× to 32× with non-generative Swin2SR super-resolution.',
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary',
    title: 'Pixelværk — precision AI image upscaler',
    description: 'Upscale images from 2× to 32× with non-generative Swin2SR super-resolution.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        {children}
      </body>
    </html>
  );
}
