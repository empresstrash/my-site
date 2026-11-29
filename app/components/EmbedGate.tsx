'use client';

import { Suspense, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import HomeScreen, { HomeFallback } from '../home/HomeScreen';
import { isHomeEmbedPath, viewFromLocation } from '../home/views';

export default function EmbedGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (!isHomeEmbedPath(pathname)) return children;
  return (
    <Suspense fallback={<HomeFallback active={viewFromLocation(pathname, null)} />}>
      <HomeScreen />
    </Suspense>
  );
}
