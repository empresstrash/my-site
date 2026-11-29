'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import SpaceTwinkles, { TwinkleRule } from '../components/SpaceTwinkles';
import BioPage from '../bio/BioView';
import DamselsLanding from '../damsels/DamselsLanding';
import FullMoonPage from '../full-moon/FullMoonView';
import GalleryStack from '../gallery/GalleryStack';
import { HOME_TABS, HOME_VIEW_PATH, viewFromLocation, type HomeView } from './views';

type SalonPost = {
  title: string;
  subtitle: string;
  slug: string;
  date: string;
  url: string;
  image: string;
};

type SalonArticle = SalonPost & { html: string };

const POST_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function SubscribePopup({ onClose }: { onClose: () => void }) {
  const [sent, setSent] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <div className="salon-pop" role="dialog" aria-modal="true" aria-labelledby="salon-pop-title">
      <button type="button" className="salon-pop-scrim" aria-label="Close subscribe" onClick={onClose} />
      <div className="salon-pop-card">
        <div className="salon-pop-bar">
          <p id="salon-pop-title">subscribe</p>
          <button type="button" className="salon-sub-btn" onClick={onClose}>close</button>
        </div>
        {sent ? (
          <p className="salon-pop-blurb">Check your inbox to confirm.</p>
        ) : (
          <form
            className="salon-pop-form"
            action="https://empresstrash.substack.com/api/v1/free?nojs=true"
            method="post"
            target="salon-subscribe"
            onSubmit={() => setSent(true)}
          >
            <h2>Salon de l&apos;Empress</h2>
            <p className="salon-pop-blurb">
              Empress&apos;s journal and guide to art on and off the blockchain, celebrating creativity in all its wild, unfiltered forms.
            </p>
            <div className="salon-pop-row">
              <input type="email" name="email" required placeholder="Type your email..." aria-label="Email" autoComplete="email" />
              <button type="submit" className="salon-sub-btn">subscribe</button>
            </div>
            <input type="hidden" name="first_url" value="https://empresstrash.substack.com/" />
            <p className="salon-pop-legal">
              By subscribing you agree to{' '}
              <a href="https://empresstrash.substack.com/tos" target="_blank" rel="noopener noreferrer">
                Substack&apos;s Terms of Use
              </a>
              ,{' '}
              <a href="https://empresstrash.substack.com/privacy" target="_blank" rel="noopener noreferrer">
                our Privacy Policy
              </a>{' '}
              and{' '}
              <a href="https://substack.com/ccpa#personal-data-collected" target="_blank" rel="noopener noreferrer">
                our Information collection notice
              </a>
              .
            </p>
          </form>
        )}
        <iframe name="salon-subscribe" title="Subscribe result" hidden />
      </div>
    </div>,
    document.body,
  );
}

