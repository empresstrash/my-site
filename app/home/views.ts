export type HomeView = 'gallery' | 'full-moon' | 'damsels' | 'substack' | 'emporium' | 'bio';

export const HOME_TABS: { id: HomeView; label: string }[] = [
  { id: 'gallery', label: 'gallery' },
  { id: 'full-moon', label: 'full moon art' },
  { id: 'damsels', label: 'damsels' },
  { id: 'substack', label: 'substack' },
  { id: 'emporium', label: 'merch shop' },
  { id: 'bio', label: 'bio' },
];

export const HOME_VIEW_PATH: Record<HomeView, string> = {
  gallery: '/',
  'full-moon': '/full-moon',
  damsels: '/damsels',
  substack: '/substack',
  emporium: '/emporium',
  bio: '/bio',
};

const PATH_VIEW: Record<string, HomeView> = {
  '/full-moon': 'full-moon',
  '/damsels': 'damsels',
  '/substack': 'substack',
  '/emporium': 'emporium',
  '/bio': 'bio',
};

export function isHomeEmbedPath(pathname: string): boolean {
  return pathname === '/' || Object.prototype.hasOwnProperty.call(PATH_VIEW, pathname);
}

export function viewFromLocation(pathname: string, embed: string | null): HomeView {
  const fromPath = PATH_VIEW[pathname];
  if (fromPath) return fromPath;
  if (
    embed === 'full-moon' ||
    embed === 'damsels' ||
    embed === 'substack' ||
    embed === 'emporium' ||
    embed === 'bio'
  ) {
    return embed;
  }
  return 'gallery';
}

export function pathForView(view: string): string | null {
  if (view === 'gallery' || view === 'full-moon' || view === 'damsels' || view === 'substack' || view === 'emporium' || view === 'bio') {
    return HOME_VIEW_PATH[view];
  }
  return null;
}
