> **Quy trình hiện hành — 27/10/2026:** Graduation Parent chỉ dùng Count V2.
> Backend: `conda activate seasonal_backend`, rồi từ thư mục backend chạy
> `uvicorn app.main:app --reload --port 8000`. Frontend: `npm run dev`.
> Không cần `run_local.py`, không còn lựa chọn V3. Frontend có thể mở trước
> Backend; dùng “Tải lại thông tin” khi Backend sẵn sàng.
> Xem [README hiện hành](../../README.md#backend).
> **Toàn bộ nội dung phía dưới là ghi chép demo lịch sử**, gồm launcher, PID,
> số policy/nhóm và các chỉ dẫn cũ; không dùng để chọn model hay khởi động
> Parent hiện tại. Phần Forecast độc lập được giữ làm tài liệu tham khảo.

# Hướng dẫn demo Graduation local

Ngày xác minh: **21/10/2026**, múi giờ Asia/Bangkok (UTC+7).

Đọc cùng [kịch bản demo](DEMO_SCRIPT_5_10_MIN.md) và [ghi chú luận văn](THESIS_TECHNICAL_NOTES.md). Đây là hướng dẫn cho trạng thái Graduation hiện tại; không dùng các lệnh training hoặc tài khoản mẫu trong README lịch sử để vận hành demo.

**Cập nhật quy trình khởi động local (27/10/2026):** dùng entrypoint trong repo
`seasonal_disease_backend/scripts/run_local.py` và `npm run dev`, mặc định Count.
Xem [README — chạy local](../../README.md#backend).
Không còn cần launcher trong backup Codex cho development thường ngày. Các PID,
5 policy và launcher ở phần bàn giao ngày 21/10 bên dưới là thông tin lịch sử,
không dùng để suy ra trạng thái hiện tại. Quy tắc hiện hành: missing policy được
phép, chỉ explicit disabled bị loại.

## 1. Trạng thái bàn giao

| Hạng mục | Trạng thái đã xác minh |
|---|---|
| Weather AI Count V2 | Sẵn sàng demo local: Chrome thật, API 200, `model_family=count_v2` |
| Models / features / target | 221 LightGBM Poisson, 45 features theo thứ tự đã khóa, H14 |
| Eligibility | Đúng IDs **169, 170, 165, 6, 176**, enabled, version 1; tổng 5 history events |
| DB thật | `seasonal_disease_backend/database.db`, schema v021, 39 bảng, integrity PASS |
| Dữ liệu hỗ trợ | 311 guidance; 1 Admin active tại thời điểm audit |
| Admin | Chrome đã xác minh đăng nhập, đủ 221 trạng thái/đúng 5 enabled, history, mở modal rồi Hủy trên DB copy; không đăng nhập tài khoản cá nhân trên DB thật |
| Forecast AI | **READY local**: đã khôi phục artifact; model thật/API/Chrome PASS trên DB copy; xem mục 7 |
| Preview / shadow | OFF trong launcher demo |

Count đang chạy tại thời điểm bàn giao; trạng thái này có thể thay đổi khi đóng tiến trình hoặc restart máy. `active.json` chỉ là bản ghi launcher, cần kết hợp kiểm tra HTTP/cổng để biết tiến trình còn sống.

## 2. Điều kiện môi trường

- Repository: `D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre`.
- Branch: `feature/graduation-shap-explanation`; HEAD tham chiếu `1a479e073d3d8c128d56f81beeb528df5ac352e3`.
- Đã có backend `.venv` (Python 3.14.5), Node 24.15.0 và frontend `node_modules` hoạt động. Không cần cài lại package để demo.
- `.env` backend hiện có phải hợp lệ; không thay SECRET_KEY, không chép `.env` từ Eureka.
- Có bundle `weather_disease_ai_count_v2/runtime_bundle/count_v2` và registry V3 đầy đủ. Không giải nén/chuyển model qua lại để đổi Count/V3.
- DB đã có v021 và các policy được duyệt. Launcher này không tạo DB mới hoặc chạy migration.
- Cổng **8000/5173** phải trống trước khi khởi động. Chỉ bind `127.0.0.1`.
- Cần Internet tới Open-Meteo để chạy dự đoán thời tiết thực tế. Có thể chọn tỉnh/thành, không bắt buộc GPS.

Không reset/stash/clean/discard working tree và không chạy training trong buổi demo.

## 3. Khởi động, dừng và chuyển Count/V3

Launcher nằm **ngoài repository**:

```text
C:\Users\LENOVO\.codex\local-backups\graduation\20261021-count-local-demo-df891739fb
```

Mở PowerShell tại thư mục launcher:

```powershell
Set-Location -LiteralPath 'C:\Users\LENOVO\.codex\local-backups\graduation\20261021-count-local-demo-df891739fb'
.\Demo.ps1 Count
```

Giữ terminal này mở nếu chạy foreground. Từ terminal thứ hai trong cùng thư mục:

| Thao tác | Lệnh |
|---|---|
| Dừng đúng demo của launcher | `.\Demo.ps1 Stop` |
| Khởi động V3 sau khi đã dừng | `.\Demo.ps1 V3` |
| Khởi động lại Count sau khi đã dừng | `.\Demo.ps1 Count` |

Luôn **Stop trước khi đổi mode**. Launcher dừng frontend trước backend; khởi động backend sẵn sàng rồi mới mở frontend. Không kill tiến trình khác để chiếm cổng. Ctrl+C tại terminal launcher foreground cũng thực hiện cleanup các tiến trình con do nó quản lý.

Nếu cần gọi Python trực tiếp, dùng đúng virtualenv của repo:

```powershell
& 'D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre\seasonal_disease_backend\.venv\Scripts\python.exe' '.\local_demo.py' --mode Count
# Thay bằng --mode V3 để chạy V3; dùng --stop để dừng demo đang được quản lý.
```

Không đổi execution policy của Windows để chạy demo. Không khởi động thêm backend/Vite cạnh tranh cổng 8000/5173. Phiên Forecast DB copy được kiểm soát ở 8019/5181 trong mục 3.1 là môi trường riêng, không thay launcher Count.

Địa chỉ:

- Parent: <http://127.0.0.1:5173/parents>.
- Admin/Cài đặt: <http://127.0.0.1:5173/?section=settings>, đăng nhập bằng tài khoản local hiện có.
- Forecast AI: <http://127.0.0.1:5173/?section=forecast>, yêu cầu đăng nhập/quyền `feature.forecast`. Model đã sẵn sàng; nút Chạy dự báo sẽ ghi `forecast_results` vào DB mà backend đang dùng.
- Backend health/root: <http://127.0.0.1:8000/>.

Sau đổi mode, reload Parent để nhận capability mới. Count dùng `/api/public/parent-count-v2`; V3 dùng `/api/public/parent-risk`. Rollback không xóa policy/history, không restore DB, không đổi model files. Sau restart máy, khởi động lại mode mong muốn; flags chỉ tồn tại trong các tiến trình launcher.

### 3.1. Demo cả hai AI mà không ghi DB thật

**Cùng máy/cùng cửa sổ Chrome: có. Cùng một backend/DB ở 5173 với đủ kết quả Forecast: chưa**, vì DB thật có 0 `forecast_results`. API không đọc chéo kết quả từ DB thử nghiệm và không tự chạy model khi mở trang. Chọn hai origin để tránh ghi DB thật:

| Nội dung | URL | DB / phạm vi |
|---|---|---|
| Parent Count V2 | `http://127.0.0.1:5173/parents` | Backend 8000, DB Graduation thật; chỉ prediction đọc dữ liệu/policy |
| Forecast có sẵn kết quả | `http://127.0.0.1:5181/?section=forecast` | Backend 8019, DB copy riêng; 936 dòng, 236 nhóm, kỳ 05/2025 |
| Admin eligibility để trình bày | `http://127.0.0.1:5181/?section=settings` | Cùng DB copy, snapshot đúng 5 IDs enabled/v1; chỉ xem, lịch sử, mở modal rồi Hủy |

Phiên Forecast sử dụng harness đã kiểm chứng ở lần recovery, đặt ngoài repo. Nó tạo một bản sao mới từ DB thử nghiệm đã có kết quả, xác minh model/schema/integrity và SQLite target trước khi phục vụ; không chạy migration/worker, không thay auth. Chrome riêng được tự đăng nhập qua form thật bằng tài khoản thử nghiệm có sẵn trong copy; không cần mật khẩu/tokens của người dùng. Không dùng account này trên DB thật.

Tại **repo root**, mở phiên Forecast (giữ terminal nếu chạy foreground):

```powershell
& '.\seasonal_disease_backend\.venv\Scripts\python.exe' 'C:\Users\LENOVO\.codex\local-backups\graduation\20261021-final-demo-readiness-8e9f311159\DemoForecast.py'
```

Dừng riêng Forecast và cửa sổ Chrome do phiên này tạo, từ terminal khác tại repo root:

```powershell
& '.\seasonal_disease_backend\.venv\Scripts\python.exe' 'C:\Users\LENOVO\.codex\local-backups\graduation\20261021-final-demo-readiness-8e9f311159\DemoForecast.py' --stop
```

Lệnh dừng này không dừng Count. Khởi động lại dùng chính lệnh đầu tiên; không xóa STOP/DB cũ và không tự restore DB thật. Mỗi lần khởi động tạo thư mục `run-*` cùng DB copy khoảng 200 MB; không đưa các thư mục này lên Git. Không chạy thêm nếu 8019/5181 đang có phiên. Trạng thái/log ở `forecast.active.json` và `run_directory` trong cùng thư mục launcher. Giữ nguyên thư mục recovery `20261021-forecast-recovery-7b4b65aa3d` vì đây là nguồn bản sao đã xác minh, không dùng database thật làm nguồn chạy Forecast.

Chrome do launcher Forecast mở có ba tab: Forecast, Admin copy và Parent Count. Tab Parent này chặn request references bằng 503 chỉ trong browser để tránh discovery enqueue ghi DB thật; ranking/guidance/giải thích vẫn chạy thật. Vì vậy không dùng phiên này để tuyên bố provider tài liệu đã hoạt động. Guard này chỉ tồn tại trong Chrome được launcher quản lý, không thay source hay logic references. Đóng phiên bằng `--stop` trước khi kết thúc demo; không kill Chrome hoặc backend của người dùng.

**Đọc và ghi cần phân biệt:**

| Thao tác | Tác động |
|---|---|
| Count prediction | Tính model/SHAP, đọc policy/guidance; có gọi Open-Meteo, không tạo forecast_results |
| References khi thiếu tài liệu | Có thể enqueue discovery; không coi là read-only hoàn toàn |
| Mở Forecast / Làm mới | Đọc `/api/forecast/results` và `/group-summary`; auth hiện có có thể touch session, nên dùng DB copy trong audit |
| Chạy dự báo Forecast | Service xóa toàn bộ `forecast_results` rồi insert kết quả mới và commit; horizon 1 với dữ liệu hiện tại dự kiến 936 dòng/236 nhóm cho 05/2025 |
| Login / auth thông thường | Có tạo/touch `login_sessions`; phiên 5181 chỉ ghi các session này vào copy |
| Admin xem policy/history | Read path dùng auth read-only; các request auth khác của toàn trang có thể touch session. PATCH lưu quyết định ghi policy + history; demo chỉ xem và Hủy |

Muốn đưa kết quả Forecast vào **chính DB thật/5173** cần phê duyệt riêng trước khi chạy. Hiện bảng kết quả thật rỗng nên không có kết quả cũ bị thay, nhưng service vẫn có thao tác DELETE toàn bảng. Không sửa `monthly_statistics`, bệnh nhân, guidance, curation hoặc policy bằng thao tác run này; auth vẫn có thể ghi session. Phương án nhỏ nhất hiện tại là giữ hai môi trường, không import 936 dòng hoặc chạy run trên DB thật.

## 4. Kiểm tra nhanh trước khi trình bày

1. Root backend trả HTTP 200, Parent mở được. Xem `active.json` trong thư mục launcher và `backend.log`/`frontend.log` trong `run_directory` tương ứng.
2. Chọn tuổi 1–5, Nam, 5 nhóm, Thành phố Hồ Chí Minh; bấm nút xem thứ hạng hiện có.
3. Kiểm tra có kết quả Count; chuyển qua các nhóm và đọc phần giải thích/guidance. Thứ tự có thể thay đổi theo thời tiết, không hứa trước một thứ hạng cố định.
4. Đúng 5 nhóm được phép: 169 viêm phổi; 170 viêm phế quản/tiểu phế quản cấp; 165 viêm họng/amidan cấp; 6 nhiễm khuẩn ruột khác; 176 hen. TopK lớn hơn 5 không tự bổ sung nhóm disabled.
5. Trong Admin, xem trạng thái/lịch sử hoặc mở modal rồi Hủy. Không cần lưu thêm quyết định để chứng minh modal hoạt động; việc lưu là ghi dữ liệu thật.

Không gọi số xếp hạng là xác suất mắc bệnh, không diễn giải giải thích thành nguyên nhân gây bệnh. Nguồn đọc thêm lỗi hoặc trống không được làm mất kết quả Count.

## 5. Giới hạn của launcher demo

- Parent Count ON và frontend Count ON bằng biến môi trường **riêng tiến trình**; Preview OFF. Không thay `.env`, source defaults hoặc môi trường người dùng Windows.
- Trước khi phục vụ, launcher kiểm tra cấu hình bảo mật hiện có, đúng DB, schema/integrity/khóa ngoại và preload registry/model. Auth, JWT, user/role/permission của ứng dụng vẫn giữ nguyên.
- Dùng Uvicorn `lifespan=off` cho **DB local đã chuẩn bị**, để không chạy lại migration, seed timestamp tỉnh, recovery và worker. Đây không phải launcher bootstrap DB hoặc cấu hình Internet production.
- Auto/worker tài liệu và shadow không được khởi chạy. Không hứa sẽ có tài liệu mới ngay sau thao tác tìm nguồn trong profile này.
- Worker OFF không làm mọi API trở thành read-only: đăng nhập vẫn có thể tạo/touch session; endpoint references hiện có có thể enqueue khi thiếu tài liệu. Kiểm thử browser trong audit đã chặn request references ở phía browser bằng HTTP503 mô phỏng để tránh ghi thêm vào DB thật.
- Admin có một mô tả tĩnh cũ “Chưa áp dụng cho Parent hiện tại” trong panel eligibility. Với launcher Count, mode thực tế đã được chứng minh qua API/Chrome; không dùng dòng mô tả này để xác định mode. Chưa sửa copy trong task tài liệu.

## 6. Xử lý sự cố

| Triệu chứng | Kiểm tra / cách xử lý an toàn |
|---|---|
| Cổng bận, khởi động thất bại | Xác định có demo đang chạy không; dùng Stop nếu đúng launcher này. Không kill process lạ. Không mở nhiều backend/frontend song song. |
| Backend không lên | Đọc log của run mới nhất, kiểm tra `.venv`, `.env` hiện có, DB và model assets. Không tự reset DB hoặc copy DB/.env Eureka. |
| Có trang nhưng API lỗi | Kiểm tra backend ở 8000, Vite ở 5173; reload sau đổi mode. Proxy Vite hiện trỏ `127.0.0.1:8000`. |
| Không lấy được thời tiết | Kiểm tra Internet/Open-Meteo, chọn tỉnh có tọa độ và thử lại. Không tự tạo dữ liệu thời tiết để gọi là dự đoán thật. Có thể giải thích chức năng bằng evidence đã kiểm chứng, ghi rõ đây là bằng chứng trước đó. |
| Không có nhóm được phép | Kiểm tra DB target và đọc Admin eligibility. Không tự bật thêm nhóm hoặc coi support là quyết định quản trị. |
| Count 404 khi UI đang Count | Có thể backend đang V3/OFF hoặc chưa khởi động đúng profile. Stop rồi chạy lại đồng bộ Count; reload trình duyệt. |
| Model/schema không sẵn sàng | Launcher fail closed; đọc log và kiểm tra bundle/manifest đúng phiên bản đã bàn giao. Không đổi pin, bỏ kiểm tra hash hoặc retrain để chữa nhanh. |
| CAS 409 trong Admin | Tải trạng thái mới, xem quyết định hiện tại; không gửi lại version cũ hoặc ghi đè quyết định người khác. |
| References trống/không sẵn sàng | Tiếp tục đọc ranking/guidance; giải thích đây là luồng độc lập. Không thay bằng nội dung y khoa tự sinh. |
| Admin yêu cầu đăng nhập | Dùng tài khoản local hiện có. Không ghi password/token vào báo cáo; không dùng tài khoản mẫu trong tài liệu cũ như thông tin đăng nhập đã xác minh. |
| Forecast báo thiếu model | Đọc mục 7. Không dùng Count/V3 để giả lập kết quả Forecast. |

Nếu chuyển thư mục launcher, giữ cùng nhau `Demo.ps1`, `local_demo.py`, `backend_demo.py`, `frontend_demo.mjs`, `workspace.json` và các record vận hành liên quan. Dừng demo trước khi di chuyển. Nếu đổi vị trí repo, cập nhật đường dẫn `repository` trong `workspace.json` của launcher rồi xác minh lại `.venv`/assets; không hard-code đường dẫn model vào UI. `.venv` có thể không dùng lại được khi chuyển máy. Không copy backup/DB chứa tài khoản và dữ liệu bệnh viện lên nơi công khai.

## 7. Forecast AI: khôi phục và vận hành

Màn hình thật là **Dự báo số ca bệnh** (`?section=forecast`). `Forecast.tsx` dùng `/api/forecast/results`, `/api/forecast/group-summary`; nút Chạy dự báo gọi `POST /api/forecast/run`. Luồng run ghi `forecast_results`, vì vậy không bấm chạy trên DB thật trong audit chỉ đọc.

Lỗi thiếu artifact đã được xử lý ngày 21/10/2026. Loader dùng đường dẫn tuyệt đối, không phụ thuộc working directory. File `.pkl` bị ignore, chưa được giải nén từ ZIP đã có trong Git. Đã khôi phục đúng member, không ghi đè file khác:

```text
seasonal_disease_backend/app/ml/seasonal_disease_forecast_model.pkl
```

Artifact: **336.633.146 bytes**, SHA256 `a3ceca66c5cc6f49a454859622709837792cee20d1765745ef1be3ca8ebf98a2`. Nguồn `app/ml/ml.zip` khớp blob Git `7e7dc0ca79d51d4871bb924a2efbfbafdcac398f`, lịch sử snapshot `916756e`; notebook `Train_5/seasonal_disease_forecast_notebook.ipynb` tạo đúng pipeline này. Đã kiểm tra tên member, kích thước, CRC và hash trước khi deserialize.

Model là `Pipeline(ColumnTransformer, RandomForestRegressor)`, 300 cây, đúng 15 features có thứ tự trong Forecast service; preprocessing tích hợp. Python 3.14.5 / scikit-learn 1.8.0 / joblib 1.4.2 nạp không có cảnh báo lệch phiên bản. Không cài dependency, đổi thuật toán hoặc retrain.

API thật và Chrome thật đã PASS trên **DB copy**: đăng nhập bằng tài khoản thử nghiệm chỉ có trong copy, bấm Chạy dự báo → HTTP200, 936 dòng/236 nhóm, tổng dự đoán 4.517 lượt cho **05/2025**, biểu đồ/bảng có dữ liệu, 0 JS exception. Anonymous401, horizon ngoài 1–3 trả422; endpoint accuracy trả404 vì chưa có actuals 05/2025. Đây là smoke inference, không phải đánh giá accuracy. Forecast chạy đồng bộ trong request, không cần Auto/reference worker. Harness kiểm tra SECRET_KEY/schema/integrity, giữ nguyên auth và không chạy migration/worker; mọi kết nối SQLite bị giới hạn vào copy đã xác minh bằng engine/session và `PRAGMA database_list`.

`train_history.xlsx` đi kèm vẫn cần tồn tại. DB thật có 19.429 dòng `predict_current` từ 01/2021–04/2025 và vẫn **0 forecast_results** sau audit; không chạy Forecast trên DB thật trong công việc này. Khi người vận hành chủ động bấm Chạy dự báo trên demo thật, service sẽ thay nội dung `forecast_results`; đây là thao tác ghi bình thường của chức năng. Kỳ dự báo 05/2025 là demo dữ liệu lịch sử, không phải dự báo cập nhật năm 2026. Ngày “Cập nhật lần cuối” ở header là ngày UI chạy, không phải mốc dữ liệu đầu vào.

File `.pkl` bị ignore bởi quy tắc `*.pkl`; clone Git không tự có file runtime. Không thay `.gitignore`. Nếu cần khôi phục lại trên cùng phiên bản project, chạy từ **repo root** bằng `.venv` hiện có; đoạn dưới chỉ phục hồi member đã xác minh, không deserialize và không ghi đè:

Bản ZIP lịch sử đã được đưa vào thư mục riêng `Graduation_Private_Archive_2026-12-19/model_backups/` ở cùng cấp với project. Phần khôi phục này chỉ lưu lại quy trình cho phiên bản cũ. Xem [yêu cầu Extra Trees hiện hành](../../README.md#artifacts-riêng) để chuẩn bị tài nguyên demo.

```powershell
@'
from pathlib import Path
import hashlib, tempfile, zipfile, shutil
archive = Path('../Graduation_Private_Archive_2026-12-19/model_backups/ml.zip')
target = Path('seasonal_disease_backend/app/ml/seasonal_disease_forecast_model.pkl')
assert not target.exists(), 'Destination already exists: stop'
with archive.open('rb') as f:
    assert hashlib.file_digest(f, 'sha256').hexdigest() == '44f9901f7564faeaf8912f2ca8a71816ec6a50c4cebd26b3788647650b4f5bbe'
with tempfile.TemporaryDirectory(prefix='forecast-restore-') as directory:
    staged = Path(directory) / target.name
    with zipfile.ZipFile(archive) as z:
        member = z.getinfo(target.name)
        assert member.file_size == 336633146 and not member.flag_bits & 1
        with z.open(member) as source, staged.open('xb') as dest:
            shutil.copyfileobj(source, dest, 1024 * 1024)
    with staged.open('rb') as f:
        assert hashlib.file_digest(f, 'sha256').hexdigest() == 'a3ceca66c5cc6f49a454859622709837792cee20d1765745ef1be3ca8ebf98a2'
    with staged.open('rb') as source, target.open('xb') as dest:
        shutil.copyfileobj(source, dest, 1024 * 1024)
'@ | & '.\seasonal_disease_backend\.venv\Scripts\python.exe' -
```

Không dùng lệnh này với ZIP/model khác. Pickle/joblib có thể thực thi mã: phải xác minh nguồn trước khi load. Model Forecast được load lúc gọi run, nên demo Count đang chạy không cần restart chỉ để nhận artifact vừa phục hồi.

Evidence recovery: `C:\Users\LENOVO\.codex\local-backups\graduation\20261021-forecast-recovery-7b4b65aa3d` (`compatibility.json`, `browser.evidence.json`, `forecast-desktop.png`, `closure.evidence.json`). DB copy và thông tin đăng nhập thử nghiệm trong thư mục này không đưa lên Git hoặc chia sẻ công khai.

## 8. Evidence và bảo toàn

- Evidence integration/launcher/backup: `C:\Users\LENOVO\.codex\local-backups\graduation\20261021-count-local-demo-df891739fb`.
- Backup sau v021 trước kích hoạt: `database.post_v021.pre_count_activation.db`, SHA256 `1fdcc64a3798b7ed932b0e33240ec4226049fdee98a6cb71ee2ab3b3ee13022a`.
- DB sau phê duyệt 5 policy: SHA256 `2fd08f6f808f6dc1dd05263e61bbcdd1f11b6990035df069fba27b5345e1dfe6`.
- Browser Count, ranking/SHAP, rollback, 137 backend tests và 752 frontend tests được tổng hợp trong `final.evidence.json` của integration. Handoff không chạy lại toàn suite.
- Handoff chỉ thêm tài liệu; không sửa code, model, `.env`, policy, launcher hoặc DB. Không stage/commit/push. Không tự restore DB bằng backup.
- Final demo readiness: `C:\Users\LENOVO\.codex\local-backups\graduation\20261021-final-demo-readiness-8e9f311159`. Repo chỉ cập nhật tài liệu; wrapper vận hành DB copy nằm ngoài repo, không thay launcher Count hoặc source ứng dụng. Count Chrome smoke đã PASS lại với đúng 5 IDs, factors/guidance khớp và 0 JS exception; references503 là guard phía browser.
