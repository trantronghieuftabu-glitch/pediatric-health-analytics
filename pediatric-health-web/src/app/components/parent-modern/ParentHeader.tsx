import './parent-pages.css';

export const PARENT_LINKS = {
  home: '/phu-huynh',
  forecast: '/phu-huynh/du-bao',
  symptoms: '/phu-huynh/trieu-chung',
};

export const PARENT_PAGES = [
  { id: 'home', label: 'Home' },
  { id: 'forecast', label: 'Dự báo' },
  { id: 'symptoms', label: 'Triệu chứng' },
] as const;

export function ParentBrand() {
  return (
    <a href={PARENT_LINKS.home} className="parent-site-brand">
      <svg width="48" height="48" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M24 41C20 38 5 28 5 17a10 10 0 0 1 19-5 10 10 0 0 1 19 5c0 11-15 21-19 24Z"
          stroke="currentColor" strokeWidth="2.7" strokeLinejoin="round" />
        <circle cx="20" cy="18.5" r="4.1" fill="currentColor" />
        <circle cx="29" cy="23" r="3.2" fill="currentColor" />
        <path d="M13.5 28.5c1.1-4.9 6.2-6.3 10.8-1.1 3.3 3.8 6.5 3.2 9.5.8-1.6 3.7-5.8 7.2-9.8 10.3-4.5-3.2-8.4-6.2-10.5-10Z" fill="currentColor" />
      </svg>
      <span><strong>Sức Khỏe Trẻ Em</strong><small>Hệ thống hỗ trợ thông tin sức khỏe nhi khoa</small></span>
    </a>
  );
}

export function ParentHeader({ current }: { current: keyof typeof PARENT_LINKS }) {
  return (
    <header className="parent-site-header">
      <div className="modern-container parent-site-header-inner">
        <ParentBrand />
        <nav aria-label="Phụ huynh" className="parent-site-nav">
          {PARENT_PAGES.map(({ id, label }) => (
            <a key={id} href={PARENT_LINKS[id]} aria-current={current === id ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
