import { ShieldCheck } from 'lucide-react';
import { ParentBrand, PARENT_LINKS, PARENT_PAGES } from './ParentHeader';

/** Shared presentation only; no navigation, inference or snapshot side effects. */
export function ParentFooter({ showSnapshotNotice = false }: { showSnapshotNotice?: boolean }) {
  return (
    <footer className="parent-site-footer">
      <svg className="parent-site-footer-wave" viewBox="0 0 1440 22" height="22" preserveAspectRatio="none"
        aria-hidden="true" focusable="false">
        <path fill="var(--parent-site-soft)" d="M0 13C170 4 318 1 488 8S742 20 903 11 1236 0 1440 7V22H0Z" />
        <path fill="var(--parent-site-footer)" d="M0 18C165 10 318 7 488 13S742 24 903 16 1233 6 1440 13V22H0Z" />
      </svg>
      <div className="parent-site-footer-body">
        <div className="modern-container parent-site-footer-inner">
          <ParentBrand />
          <nav aria-label="Liên kết cuối trang" className="parent-site-footer-links">
            <h2>Điều hướng</h2>
            <div className="parent-site-footer-link-row">
              {PARENT_PAGES.map(({ id, label }) => <a key={id} href={PARENT_LINKS[id]}>{label}</a>)}
            </div>
          </nav>
          <div className="parent-site-footer-note">
            <h2><ShieldCheck size={16} aria-hidden /> Lưu ý</h2>
            <p>Thông tin chỉ mang tính tham khảo, không thay thế chẩn đoán và tư vấn của bác sĩ hoặc nhân viên y tế.</p>
            {showSnapshotNotice && <p>Dữ liệu tạm tự hết hạn sau 30 phút.</p>}
          </div>
        </div>
      </div>
    </footer>
  );
}
