'use client';

import { Suspense, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { HomeFallback } from '../home/HomeFallback';
import { isHomeEmbedPath, viewFromLocation } from '../home/views';

const HomeScreen = dynamic(() => import('../home/HomeScreen'));

export default function EmbedGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (!isHomeEmbedPath(pathname)) return children;
  return (
    <Suspense fallback={<HomeFallback active={viewFromLocation(pathname, null)} />}>
      <HomeScreen />
    </Suspense>
  );
}
