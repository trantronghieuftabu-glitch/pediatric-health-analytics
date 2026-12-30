import { ArrowRight } from 'lucide-react';
import { ParentFooter } from './ParentFooter';
import { ParentHeader, PARENT_LINKS } from './ParentHeader';
import { useParentDocument } from './parentUiContext';
import './parent-modern.css';

export default function ParentHome() {
  useParentDocument();

  return (
    <div className="parent-modern parent-home-page" data-testid="parent-home">
      <a className="modern-skip-link" href="#parent-home-main">Chuyển đến nội dung chính</a>
      <ParentHeader current="home" />
      <main id="parent-home-main" tabIndex={-1}>
        <section className="parent-home-hero" aria-labelledby="parent-home-title">
          <div className="parent-home-copy">
            <p className="parent-home-badge">Đồng hành cùng cha mẹ</p>
            <h1 id="parent-home-title">
              Chủ động <span className="parent-home-title-unit">theo dõi</span>{' '}
              <span className="parent-home-title-accent">sức khỏe của con</span> mỗi ngày
            </h1>
            <p className="parent-home-intro">Khám phá dự báo theo nhóm bệnh và tra cứu triệu chứng để chăm sóc con chủ động, kịp thời.</p>
            <div className="parent-home-actions">
              <a className="parent-action" href={PARENT_LINKS.forecast}>
                Xem dự báo ngay <ArrowRight size={18} aria-hidden />
              </a>
              <a className="parent-action parent-action-secondary" href={PARENT_LINKS.symptoms}>
                Tra cứu triệu chứng <ArrowRight size={18} aria-hidden />
              </a>
            </div>
          </div>
          <div className="parent-home-visual">
            <img className="parent-home-photo" src="/assets/parent/home-family.webp"
              alt="Ảnh minh họa mẹ và con trò chuyện trên ghế sofa" width={960} height={1200} decoding="async" />
          </div>
        </section>

        <div className="modern-container parent-home-features">
          <section className="parent-home-feature" aria-labelledby="parent-forecast-feature">
            <div className="parent-home-feature-copy">
              <p className="parent-home-feature-label">Theo dõi sức khỏe</p>
              <h2 id="parent-forecast-feature">Biết nhóm bệnh nào cần chú ý</h2>
              <p>Xem dự báo các nhóm bệnh cần lưu ý theo khu vực, độ tuổi và thời tiết để chủ động phòng ngừa cho con.</p>
              <a href={PARENT_LINKS.forecast}>Khám phá dự báo <ArrowRight size={18} aria-hidden /></a>
            </div>
            <img className="parent-home-feature-media" src="/assets/parent/home-microorganisms.jpg"
              alt="Ảnh minh họa vi sinh vật dưới góc nhìn hiển vi" width={1200} height={800} loading="lazy" decoding="async" />
          </section>
          <section className="parent-home-feature parent-home-feature-reversed" aria-labelledby="parent-symptoms-feature">
            <div className="parent-home-feature-copy">
              <p className="parent-home-feature-label">Tra cứu dễ dàng</p>
              <h2 id="parent-symptoms-feature">Khi con có những dấu hiệu bất thường</h2>
              <p>Tra cứu triệu chứng thường gặp, dấu hiệu cần đi khám và cách phòng bệnh.</p>
              <a href={PARENT_LINKS.symptoms}>Tìm hiểu triệu chứng <ArrowRight size={18} aria-hidden /></a>
            </div>
            <img className="parent-home-feature-media" src="/assets/parent/home-care.jpg"
              alt="Gấu bông, hộp khăn giấy và nhiệt kế" width={1200} height={800} loading="lazy" decoding="async" />
          </section>
        </div>
      </main>
      <ParentFooter />
    </div>
  );
}
