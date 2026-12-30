# Automatic bibliography & document management — R02

> Cập nhật triển khai SQL Server ngày 13/11/2026: R02/v023 đã tích hợp trên database mới `Graduation_PediatricHealth`; SQLite gốc vẫn chưa migrate v023. Xem [Final migration report](sqlserver_migration/FINAL_REPORT.md). Phần rehearsal bên dưới được giữ như lịch sử trước migration.

Ngày: 13/11/2026. Trạng thái: implementation và kiểm thử cô lập PASS;
**chưa áp dụng migration v023 lên database Graduation thật**. Không tuyên bố
phiên Backend đang chạy đã chuyển policy. Browser visual chưa nghiệm thu vì
browser access host không khả dụng.

## Policy và quy tắc hiển thị

Chọn phương án A: bibliography policy độc lập trong
`app/services/bibliography_policy.py`; không dùng policy của generated prose
hoặc quy trình approval legacy để quyết định bibliography.

- Nguồn tự động: canonical topic chính xác, R01 DIRECT, pediatric population và
  factor phù hợp, định danh/provenance/metadata hợp lệ. Chặn bằng chứng đã biết
  về withdrawal/retraction/concern. Không blanket-allow PubMed/WHO theo provider.
- INDIRECT, INSUFFICIENT_EVIDENCE và UNRELATED không được tự công bố. Reason code
  được trả trong kết quả tìm kiếm/đánh giá; không cần người duyệt từng bài.
- Nguồn ngoài thêm bằng URL: HTTPS, plain text, định danh an toàn, dedupe
  DOI/PMID/canonical URL, người có quyền xác nhận phù hợp topic. Lưu actor,
  thời gian và fingerprint theo topic. `MANUAL_TOPIC_ATTESTED` là xác nhận của
  người thêm, **không phải DIRECT từ provider, chứng nhận khoa học hoặc quan hệ
  nhân quả**. Không crawl/fetch URL, không suy đoán provenance.
- Nguồn tự động đã có không được chuyển thành manual để vượt gate.

Parent API áp dụng đồng thời:

`GLOBAL_VISIBLE AND TOPIC_ENABLED AND MEMBERSHIP_VISIBLE AND POLICY_ALLOWED
AND EXACT_SELECTOR`, đồng thời loại archived/deleted.

Reader kiểm tra metadata và policy hiện hành khi đọc, dùng no-autoflush và không
ghi DB. Không cache quyết định; response đặt `Cache-Control: no-store, max-age=0`.
Global pause/disabled topic cũng không phát sinh Parent discovery cho selector đó.
Không fallback reader legacy. Thiếu hoặc chỉ có một phần schema v023: Parent
trả danh sách rỗng; management báo cần nâng cấp; worker không claim/enqueue.

## Quản lý

- Topic mặc định enabled khi không có override; tắt độc lập với archive và từng
  tài liệu. Worker không tự bật lại topic.
- Hiện/ẩn/loại nguồn theo membership; giữ CAS/version, dedupe, deleted/archive
  fencing. Rediscovery không khôi phục nguồn đã ẩn/loại.
- Admin hoặc Staff được cấp `feature.medical_references` quản lý topic/tài liệu.
  Không tự cấp permission cho tài khoản thật.
- Global pause chỉ Admin: confirmation, CAS và audit riêng; không bulk-update
  document/topic. Resume dùng đúng cấu hình riêng còn lưu. Admin vẫn quản lý
  được khi pause. UI có lịch sử global gồm actor/thời gian.
- URL form và confirmation giữ dữ liệu nhập khi API thất bại; không báo thành
  công trước response. Chuyển topic không áp dụng kết quả cũ sang topic mới.

## Migration v023 và rehearsal

`migrations/v023_automatic_bibliography.py` thêm bốn bảng:

| Bảng | Mục đích |
|---|---|
| bibliography_settings | Global pause, version, actor/time |
| bibliography_topic_visibility | Override enabled theo topic, version, actor/time |
| bibliography_manual_links | Xác nhận URL theo topic/source và fingerprint |
| bibliography_events | Audit append-only tại service |

Không ALTER/backfill bảng cũ, không sửa visibility/approval/history hiện hữu.
Chỉ seed singleton global visible nếu chưa có; chạy lại giữ trạng thái đã lưu.
Các bảng mới được loại khỏi startup `Base.metadata.create_all`; **không đăng ký
v023 vào startup tự động**.

Backup source và snapshot SQLite được giữ ngoài repo tại:

