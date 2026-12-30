# Hướng dẫn sử dụng hệ thống Graduation

Hệ thống gồm hai phân khu: **Khu vực Quản trị & Phân tích** (`/login`) dành cho Quản trị viên (Admin) và Nhân viên (Staff), và **Cổng Phụ huynh** (`/phu-huynh`) mở công khai không cần đăng nhập.

---

## 1. Đăng nhập và phân quyền

- Truy cập `http://127.0.0.1:5173/login`, nhập tên đăng nhập và mật khẩu.
- Thanh trên cùng cho phép chuyển nhanh ngôn ngữ **Tiếng Việt / English (VI/EN)** và giao diện **Sáng (Healthcare Light) / Tối (Midnight Intelligence)**.
- **Quản trị viên (`admin`)**: Có toàn quyền truy cập tất cả màn hình phân tích, AI, nhập dữ liệu, báo cáo, quản lý tài liệu y khoa và mục **Phân quyền** (tạo/khóa tài khoản, cấp quyền chi tiết theo từng tính năng cho Nhân viên).
- **Nhân viên (`staff`)**: Chỉ thấy và truy cập đúng các mục đã được Admin cấp quyền; truy cập trực tiếp URL ngoài phạm vi quyền sẽ bị chặn an toàn.
- Bảo mật phiên: Hỗ trợ xem phiên đăng nhập cá nhân, đổi mật khẩu (tự thu hồi phiên cũ) và giới hạn số lần đăng nhập sai.

---

## 2. Tổng quan (Dashboard)

- Hiển thị 4 thẻ KPI chính: **Tổng bản ghi**, **Số kỳ dữ liệu**, **Nhóm bệnh** và **Kết quả dự báo hiện hành**.
- Thanh công cụ cho phép chọn **Top nhóm bệnh** (`5 / 8 / 10`), **Đặt lại mặc định**, **Làm mới số liệu**, **Báo biểu tổng hợp (PDF)** và kích hoạt **Chạy dự báo**.
- 3 biểu đồ trực quan:
  - **Lượt bệnh viện theo kỳ** (biểu đồ đường / miền, tự ngắt nét tại tháng thiếu dữ liệu).
  - **Top nhóm bệnh** (thanh ngang / biểu đồ tròn Donut).
  - **Lượt bệnh viện theo năm** (phân biệt màu giữa năm đủ 12 tháng và năm chưa đủ 12 tháng).
- Khối **Toàn bộ số liệu** cho phép tìm kiếm, sắp xếp, phân trang, xuất CSV/PDF toàn bộ danh sách nhóm bệnh; bên dưới là **Kết quả dự đoán đã lưu**.

---

## 3. Phân tích nhóm bệnh (6 màn hình)

Truy cập qua nhóm menu **Phân tích nhóm bệnh**:
1. **Phân tích theo mùa**: Gồm 3 tab *Tổng quan* (tỷ trọng Mùa khô/Mùa mưa, phân bố nhóm tuổi theo mùa), *Nhóm bệnh* (Thanh xếp hạng, Donut, Treemap, **Packed Bubble**, So sánh mùa, Lollipop) và *Theo thời gian* (Đường theo năm, **Heatmap 12 tháng**, Cùng tháng qua các năm).
2. **Phân tích độ tuổi**: Lọc theo kỳ và khoảng tháng tuổi (`min` – `max`), phân bố 5 nhóm tuổi nhi khoa.
3. **Nhóm bệnh theo tháng**: Chọn 1 tháng cụ thể để xem cơ cấu tỷ trọng và biến động so với tháng liền trước.
4. **Phân tích giới tính**: So sánh phân bố Nam / Nữ / Khác theo kỳ, năm hoặc nhóm bệnh.
5. **Xu hướng nhóm bệnh**: Gồm 2 tab *Xu hướng theo kỳ* (so sánh nhiều nhóm bệnh, chế độ Small Multiples) và *Cùng tháng qua các năm*.
6. **Khu vực**: Phân tích phân bố lượt khám theo Miền (Bắc / Trung / Nam), Tỉnh/Thành phố, Quận/Huyện và Phường/Xã.

