import { ChevronLeft, ChevronRight, ImageOff, Pause, Play, ShieldCheck } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { LOGIN_SLIDES } from '../loginSlides';
import { useParentHeroCarousel } from './ParentHeroCarousel';
import './parent-forecast-hero.css';

const SLIDES = [
  {
    label: 'Dự báo sức khỏe trẻ em',
    title: 'Hiểu thời tiết, chăm\u00a0sóc trẻ chủ động hơn.',
    description: 'Tham khảo các nhóm bệnh cần lưu ý theo độ tuổi, giới tính và điều kiện thời tiết tại khu vực bạn chọn.',
    image: { ...LOGIN_SLIDES[1], src: '/assets/parent/home-family.webp', position: '50% 13%' },
  },
  {
    label: 'Theo dõi bối cảnh thời tiết',
    title: 'Hiểu thêm vai trò của nhiệt độ và độ ẩm.',
    description: 'Xem bối cảnh thời tiết để hiểu vì sao một số nhóm bệnh được xếp hạng cao hơn trong kết quả dự báo.',
    image: { src: '/assets/parent/forecast-weather.jpg', alt: 'Minh họa giọt mưa trên cửa kính và lá xanh ngoài vườn.', width: 1200, height: 675, position: '50% 50%' },
  },
  {
    label: 'Chủ động bảo vệ trẻ',
    title: 'Theo dõi xu hướng để chuẩn bị chăm\u00a0sóc phù hợp.',
    description: 'Kết hợp thông tin độ tuổi, giới tính và thời tiết để tham khảo các nhóm bệnh nên chú ý.',
    image: { ...LOGIN_SLIDES[0], position: '50% 48%' },
  },
] as const;

function ForecastHeroLayout({ copy, media, children }: { copy: ReactNode; media: ReactNode; children?: ReactNode }) {
  return <div className="modern-container parent-forecast-hero-inner">
    <div className="parent-forecast-hero-copy">
      {copy}
      <p className="parent-forecast-hero-note">
        <ShieldCheck size={18} aria-hidden="true" />
        <span>Kết quả chỉ mang tính tham khảo, không thay thế chẩn đoán hoặc tư vấn y tế.</span>
      </p>
    </div>
    <div className="parent-forecast-hero-media">
      <div className="parent-forecast-hero-frame">{media}</div>
    </div>
    {children}
  </div>;
}

export function ParentResultHero({ title, rank }: { title: string; rank: number }) {
  const heading = useId();
  const [imageFailed, setImageFailed] = useState(false);
  const { image } = SLIDES[0];

  return <section className="parent-forecast-hero parent-forecast-hero--result" aria-labelledby={heading}>
    <ForecastHeroLayout
      copy={<>
        <p className="parent-forecast-hero-label">Kết quả dự báo</p>
        <h1 id={heading}>{title}</h1>
        <p className="parent-forecast-hero-description">Kết quả tham khảo theo độ tuổi, giới tính của trẻ và bối cảnh thời tiết.</p>
        <p className="parent-forecast-hero-rank">Xếp hạng <strong>#{rank}</strong> trong kết quả đã lưu</p>
      </>}
      media={imageFailed
        ? <p className="parent-forecast-hero-fallback"><ImageOff size={22} aria-hidden="true" />Không tải được ảnh minh họa.</p>
        : <img src={image.src} alt="Ảnh minh họa mẹ và con trong phòng khách." width={image.width} height={image.height}
            style={{ objectPosition: image.position }} decoding="async" onError={() => setImageFailed(true)} />}
    />
  </section>;
}

export function ParentForecastHero() {
  const carousel = useParentHeroCarousel(SLIDES.length);
  const activeIndex = Math.max(0, carousel.displayed);

  return (
    <section className="parent-forecast-hero" aria-label="Giới thiệu dự báo sức khỏe trẻ em"
      aria-roledescription="trình chiếu"
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') carousel.setHovered(true); }}
      onPointerLeave={(event) => { if (event.pointerType === 'mouse') carousel.setHovered(false); }}
      onFocusCapture={() => carousel.setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) carousel.setFocused(false);
      }}>
      <ForecastHeroLayout
        copy={<div className="parent-forecast-hero-headlines">
            {SLIDES.map((slide, index) => (
              <div key={slide.label} className="parent-forecast-hero-headline" aria-hidden={index !== activeIndex}>
                <p className="parent-forecast-hero-label">{slide.label}</p>
                <h1>{slide.title}</h1>
                <p className="parent-forecast-hero-description">{slide.description}</p>
              </div>
            ))}
          </div>}
        media={<>
            {carousel.displayed < 0 && (
              <p className="parent-forecast-hero-fallback" role="status">
                <ImageOff size={22} aria-hidden="true" />
                {carousel.failed.size === SLIDES.length ? 'Không tải được ảnh minh họa.' : 'Đang tải ảnh minh họa…'}
              </p>
            )}
            {SLIDES.map(({ image }, index) => !carousel.failed.has(index) && (
              <img key={image.src} src={image.src} alt={image.alt} width={image.width} height={image.height}
                aria-hidden={index !== carousel.displayed} style={{ objectPosition: image.position }}
                decoding="async" {...{ fetchpriority: index === 0 ? 'high' : 'low' }}
                onLoad={() => carousel.imageLoaded(index)} onError={() => carousel.imageFailed(index)} />
            ))}
        </>}>
        <div className="parent-forecast-hero-controls" role="group" aria-label="Điều khiển trình chiếu">
          <button type="button" aria-label="Slide trước" disabled={carousel.ready.length < 2} onClick={() => carousel.step(-1)}>
            <ChevronLeft size={19} aria-hidden="true" />
          </button>
          {SLIDES.map((slide, index) => (
            <button key={slide.label} type="button" className="parent-forecast-hero-dot"
              aria-label={`Slide ${index + 1}: ${slide.label}`} aria-current={activeIndex === index ? 'true' : undefined}
              disabled={!carousel.ready.includes(index)} onClick={() => carousel.select(index)}><span /></button>
          ))}
          <button type="button" aria-label="Slide sau" disabled={carousel.ready.length < 2} onClick={() => carousel.step(1)}>
            <ChevronRight size={19} aria-hidden="true" />
          </button>
          <button type="button" className="parent-forecast-hero-playback" disabled={carousel.reduced || carousel.ready.length < 2}
            aria-label={carousel.reduced ? 'Tự động chuyển slide đã tắt theo cài đặt giảm chuyển động'
              : carousel.paused ? 'Tiếp tục trình chiếu' : 'Tạm dừng trình chiếu'} onClick={carousel.togglePause}>
            {carousel.paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
          </button>
        </div>

        <span className="sr-only" aria-live={carousel.canRotate ? 'off' : 'polite'} aria-atomic="true">
          {`Slide ${activeIndex + 1} trên ${SLIDES.length}. ${SLIDES[activeIndex].title}`}
        </span>
      </ForecastHeroLayout>
    </section>
  );
}