`C:\Users\LENOVO\.codex\local-backups\graduation\bibliography-r02-1794548769030010100\`

- `rehearsal-before.db`: snapshot qua SQLite backup API.
- `rehearsal-v023.db`: migration và kiểm tra trên bản sao.
- `reconciliation.json`: đối chiếu nguồn legacy.
- `before.json`, `app-before/`, `management-before/`: hash và backup source.
- `backend-final.log`, `frontend-final.log`: regression logs.

Rehearsal: upgrade và repeat upgrade PASS; integrity/FK PASS; dữ liệu, schema,
index và fingerprint của **39 bảng cũ giữ nguyên**. Bốn bảng mới compile DDL
MSSQL PASS; **chưa thực thi migration/concurrency trên SQL Server thật**.

### Nguồn legacy trên bản sao

| Source ID | Parent trước | Policy mới | Parent sau | Xử lý an toàn |
|---|---|---|---|---|
| 1 | Có | NEEDS_REVIEW: pediatric population chưa xác nhận | Không | Giữ dữ liệu, bổ sung bằng chứng thật nếu có |
| 2 | Có | ALLOW_REFERENCE: DIRECT | Có | Giữ nguyên |
| 3 | Không | ALLOW_REFERENCE: DIRECT | Không | Topic archived vẫn chặn |
| 4 | Có | ALLOW_REFERENCE: DIRECT | Có | Giữ nguyên |
| 5 | Có | ALLOW_REFERENCE: DIRECT | Có | Giữ nguyên |
| 6 | Có | ALLOW_REFERENCE: DIRECT | Có | Giữ nguyên |
| 7 | Có | NEEDS_REVIEW: pediatric population chưa xác nhận | Không | Giữ dữ liệu, bổ sung bằng chứng thật nếu có |
| 8 | Có | NEEDS_REVIEW: direct disease–factor relation chưa xác nhận | Không | Giữ dữ liệu, không tự suy diễn relation |
| 9 | Có | NEEDS_REVIEW: pediatric population chưa xác nhận | Không | Giữ dữ liệu, bổ sung bằng chứng thật nếu có |

5 nguồn đạt policy, 4 được Parent thấy sau archive gate; trước đó 8 được thấy.
Cả 9 cờ stored visible=true/deleted=false **không bị sửa**. Đây là kết quả trên
bản sao; không phải thay đổi visibility hoặc migration trên database thật.
Không tự chuyển nguồn thiếu bằng chứng thành manual-attested để hợp thức hóa.

### Điều kiện trước khi áp dụng lên DB thật (task riêng)

1. Cần phê duyệt riêng; xác minh chính xác Graduation DB và dừng đúng tác vụ ghi.
   Không tự kill tiến trình người dùng.
2. Tạo backup mới tên duy nhất ngoài repo bằng SQLite backup API; kiểm tra mở
   được, integrity/FK, row counts, schema/index và fingerprint dữ liệu.
3. Rehearsal lại từ snapshot mới: upgrade v023, repeat no-op, bảo toàn bảng cũ,
   test controls/manual/CAS trên bản sao.
4. Chỉ khi PASS mới gọi `v023_automatic_bibliography.upgrade()` với engine đích
   đã xác minh. Không áp dụng migration khác hay restore/replace DB thật.
5. Xác minh DB thật bằng đọc: bốn bảng, singleton, dữ liệu cũ và integrity/FK.
   Không thử ẩn/hiện/thêm nguồn trên DB thật. Sau đó mới nạp code Backend/UI
   tương ứng theo quy trình vận hành được cho phép.

## Validation

- Backend: **422 PASS, 1 deselected**; gồm 31 test R02, R01/R03, reader,
  discovery/manual/worker, dedupe/cooldown, permission, CAS/concurrency,
  provenance, provider mocks, Source Policy/Reviewed/Auto regression phù hợp.
  Test bị deselect thuộc model/ranking ngoài phạm vi.
- Frontend: **359 PASS / 18 files**, gồm 97 Parent và 8 R02.
- Typecheck, production build: PASS. Diff/whitespace kiểm tra riêng file mới.
- Guard tests chặn kết nối engine DB thật và provider/network bên ngoài;
  thao tác ghi dùng mocks/temp DB/copy.
- Sửa nhỏ teardown **test** Reports: chờ timer revoke object URL trước khi gỡ
  mock URL; production Reports không đổi. Lượt regression cuối không còn
  unhandled error.
- Parent source/assets/dependencies giữ hash; không sửa Forecast/Count V2,
  SHAP/ranking, AI flags, eligibility, `.env` hoặc legacy prose policy.
- Chưa nghiệm thu browser visual/live provider/SQL Server thật. Không mở server
  trong task, không dừng/restart server người dùng, không commit/push/stage.

## File triển khai

Backend mới: `bibliography_models.py`, `bibliography_schemas.py`, services
`bibliography_controls.py`, `bibliography_permissions.py`,
`bibliography_policy.py`, `reference_document_identity.py`, migration v023 và
`tests/test_bibliography_r02.py`.

Backend tích hợp: `main.py` (loại DDL mới khỏi startup), `permissions.py`, routers
`public.py`/`reference_discovery.py`, services discovery/document-search/document/
topic/trusted-reference-reader, fixture trong `test_reference_discovery.py`.

Frontend: `management/knowledge/{ReferenceDesk.tsx,referenceApi.ts,
BibliographyControls.tsx,bibliographyPresentation.ts,bibliography.css}`,
`application/destinations.ts`, verification `{bibliography.test.tsx,
backendScenario.tsx,workflows.test.tsx,reportsWorkbench.test.tsx}`.
