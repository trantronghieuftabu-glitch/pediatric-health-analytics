import { ShieldCheck } from 'lucide-react';
import { useVietnameseT } from './parentUiContext';

/** Shared presentation only; no navigation, inference or snapshot side effects. */
export function ParentFooter({ showSnapshotNotice = false }: { showSnapshotNotice?: boolean }) {
  const t = useVietnameseT();
  return <footer className="modern-parent-footer">
    <div className="modern-footer-note">
      <ShieldCheck size={18} aria-hidden />
      <div>
        <p>Thông tin chỉ mang tính tham khảo. {t('parent.note.body')}</p>
        {showSnapshotNotice && <p className="modern-footer-expiry">Dữ liệu tạm tự hết hạn sau 30 phút.</p>}
      </div>
    </div>
    <span>Theo dõi sức khỏe trẻ em</span>
  </footer>;
}
