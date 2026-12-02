import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'ᴠ ʟ ᴛ ʀ ᴀ',
  description: 'Every OpenCode session in one view',
  applicationName: 'Vltra',
  appleWebApp: { capable: true, title: 'Vltra', statusBarStyle: 'default' }
}

/**
 * `viewportFit: 'cover'`: on Android (Chrome 135+) the page draws under the gesture navigation
 * bar instead of Chrome painting it its own colour (white under the dark app, Chromium issue
 * 40759522); the phone's tab bar, the open session and the launcher pad themselves with
 * `env(safe-area-inset-bottom)`.
 */
export const viewport: Viewport = {
  colorScheme: 'light dark',
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fcfcfc' },
    { media: '(prefers-color-scheme: dark)', color: '#131313' }
  ]
}

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="antialiased">
      <body>{children}</body>
    </html>
  )
}