*Mẹo:* Mọi biểu đồ đều có nút chuyển kiểu hiển thị, phóng to toàn màn hình và xuất **PDF / PNG**; khối **Toàn bộ số liệu** ở dưới mỗi màn hỗ trợ bấm **Xem phân tích** trên từng dòng để mở popup chi tiết.

---

## 4. Phân tích bệnh cụ thể theo mã ICD (6 màn hình)

Truy cập qua nhóm menu **Phân tích bệnh cụ thể (ICD)** (6 màn hình tương ứng: *Theo mùa*, *Theo độ tuổi*, *Theo tháng*, *Theo giới tính*, *Xu hướng*, *Theo khu vực*):
- Cho phép lọc tạm tối đa 5 mã ICD cụ thể trong phiên làm việc để đối chiếu trực tiếp hoặc để trống để xem tổng quan toàn bộ danh mục ICD.
- Hiển thị đầy đủ mã ICD, tên tiếng Việt/tiếng Anh, biểu đồ so sánh và bảng tra cứu `Toàn bộ số liệu`.

---

## 5. Nhập dữ liệu (`Nhập dữ liệu`)

Hỗ trợ nhập dữ liệu chuẩn Excel (`.xlsx`) theo 4 tab:
1. **Dữ liệu bệnh viện** (`DS-BenhNhan`): Sử dụng số tháng tuổi (`month_age`), mã ICD, ngày khám, giới tính và địa phương. Luôn hiển thị bước **Xem trước (Preview)** kiểm tra số dòng hợp lệ/lỗi trước khi xác nhận ghi vào SQL Server.
2. **Danh mục mã bệnh** (`DS-MaBenh`): Quản lý bảng ánh xạ mã ICD-10 sang tên bệnh và nhóm bệnh.
3. **Hướng dẫn phụ huynh** (`HuongDan-PhuHuynh`): Quản lý nội dung triệu chứng, dấu hiệu cần đi khám và cách phòng bệnh.
4. **Phân miền địa phương** (`DS-TinhThanh-Mien`): Quản lý danh mục 63 tỉnh/thành theo 3 miền Bắc/Trung/Nam và bí danh tên tỉnh.

*Lưu ý:* Sau khi cập nhật dữ liệu bệnh viện mới, phiên bản dữ liệu (`dataset_versions`) tăng lên và kết quả Forecast cũ tự động chuyển sang trạng thái **cần cập nhật**.

---

## 6. Dự báo số ca bệnh (`Forecast AI — Extra Trees`)

- Hiển thị kỳ dữ liệu mới nhất, kỳ dự báo kế tiếp (tự động dự báo đúng **1 tháng tiếp theo**) và trạng thái đồng bộ dữ liệu.
- Nhấn **Chạy dự báo** để mô hình **Extra Trees** tính dự báo theo từng cặp `(Nhóm bệnh × Nhóm tuổi)` và lưu snapshot gắn với phiên bản dữ liệu hiện tại.
- Cung cấp biểu đồ **So sánh dự đoán** (kỳ trước vs dự báo), bảng phân loại xu hướng & mức độ cảnh báo, danh sách nhóm chưa có trong tập huấn luyện và phần **Đánh giá theo số liệu thực tế** (khi kỳ đã dự báo có dữ liệu thực tế mới).

---

## 7. AI thời tiết và giải thích SHAP (`Weather AI Count V2`)

- Chọn **Nhóm tuổi**, **Giới tính**, **Ngày tham chiếu**, **Chế độ dự đoán** (toàn bộ 221 nhóm bệnh hoặc lọc nhóm) và **Nguồn thời tiết** (trực tuyến qua Open-Meteo theo Tỉnh/Tọa độ, hoặc nhập thủ công 7 ngày thời tiết).
- Nhấn **Dự đoán** để mô hình **LightGBM Poisson Count V2** tính số lượt dự kiến trong 14 ngày tới và xếp hạng nhóm bệnh đáng lưu ý.
- Chọn một nhóm bệnh trong bảng để xem biểu đồ **12 yếu tố ảnh hưởng (TreeSHAP trên log-count)** — thanh màu xanh/hồng thể hiện yếu tố đẩy tăng hoặc giảm mức dự kiến.
- Nhấn **Báo biểu tổng hợp** để xuất PDF giữ đầy đủ thông tin đầu vào của đúng lần chạy dự đoán vừa thực hiện.

