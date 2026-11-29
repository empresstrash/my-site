import { HOME_TABS, type HomeView } from './views';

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
