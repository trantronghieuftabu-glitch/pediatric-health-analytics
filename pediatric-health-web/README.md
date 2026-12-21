# Sức Khỏe Trẻ Em — frontend Graduation

Frontend chính thức duy nhất: `pediatric-health-web/`. Toàn bộ runtime Admin/Login được xây dựng mới trong `src/management/` từ Backend contracts và ảnh thiết kế Eureka. Parent cùng 78 file/dependency được bảo vệ giữ nguyên.

## Chạy local

```powershell
cd pediatric-health-web
npm.cmd ci
npm.cmd run dev
```

Mở http://127.0.0.1:5173/. Vite dùng strict port 5173; `/api` proxy tới http://127.0.0.1:8000. Backend được khởi động riêng theo hướng dẫn repository. Frontend không chạy migration, bật flags hoặc thay eligibility. Dừng đúng terminal của mình bằng Ctrl+C.

- Admin/Login: `/`.
- Parent: `/phu-huynh`, alias `/parents`, `/phu-huynh-cu`; Explanation mở từ snapshot của kết quả Parent.
- Forecast: `/?section=forecast`.
- Weather AI Count V2: `/?section=weather-risk`; các URL preview cũ chuyển tới cùng màn hình, không có màn Preview riêng hoặc V3 fallback.
- Nhóm bệnh cho phụ huynh: `/?section=parent-disease-eligibility`; giữ các alias cũ.
- Tài khoản & phân quyền: `/?section=settings&settingsTab=users`, tuân theo quyền Backend.
- Tài khoản, thông báo, cài đặt và đăng xuất nằm trên header.

Chỉ có hai AI: Forecast và Weather AI Count V2. Forecast hiển thị kỳ lịch sử Backend cung cấp, không mặc định được cập nhật tới hôm nay. Count V2 là số lượt bệnh viện H14, không phải xác suất mắc bệnh cá nhân; SHAP giải thích trên log-count. Nếu server chưa cho phép Count, UI hiển thị lỗi thật và không tự bật flag.

## Cấu trúc hiện hành

- `management/network`, `state`, `security`: HTTP gateway, async ownership, VI/EN, xác thực và quyền.
- `management/application`, `interface`: route registry, Login/shell integration, controls, tables, dialogs, charts và CSS scoped.
- `management/dashboard`, `analytics`: Dashboard và sáu trang phân tích.
- `management/forecasting`, `weather`: Forecast và Count V2.
- `management/governance`, `knowledge`: eligibility, tài khoản/phân quyền, topic và tài liệu.
- `management/importing`, `reporting`, `personal`: workbook, báo cáo, profile/session, thông báo và tùy chọn.
- `management/verification`: tests cô lập; fixtures không nằm trong production import graph.
- `src/admin/app/AdminApplication.tsx`: adapter duy nhất để giữ nguyên import của App thuộc phạm vi Parent đã khóa; không chứa implementation Admin cũ.

Các file bootstrap, styles, API helpers và i18n thuộc Parent giữ nguyên, kể cả những exports hoặc tên lịch sử bên trong. Admin mới có implementation riêng. Không đổi cấu hình tiêu chuẩn chỉ để tạo khác biệt cú pháp.

## Kiểm thử

```powershell
npm.cmd test -- --maxWorkers=1
npm.cmd run typecheck
npm.cmd run build
```

Build nằm ở `dist/`. Production hosting cần SPA fallback và `/api` cùng origin; không có review server hoặc frontend production khác. Tests dùng API mocks cô lập, không chứng minh đã chạy mutation trên Backend thật. Reports xuất CSV UTF-8 và HTML để in, không giả lập PDF/XLSX/DOCX native. Mọi thao tác ghi cần xác nhận và quyền Backend.

## Nguồn gốc và nghiệm thu

Ảnh Login mới ở `public/images/management/consultation.png`, được tạo riêng bằng công cụ image generation tích hợp; prompt lưu trong metadata ảnh. Đây là hình minh họa, không phải hồ sơ bệnh nhân. Be Vietnam Pro và các asset Parent dùng chung giữ nguyên license/provenance.

Giữ ghi nhận nguồn gốc lịch sử: legacy UI ban đầu có nguồn Figma https://www.figma.com/design/sMHLlc2sqPaUF5d6tZHbYj/H%E1%BB%87-th%E1%BB%91ng-ph%C3%A2n-t%C3%ADch-d%E1%BB%AF-li%E1%BB%87u. Các báo cáo cũ trong `docs/` là bằng chứng lịch sử, không phải kiến trúc hoặc số test hiện hành.

Visual chưa được nghiệm thu: công cụ Computer Use đã dừng vì không xác định được URL Chrome đủ tin cậy. Không tuyên bố giao diện khớp Eureka 100%. Test/build không thay thế nghiệm thu browser hoặc kiểm chứng Backend thật.