---

## 8. Báo cáo và xuất CSV, PDF, PNG, ZIP nhiều PDF

- Vào mục **Báo cáo**, chọn loại báo cáo (Tổng quan, Theo mùa, Theo nhóm bệnh, Tháng/năm, Nhóm tháng tuổi, **Dự báo số ca**...), khoảng thời gian và định dạng (**CSV / PDF**).
- Nhấn **Tải lại** để xem trước bảng số liệu và biểu đồ; nhấn **Tải biểu đồ** để lưu ảnh PNG chất lượng cao.
- **Cơ chế xuất PDF nhiều phần (ZIP)**:
  - Mỗi tệp PDF được giới hạn an toàn tối đa **1.000 dòng / 12.000 ô**.
  - Khi chọn **Tất cả dòng phù hợp** và dữ liệu vượt giới hạn, hệ thống tự động chia tuần tự thành nhiều tệp PDF (ghi rõ `Phần 1/N`, phạm vi dòng trên tổng số dòng phù hợp), cho phép **Xem trước Phần 1** và tải trọn bộ dưới dạng **1 tệp ZIP** không bị cắt sót dữ liệu.
  - Có thể chọn **Chọn số dòng đầu tiên** nếu chỉ cần xuất nhanh một tệp PDF.

---

## 9. Quản lý tài liệu y khoa

Gồm 3 màn hình hỗ trợ quản trị tri thức y khoa tham khảo:
- **Nhóm bệnh cho phụ huynh**: Bật/tắt hiển thị từng nhóm bệnh trong 221 nhóm bệnh của Count V2 trên Cổng Phụ huynh và cấu hình số lượng nhóm hiển thị tối đa.
- **Tài liệu y khoa**: Quản lý chủ đề bệnh – yếu tố thời tiết, tra cứu nguồn tham khảo chuẩn (WHO, PubMed), xem popup **Tài liệu đã liên kết** (xuất PDF đầy đủ cột *Nguồn* và *Đối với phụ huynh*).
- **Tài liệu tham khảo theo nhóm bệnh**: Quản trị thư viện đường dẫn uy tín hiển thị công khai trên Cổng Phụ huynh.

---

## 10. Thông báo (`Notifications`)

- Biểu tượng chuông trên thanh tiêu đề hiển thị số thông báo chưa đọc (khi hoàn tất **Nhập dữ liệu**, **Chạy dự báo**, hoặc khi tài khoản được thay đổi **Phân quyền**).
- Hỗ trợ xem danh sách, tìm kiếm, đánh dấu đã đọc từng mục hoặc đánh dấu đã đọc tất cả và mở nhanh tới trang liên quan.

---

## 11. Cổng Phụ huynh (`/phu-huynh`)

Mở công khai tại `http://127.0.0.1:5173/phu-huynh`, gồm 3 trang chính:
- **Trang chủ (`/phu-huynh`)**: Giới thiệu chức năng tra cứu bệnh nhi theo thời tiết và triệu chứng.
- **Dự báo theo thời tiết (`/phu-huynh/du-bao`)**: Phụ huynh chọn độ tuổi, giới tính, tỉnh/thành phố và nhấn **Xem kết quả** để nhận danh sách các nhóm bệnh cần lưu ý trong 14 ngày tới cùng thời tiết hiện tại. Nhấn vào từng nhóm bệnh để mở trang giải thích chi tiết (`/phu-huynh/giai-thich/...`), hỗ trợ chuyển đổi **Dạng thẻ** và **Biểu đồ SHAP** trực quan, kèm khuyến cáo phòng ngừa và tài liệu tham khảo uy tín.
- **Tra cứu triệu chứng (`/phu-huynh/trieu-chung`)**: Nhập từ khóa triệu chứng (ví dụ: `"ho, sốt"`) để tra cứu nhanh dấu hiệu thường gặp, dấu hiệu cảnh báo cần đi khám ngay và biện pháp phòng bệnh.
