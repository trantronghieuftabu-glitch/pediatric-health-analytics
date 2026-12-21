# Graduation Launcher 1.0.0

Launcher cho Windows và project Graduation đã có trên máy. Giao diện khởi động Backend và Frontend trên loopback. Bản nghiệm thu ứng dụng tham chiếu `e866377f71d6ee9b166499da2c74d61d0713cd6c`.

## Sử dụng

1. Sao chép `launcher.example.json` thành `launcher.json` và cấu hình môi trường local. Mở `dist/Graduation.exe` sau khi tự dựng EXE trong thư mục này. Giữ `launcher.json`, `runtime.py` và `runtime/frontend` ở vị trí hiện tại.
2. Chọn **Khởi động hệ thống**. Launcher kiểm tra Python, SQL Server, schema v028 và tài nguyên AI. Khi hai dịch vụ sẵn sàng, trình duyệt mặc định mở `http://127.0.0.1:5173/`.
3. Dùng **Mở website** nếu đã đóng tab. **Xem nhật ký** mở `%LOCALAPPDATA%\GraduationLauncher\logs`.
4. Chọn **Dừng hệ thống** hoặc **Thoát**. Launcher chờ Backend giữ được application lock của v028 trước khi dừng. Nếu đang Import hoặc Forecast, quá trình sẽ đợi tác vụ kết thúc. Tiến trình đã có và được dùng lại thuộc quyền quản lý của người đã khởi động nó.

## Cấu hình và điều kiện

- `launcher.json` mặc định trỏ tương đối tới project gốc, `runtime.py` và bản Frontend production. `python: null` tìm môi trường `seasonal_backend` trong danh sách môi trường Conda của tài khoản Windows. Có thể điền đường dẫn đầy đủ đến `python.exe` nếu Conda chưa đăng ký môi trường.
- Cần Python 3.11, scikit-learn 1.5.2, dependency Backend theo project, ODBC Driver 18, SQL Server local `SQLEXPRESS` và `Graduation_PediatricHealth` ở schema v028. Giữ tệp `.env` hiện có, khóa bảo mật và tài nguyên Extra Trees, workbook tham chiếu cùng bundle Count V2 ở vị trí runtime yêu cầu.
- Khi `.env` chưa khai báo `WEATHER_AI_COUNT_V2_PARENT_ENABLED`, Launcher đặt `true` cho tiến trình local. Giá trị `false` được khai báo trong `.env` vẫn có hiệu lực. Count V2 phụ thuộc dịch vụ thời tiết trực tuyến khi người dùng chạy dự đoán.
- Cổng mặc định là 8000 và 5173. Nếu cổng có dịch vụ sai hoặc nguồn không xác minh được, Launcher báo cổng bị chiếm. Chỉ kết nối với Backend/Frontend đã nhận diện. Việc dừng yêu cầu còn truy cập được SQL Server để xác minh khóa an toàn.
- Có thể chọn cấu hình khác bằng `Graduation.exe --config <đường-dẫn-json>`. Môi trường QA dùng database local có tiền tố `Graduation_PediatricHealth_Verification_`, Windows Authentication, cấu hình và nhật ký riêng. Các đường dẫn Windows có dấu và khoảng trắng được truyền dưới dạng đối số.
- EXE chứa giao diện Launcher, Python/Tk cần để chạy giao diện và icon. Backend, bản Frontend, `.env`, database và tài nguyên AI nằm ngoài EXE. EXE hiện tại dùng cho thử nghiệm local và chưa ký Authenticode.

## Build lại

- Dùng môi trường build Python riêng với `requirements-build.txt`. Đặt thư mục `Library\bin` của Conda Python vào `PATH` trong terminal build để PyInstaller tìm Tcl/Tk và DLL chuẩn của Python.
- Chạy `npm.cmd run build -- --outDir <đường-dẫn-graduation_launcher\runtime\frontend>` từ `pediatric-health-web`. Dùng đường dẫn đã phân giải từ thư mục launcher. Node chỉ cần cho bước build Frontend.
- Từ `graduation_launcher`, dùng Python của môi trường build chạy:

```powershell
python -m PyInstaller --noconfirm --onefile --windowed --name Graduation `
  --icon assets/graduation.ico --add-data 'assets/graduation.ico;assets' `
  --distpath dist --workpath build/pyinstaller --specpath build launcher.py
python -m unittest -v test_runtime
```
