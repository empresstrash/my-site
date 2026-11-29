import './globals.css';
import ClientMenu from './components/ClientMenu';
import { Barlow, Pixelify_Sans, Roboto_Mono } from 'next/font/google';
import { headers } from 'next/headers';

/** Menu sans — loaded via next/font so it actually applies (CSS @import was easy to miss). */
const menuSans = Barlow({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-barlow',
  display: 'swap',
});

const pixel = Pixelify_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-pixel',
  display: 'swap',
});

const reading = Roboto_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  style: ['normal', 'italic'],
  variable: '--font-reading',
  display: 'swap',
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const path = requestHeaders.get('x-pathname') ?? '';
  const onHome = path === '/' || path === '/home';
  const galleryWide = onHome;

  return (
    <html lang="en" className={`${menuSans.variable} ${pixel.variable} ${reading.variable}`}>
      <head>
        <title>empress trash's super site</title>
        <link rel="icon" href="/crown-favicon.png" type="image/png" sizes="64x64" />
        <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />
        <style
          dangerouslySetInnerHTML={{
            __html:
              'html,body{background:#000;color:#fff}html.pvr-still,html.pvr-still *{animation:none!important;transition:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
          }}
        />
      </head>
      <body className={galleryWide ? 'gallery-wide' : undefined}>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var ua=navigator.userAgent||'';if(/OculusBrowser/i.test(ua))return;if(/;\\s*wv\\)|CEF\\/|Vuplex/i.test(ua)||/Quest/i.test(ua)||(/Android/i.test(ua)&&/Version\\/4\\.0/i.test(ua)))document.documentElement.classList.add('pvr-still');}catch(e){}})();",
          }}
        />
        <ClientMenu />
        <main className="content">{children}</main>
      </body>
    </html>
  );
}