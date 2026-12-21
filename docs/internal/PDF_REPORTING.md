# Xuất báo biểu PDF

Graduation tạo PDF ngay trong trình duyệt. Mẫu in dùng chung có tên hệ thống, loại tài liệu, tiêu đề theo chức năng, ngày lập, nguồn dữ liệu và bộ lọc. Chọn A4 dọc hoặc ngang, tên đơn vị và khu vực chữ ký trong hộp thoại. Văn bản, chỉ số và bảng có thể tìm kiếm trong PDF. Bảng lặp tiêu đề khi sang trang, giữ cột định danh khi chia ngang và căn phải các cột số.

## Ba hình thức xuất

- **Báo biểu tổng hợp** gồm các chỉ số, biểu đồ và bảng có trong phạm vi đang xem. Có thể bỏ phần bảng để chỉ gửi kết quả tổng hợp.
- **Bảng số liệu** giữ thứ tự, bộ lọc và kết quả tìm kiếm của bảng. Chọn xuất đầy đủ, trang hiện tại hoặc số dòng đầu. Mỗi bảng ghi số dòng đã xuất trên tổng số dòng phù hợp.
- **Biểu đồ** cung cấp PDF khổ A4 hoặc ảnh PNG. PDF có phạm vi, đơn vị và bảng giá trị tùy chọn. Báo cáo SHAP mặc định kèm bảng chứa độ chính xác số đầy đủ.

## Vị trí đã rà soát

| Vị trí | Cách xuất |
| --- | --- |
| Tổng quan | Báo biểu tổng hợp từ chỉ số và biểu đồ đang hiển thị. Bảng hoặc biểu đồ có thể xuất riêng. Kết quả dự báo cần thêm quyền Dự báo. |
| Sáu màn phân tích nhóm bệnh | Báo biểu tổng hợp, PDF hoặc PNG của biểu đồ, PDF và CSV của bảng. Ma trận nhiệt dùng số liệu và màu của các ô đang xem. |
| Sáu màn phân tích bệnh cụ thể | Báo biểu tổng hợp, PDF hoặc PNG của biểu đồ, PDF và CSV bảng ICD. Biểu đồ mở rộng lấy đúng dạng và mã ICD đang xem. |
| Toàn bộ số liệu và phân tích chi tiết | PDF giữ nguyên tìm kiếm, bộ lọc và sắp xếp của API. Chọn toàn bộ, trang hiện tại hoặc số dòng giới hạn. Biểu đồ trong popup có thể xuất riêng. |
| Dự báo số ca bệnh | PDF kết quả đã lưu, chi tiết nhóm tuổi và báo biểu đánh giá riêng theo kỳ, gồm đồ thị so sánh, WAPE và độ chính xác. |
| AI thời tiết | PDF của xếp hạng, biểu đồ SHAP và bảng yếu tố. Phần giá trị của biểu đồ SHAP dùng trực tiếp số có dấu trên thang log số lượt khám kỳ vọng. |
| Chi tiết kết quả phụ huynh | PDF hoặc PNG của giải thích đã lưu. Bảng PDF giữ giá trị định lượng, chiều và đầu vào. Yếu tố kết hợp chưa có giá trị riêng chỉ xuất dưới dạng thông tin bảng. |
| Nhóm bệnh cho phụ huynh | PDF của danh mục và trạng thái hiển thị. Nhật ký và lý do nhập tự do nằm ngoài nội dung PDF. |
| Tài liệu y khoa | PDF danh sách chủ đề theo bộ lọc và tài liệu đã liên kết. Bảng trạng thái kỹ thuật và nguồn tìm kiếm chưa liên kết nằm ngoài nội dung PDF. |
| Tài liệu tham khảo theo nhóm bệnh | PDF danh sách liên kết của nhóm đã chọn, gồm tên, đơn vị phát hành, thứ tự và trạng thái hiển thị. |
| Báo cáo | Thêm PDF cho cả bảy mẫu tháng/năm, tháng tuổi, theo nhóm bệnh, nhóm nổi bật, tổng lượt theo năm, theo mùa và dự báo đã lưu. Các định dạng CSV, HTML, PNG và SVG hiện có vẫn hoạt động. |
| Nhập dữ liệu, hồ sơ cá nhân, tài khoản, phiên đăng nhập và thông báo | Giữ luồng xuất hiện có. Các màn này nằm ngoài phạm vi PDF. Tệp Excel nhập liệu vẫn là XLSX. |

## Mã nguồn

- [pdfTypes.ts](../../pediatric-health-web/src/management/reporting/pdfTypes.ts) định nghĩa hợp đồng dữ liệu và giới hạn.
- [pdfLabels.ts](../../pediatric-health-web/src/management/reporting/pdfLabels.ts) tập trung nhãn nguồn dữ liệu, tên in và định dạng số đầy đủ theo VI/EN.
- [pdfDocument.ts](../../pediatric-health-web/src/management/reporting/pdfDocument.ts) tạo trang, bảng, tiêu đề lặp, số trang và chữ ký bằng jsPDF và AutoTable. Phông Be Vietnam Pro được nạp từ tài nguyên cục bộ. Bộ kết xuất PDF được tải khi người dùng yêu cầu xem trước hoặc tải file.
- [PdfExport.tsx](../../pediatric-health-web/src/management/reporting/PdfExport.tsx) quản lý tùy chọn, bản xem trước, tải xuống và kiểm tra lại tài khoản cùng phạm vi dữ liệu trước khi cung cấp tệp.
- [PdfChartExport.tsx](../../pediatric-health-web/src/management/reporting/PdfChartExport.tsx) lấy SVG biểu đồ hoặc dựng ảnh từ ô ma trận. Biểu đồ dài được chia thành phần in. [ReportBuilder.tsx](../../pediatric-health-web/src/management/reporting/ReportBuilder.tsx) cấu hình riêng các mẫu Báo cáo với cùng bộ kết xuất.
- [RecordGrid.tsx](../../pediatric-health-web/src/management/interface/RecordGrid.tsx) dùng chính các cột hiển thị và trạng thái bảng. [ExploreData.tsx](../../pediatric-health-web/src/management/analytics/ExploreData.tsx) gọi API đọc hiện có với thứ tự và bộ lọc tương ứng. Mọi cỡ trang gửi đến API là 20, 50 hoặc 100.

