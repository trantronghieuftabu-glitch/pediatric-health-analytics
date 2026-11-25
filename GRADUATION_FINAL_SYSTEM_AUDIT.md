# Kết quả kiểm tra Graduation ngày 25/11/2026

**READY WITH LIMITATIONS** trên môi trường local đã kiểm tra.

- Backend đạt 2.413 kiểm thử và Frontend đạt 738 kiểm thử. Cả hai bộ có 0 ca lỗi và 0 ca bỏ qua. Typecheck và production build đều đạt.
- Đối chiếu Dashboard, 12 màn Analytics và Reports với SQL Server bằng truy vấn đọc. Schema có 47 bảng và marker đến v027. Các lượt nhập và dự báo kiểm thử chỉ được ghi lên database QA với dữ liệu tổng hợp.
- Chrome đã kiểm tra Admin, Staff, ba trang Parent, Top 5/8/10, tooltip, popup, tìm kiếm ICD, Import và Notifications. Forecast Extra Trees đã chạy và lưu kết quả cho kỳ hạn 1–3 tháng trên SQL Server QA bằng model hiện hành.
- Các lỗi đã sửa gồm đếm sai số kết quả Forecast, nhập workbook trùng, tranh chấp khi gửi hai yêu cầu Import, file tạm bị khóa trên Windows, thông báo sai khi nhập trùng và lỗi Forecast trả thông tin nội bộ.
- Dữ liệu thời tiết và các phản hồi của nguồn tài liệu được mô phỏng để kiểm tra luồng ứng dụng. Chưa xác minh kết nối thời tiết trực tuyến, GPS trên thiết bị vật lý và PubMed/WHO trực tuyến.

Kết quả toàn bộ bộ kiểm thử thuộc môi trường QA đã có các tài nguyên cần thiết. [README](README.md) ghi rõ điều kiện dùng model, SQL Server, dữ liệu và fixture ngoài gói source.
