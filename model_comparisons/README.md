# So sánh mô hình — Graduation

Workspace nghiên cứu offline, tách khỏi Backend/Frontend và model runtime. Không tích hợp model thắng vào production từ đây.

- [Weather Code](weather_code_experiment/README.md): thí nghiệm Numerical/Categorical đã hoàn tất, **PASS_WITH_FINDINGS**. Được chuyển nguyên thư mục ngày 04/11/2026; giữ nguyên model, metrics, figures, nội dung khoa học. Chỉ sửa đường dẫn cần thiết, không retrain. Hash toàn bộ 15.554 file trước/sau di chuyển lưu trong audit của thí nghiệm tiếp theo.
- [Lịch sử lượt bệnh viện](case_count_sliding_window/README.md): Count V2 Poisson gốc (M2, 45 cột) so với M3 thêm đúng một feature tổng lượt D−14..D−1; có đối chứng 45 cột trên cùng context hợp lệ để tách ảnh hưởng loại thiếu dữ liệu.

Các nghiên cứu sau có thể thêm thư mục độc lập (ví dụ Deep Learning trong nhiệm vụ được giao riêng); không sửa artifact hoặc kết luận thí nghiệm cũ. Mỗi thư mục có scripts/notebooks/models experimental/results riêng. Model, cache dữ liệu và runtime phải ignored; không đưa raw patient data, secrets vào Git.

Không chạy notebook như pipeline huấn luyện. Không tự bật feature flags, sửa eligibility, DB, `.env` hoặc model production. Thí nghiệm này không thay đổi các tiến trình demo đang chạy.