function plainBio(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bmerch:\s*/gi, '')
    .replace(/@\w+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function BioCard() {
  const [xProfile, setXProfile] = useState<{ name: string; bio: string } | null>(null);
  const [avatarOk, setAvatarOk] = useState(true);

  useEffect(() => {
    fetch('/api/x')
      .then((response) => response.json())
      .then((data: { name?: string; bio?: string }) => {
        setXProfile({
          name: data.name || 'Empress Trash',
          bio: plainBio(data.bio || ''),
        });
      })
      .catch(() => {});
  }, []);

  return (
    <Link href="/bio" className="menu-glass-panel salon-bio">
      {avatarOk ? (
        <img src="/api/x/avatar" alt="" referrerPolicy="no-referrer" onError={() => setAvatarOk(false)} />
      ) : null}
      <div>
        <h2>{xProfile?.name || 'Empress Trash'}</h2>
        {xProfile?.bio ? <p>{xProfile.bio}</p> : null}
      </div>
    </Link>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = viewFromLocation(pathname, searchParams.get('embed'));
  const requestedPost = searchParams.get('post');
  const postSlug = requestedPost && POST_SLUG.test(requestedPost) ? requestedPost : null;
  const salonScroll = useRef<HTMLDivElement>(null);
  const [visitedGallery, setVisitedGallery] = useState(view === 'gallery');
  const [visitedFullMoon, setVisitedFullMoon] = useState(view === 'full-moon');
  const [visitedDamsels, setVisitedDamsels] = useState(view === 'damsels');
  const [visitedSubstack, setVisitedSubstack] = useState(view === 'substack');
  const [visitedEmporium, setVisitedEmporium] = useState(view === 'emporium');
  const [visitedBio, setVisitedBio] = useState(view === 'bio');
  if (view === 'gallery' && !visitedGallery) setVisitedGallery(true);
  if (view === 'full-moon' && !visitedFullMoon) setVisitedFullMoon(true);
  if (view === 'damsels' && !visitedDamsels) setVisitedDamsels(true);
  if (view === 'substack' && !visitedSubstack) setVisitedSubstack(true);
  if (view === 'emporium' && !visitedEmporium) setVisitedEmporium(true);
  if (view === 'bio' && !visitedBio) setVisitedBio(true);
  const [posts, setPosts] = useState<SalonPost[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [article, setArticle] = useState<SalonArticle | null>(null);
  const [articleFailed, setArticleFailed] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(true);

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, []);

  useLayoutEffect(() => {
    document.body.dataset.homeView = view;
    document.body.classList.add('gallery-wide');
    window.dispatchEvent(new CustomEvent('home-menu'));
    return () => {
      delete document.body.dataset.homeView;
      document.body.classList.remove('gallery-wide');
      window.dispatchEvent(new CustomEvent('home-menu'));
    };
  }, [view]);

  useEffect(() => {
    if (!visitedSubstack) return;
    let cancelled = false;
    fetch('/api/salon')
      .then((response) => {
        if (!response.ok) throw new Error('salon');
        return response.json() as Promise<{ posts?: SalonPost[] }>;
      })
      .then((payload) => {
        if (!cancelled) setPosts(Array.isArray(payload.posts) ? payload.posts : []);
      })
      .catch(() => {
        if (!cancelled) setListFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [visitedSubstack]);

  useEffect(() => {
    if (!postSlug) return;
    let cancelled = false;
    setArticle(null);
    setArticleFailed(false);
    fetch(`/api/salon/${postSlug}`)
      .then((response) => {
        if (!response.ok) throw new Error('post');
        return response.json() as Promise<SalonArticle>;
      })
      .then((payload) => {
        if (!cancelled) setArticle(payload);
      })
      .catch(() => {
        if (!cancelled) setArticleFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [postSlug]);

  useEffect(() => {
    salonScroll.current?.scrollTo({ top: 0 });
  }, [postSlug]);

  const tabHref = (id: HomeView) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('paragraph');
    params.delete('embed');
    if (id !== 'substack') params.delete('post');
    const query = params.toString();
    const path = HOME_VIEW_PATH[id];
    return query ? `${path}?${query}` : path;
  };

  const openPost = (slug: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('paragraph');
    params.delete('embed');
    params.set('post', slug);
    router.replace(`/substack?${params.toString()}`, { scroll: false });
  };

  const closePost = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('paragraph');
    params.delete('embed');
    params.delete('post');
    const query = params.toString();
    router.replace(query ? `/substack?${query}` : '/substack', { scroll: false });
  };

  return (
    <div className="home-embed">
      <nav className="home-embed-tabs" role="tablist" aria-label="homepage embeds">
        {HOME_TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tabHref(tab.id)}
            role="tab"
            aria-selected={view === tab.id}
            className={`home-embed-tab${view === tab.id ? ' is-on' : ''}`}
            scroll={false}
          >
            <span className="home-embed-tab-label">{tab.label}</span>
          </Link>
        ))}
      </nav>

      <div className="home-embed-stage">
        {visitedGallery && (
          <div className="home-embed-pane" role="tabpanel" hidden={view !== 'gallery'} aria-hidden={view !== 'gallery'}>
            <GalleryStack />
          </div>
        )}
        {visitedFullMoon && (
          <div className="home-embed-pane" role="tabpanel" hidden={view !== 'full-moon'} aria-hidden={view !== 'full-moon'}>
            <FullMoonPage />
          </div>
        )}
        {visitedDamsels && (
          <div className="home-embed-pane" role="tabpanel" hidden={view !== 'damsels'} aria-hidden={view !== 'damsels'}>
            <DamselsLanding />
          </div>
        )}
        {visitedSubstack && (
        <div className="home-embed-pane" role="tabpanel" hidden={view !== 'substack'} aria-hidden={view !== 'substack'}>
          <div className="salon-pane">
            <SpaceTwinkles count={48} />
            <header className="salon-mast">
              <TwinkleRule />
              <h1>Salon de l&apos;Empress</h1>
              <div className="salon-mast-actions">
                <div className="salon-mast-side">
                  {postSlug ? (
                    <button type="button" className="salon-sub-btn" onClick={closePost}>
                      all posts
                    </button>
                  ) : null}
                </div>
                <button type="button" className="salon-sub-btn" onClick={() => setSubscribeOpen(true)}>
                  subscribe
                </button>
                <div className="salon-mast-side">
                  {postSlug ? (
                    <a
                      className="salon-sub-btn"
                      href={article?.url ?? `https://empresstrash.substack.com/p/${postSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      open on substack
                    </a>
                  ) : null}
                </div>
              </div>
            </header>

            <div className="salon-scroll" ref={salonScroll}>
            {postSlug ? (
              <div className="salon-read">
                {articleFailed ? (
                  <p className="salon-status">This post didn’t load.</p>
                ) : !article ? (
                  <p className="salon-status">Loading…</p>
                ) : (
                  <article className="salon-article">
                    <time dateTime={article.date}>{formatDate(article.date)}</time>
                    <h1>{article.title}</h1>
                    {article.subtitle ? <p className="salon-dek">{article.subtitle}</p> : null}
                    <div className="salon-body" dangerouslySetInnerHTML={{ __html: article.html }} />
                  </article>
                )}
              </div>
            ) : (
              <div className="salon-feed">
                {listFailed ? (
                  <p className="salon-status">
                    The posts didn’t load.{' '}
                    <a href="https://empresstrash.substack.com/" target="_blank" rel="noopener noreferrer">
                      Read them on Substack
                    </a>
                    .
                  </p>
                ) : posts === null ? (
                  <p className="salon-status">Loading…</p>
                ) : (
                  <ol className="salon-list">
                    {posts.map((post, index) => (
                      <li key={post.slug} className="menu-glass-panel">
                        <button type="button" onClick={() => openPost(post.slug)}>
                          {post.image ? (
                            <span className="salon-thumb-frame">
                              <img
                                className="salon-thumb"
                                src={post.image}
                                alt=""
                                loading={index < 2 ? "eager" : "lazy"}
                                decoding="async"
                                fetchPriority={index === 0 ? "high" : "low"}
                              />
                            </span>
                          ) : null}
                          <span className="salon-copy">
                            <time dateTime={post.date}>{formatDate(post.date)}</time>
                            <span className="salon-title">{post.title}</span>
                            {post.subtitle ? <span className="salon-meta">{post.subtitle}</span> : null}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                <BioCard />
              </div>
            )}
            </div>
          </div>
        </div>
        )}

        {visitedEmporium && (
          <div className="home-embed-pane" role="tabpanel" hidden={view !== 'emporium'} aria-hidden={view !== 'emporium'}>
            <iframe src="/frame/emporium" className="home-embed-frame" allow="fullscreen *" allowFullScreen title="Emporium shop" />
          </div>
        )}
        {visitedBio && (
          <div className="home-embed-pane home-embed-pane-scroll" role="tabpanel" hidden={view !== 'bio'} aria-hidden={view !== 'bio'}>
            <BioPage />
          </div>
        )}
      </div>

      {subscribeOpen ? <SubscribePopup onClose={() => setSubscribeOpen(false)} /> : null}
    </div>
  );
}

export function HomeFallback({ active = 'gallery' }: { active?: HomeView }) {
  return (
    <div className="home-embed">
      <nav className="home-embed-tabs" aria-hidden="true">
        {HOME_TABS.map((tab) => (
          <span key={tab.id} className={`home-embed-tab${tab.id === active ? ' is-on' : ''}`}>
            <span className="home-embed-tab-label">{tab.label}</span>
          </span>
        ))}
      </nav>
      <div className="home-embed-stage" />
    </div>
  );
}