Để chỉnh kiểu chữ, lề hoặc màu bản in, sửa `pdfDocument.ts`. Để chỉnh nội dung hoặc phạm vi một mẫu, sửa dữ liệu truyền vào bộ xuất ở màn tương ứng. Báo biểu tổng hợp lấy các khối còn hiển thị trong trang tại lúc mở hộp thoại. Phạm vi từng bảng được ghi trong file. Mỗi lần tạo báo biểu có giới hạn 1.000 dòng, 12.000 ô và 18 ảnh biểu đồ. Với bảng vượt giới hạn, người dùng có thể giảm phạm vi hoặc chọn CSV ở màn đã hỗ trợ.

## Cách đọc chỉ tiêu AI

- **Đánh giá dự báo** dùng các tổ hợp nhóm bệnh và độ tuổi đủ điều kiện đánh giá từ API. WAPE lấy tổng sai số tuyệt đối giữa dự báo và thực tế ở cấp nhóm bệnh chia cho tổng lượt thực tế. Điểm độ chính xác hiện hành bằng 100% trừ WAPE và có thể âm. Với tổng lượt thực tế bằng 0, hai tỷ lệ không xác định. Với một nhóm có 0 lượt thực tế, số lượt và sai số vẫn được in. Nếu API báo chưa có số thực tế của kỳ, báo biểu đánh giá của kỳ đó không khả dụng.
- **SHAP** dùng thang log số lượt khám kỳ vọng. Dấu dương và âm mô tả thay đổi trong dự đoán mô hình. Giá trị này không biểu thị nguyên nhân gây bệnh, phần trăm hay xác suất cá nhân. Quản trị viên có tên trình bày VI/EN cho 45 yếu tố. Trang phụ huynh giữ tiếng Việt theo giao diện hiện tại và hiển thị dấu gạch ngang cho yếu tố kết hợp chưa có giá trị đóng góp riêng.

## Xác minh

- Chrome với hai database SQL Server QA tổng hợp. Đã tải PDF của 12 màn Analytics, 7 mẫu Báo cáo, Dashboard, Forecast và đánh giá, AI thời tiết, giải thích phụ huynh, tài liệu và cấu hình nhóm bệnh. Đã thử tìm kiếm và giới hạn dòng tại Toàn bộ số liệu, popup phân tích, biểu đồ mở rộng và xuất bằng tiếng Anh với chủ đề Midnight.
- SQL độc lập đối chiếu 1.920 lượt trong 16 kỳ. Tháng 02/2024 có 120 lượt. QA đánh giá lịch sử có một lượt ở tháng 05/2025 và kết quả API phản ánh đúng lượt đó. Dữ liệu này dùng riêng để kiểm thử nghiệp vụ.
- Đã kiểm tra quyền bị thu hồi khi phiên Staff và hộp thoại xuất đang mở. API xác minh quyền lại trước khi tải, nên thao tác bị từ chối.
- Trường hợp QA đánh giá tháng 05/2025 có 153 lượt dự đoán, 1 lượt thực tế và sai số tuyệt đối 152. WAPE là 15.200% và độ chính xác là −15.100%. PDF của từng nhóm vẫn phân biệt lượt thực tế bằng 0 với tỷ lệ không tính được.
- Đã dùng dữ liệu thời tiết có sẵn để chạy Count V2 quản trị trên QA. Biểu đồ có đóng góp cả hai dấu và các giá trị đến từ response. Ca Chrome phụ huynh dùng API Count V2 thực tế và mở kết quả lưu trong tab mới. Ca phụ huynh quan sát được có đóng góp dương và các nhóm yếu tố kết hợp, xuất được PDF và PNG.
- Bảng kiểm thử tổng hợp 400 dòng, 16 cột xuất thành 36 trang A4, lặp tiêu đề, có phần chữ ký và phân biệt số 0 với dữ liệu thiếu. Bản đánh giá Forecast đã giảm từ 12 trang trong lần rà soát bố cục xuống 9 trang khi dùng dấu gạch ngang và chú giải chung cho tỷ lệ không xác định.
- Qua kiểm tra trực quan, đã phát hiện biểu đồ donut có thể bị chụp giữa hiệu ứng xuất hiện. Trình xuất hiện chờ hết cả độ trễ khởi động lẫn hiệu ứng của donut. Bản PDF phân tích giới tính đã được xuất lại và kiểm tra đủ hai lát.
- Frontend 778 ca đạt trong lượt toàn bộ. Backend liên quan 225 ca đạt và SQL Server QA 15 ca đạt. Typecheck, production build và `git diff --check` đạt.
- Đã mở lại 32 PDF, tổng cộng 130 trang. Kiểm tra trực quan từng tài liệu và kiểm tra tự động mọi trang về khổ giấy, vị trí chữ, ký tự lỗi và số trang. Đã xác nhận tiếng Anh trên Chrome với chủ đề Midnight. Chưa thử in ra máy in vật lý hoặc mọi tổ hợp trình duyệt, chủ đề và bộ lọc.

Bản phát hành source-only giữ tài liệu này và mã tạo PDF. Tệp minh chứng PDF được lưu riêng trong workspace QA; có thể xuất lại trên một môi trường QA đã cấu hình.
