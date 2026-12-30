# Medical reference accuracy — R01/R03 fix and R02 decision

> Cập nhật R02 ngày 13/11/2026: người dùng đã chọn phương án A. Implementation
> bibliography độc lập và quản lý tài liệu đã được chuẩn bị, kiểm thử cô lập.
> Migration v023 **chưa áp dụng lên DB thật**. Xem
> [Automatic bibliography R02](automatic_bibliography_r02.md) để biết contract,
> reconciliation và điều kiện triển khai. Nội dung bên dưới là báo cáo R01/R03
> và các lựa chọn R02 tại thời điểm audit trước.

Ngày: 13/11/2026. Phạm vi: bibliography discovery/Add, không sửa Parent,
reader, visibility, Source Policy, migration hoặc dữ liệu thật.

## Nguyên nhân và thay đổi

- R01: gate cũ lấy pediatric token từ bất kỳ phần nào và cho phép tên bệnh ở
  title hợp thức hóa một quan hệ ở câu khác. Gate mới độc lập trong
  `app/services/reference_relevance.py`, chỉ dành cho reference-only discovery.
- Tách background/introduction khỏi primary metadata; kiểm tra population
  trong ngữ cảnh nghiên cứu. Adults-only hoặc mâu thuẫn population không được
  hợp thức hóa bởi từ “children” ở background/title.
- Bệnh và quan hệ yếu tố phải nằm trong cùng primary clause. Tách các assertions
  độc lập nối bằng while/whereas/and khi có hai vị ngữ; không mượn association
  giữa income/thiết bị và bệnh để nhận humidity. Không dùng blacklist riêng cho
  sensor calibration để vá phản ví dụ.
- Chỉ dùng acronym do chính bài định nghĩa trong ngữ cảnh tên bệnh catalog;
  không tự suy đoán synonym/acronym từ kiến thức ngoài bài.
- Abstract thiếu/chưa đủ có thể được bổ sung bằng excerpt thực sự từ provider.
  Mỗi field được kiểm tra riêng, không ghép từ khóa rời rạc để tạo relation.
  Enrich tối đa vẫn 5 candidates/provider; sau enrich và trước lưu/Add đều kiểm
  tra lại cùng gate và provenance hiện có. Metadata chưa đủ không trở thành ACCEPT.
- R03: giữ các tên một từ chính xác có trong deployed catalog, gồm Asthma;
  giữ subtype, không thêm synonym suy đoán, không cho mọi từ đơn tùy ý đi qua.

Gate trả bốn kết quả nội bộ, kèm reason code:

| Kết quả | Ý nghĩa | Tự nhận/lưu/attach mới? |
|---|---|---|
| DIRECT | Metadata mô tả nghiên cứu đúng disease–factor và pediatric population | Có, nếu identity/provenance và workflow gates cũng đạt |
| INDIRECT | Có nội dung liên quan nhưng chưa xác nhận quan hệ trực tiếp của selector | Không |
| INSUFFICIENT_EVIDENCE | Metadata thiếu, population/value chưa rõ hoặc mâu thuẫn | Không |
| UNRELATED | Sai bệnh, adult-only hoặc topic được nêu rõ là không nghiên cứu | Không |

DIRECT không phải đánh giá chất lượng nghiên cứu, bằng chứng nhân quả, tác động
dương, khả năng áp dụng lâm sàng hoặc tương thích H14. Nghiên cứu báo cáo
“không có association/seasonal variation” vẫn có thể là nghiên cứu trực tiếp
đúng chủ đề. Không suy diễn SHAP thành bằng chứng y khoa.

`ReferenceDocumentSearchService.accepted()` là gate dùng chung khi enrich, worker
store và Admin Add. Không đổi dedupe/CAS, selector bốn trường, quyền Admin,
cooldown/backoff, archive fencing hoặc quy tắc hidden/deleted không tự hồi sinh.

## R02 — contract đề xuất, chưa áp dụng

Phân biệt đúng scope hiện tại:

1. `trusted_reference_source_policy.py` vốn là policy cho **Parent curated
   references**; không thể gọi nó đơn thuần là “policy của LLM” để bỏ qua mâu thuẫn.
   `curated_reference_read_service.py` còn dùng policy này cho luồng curated cũ.
2. Trust/qualification của Auto/Reviewed/generated prose là những policy khác.
   Nguồn hợp lệ về identity không đồng nghĩa đủ điều kiện tạo diễn giải y khoa.
3. Reader bibliography production hiện dùng membership/document visibility và
   structural identity, không gọi policy curated. Vì vậy R02 vẫn chưa được giải quyết.

**A — khuyến nghị: bibliography policy riêng, chọn lọc theo từng tài liệu.**

- Một decision có thể giải thích: ALLOW_REFERENCE / NEEDS_REVIEW / REJECT_REFERENCE.
- Chỉ ALLOW khi đúng canonical topic, DIRECT + population/value được xác nhận,
  provider/identifier/URL/kind/provenance hợp lệ, metadata đủ và không có thông tin
  xung đột/withdrawal đã biết. Không allow chỉ vì label WHO hoặc PubMed.
- PubMed research có thể đủ điều kiện tùy bài, không public hàng loạt và cũng
  không STAFF_ONLY hàng loạt. UNKNOWN/thiếu dữ liệu cần review, không auto-publish.
- Admin Add và worker cùng policy; Add không được bypass REJECT/UNKNOWN.
  Visibility/archive/deleted vẫn có quyền phủ quyết cuối cùng ở Parent read.
- Policy legacy tiếp tục nằm ở consumer legacy, không đưa approval/LLM trở lại.

**B — thận trọng hơn: research cần Admin review trước khi Parent-visible.**

- Worker vẫn discovery/dedupe/lưu ứng viên; research chỉ Parent-visible sau thao
  tác xác nhận Admin theo contract mới. Không sử dụng approval/state-machine cũ.
- Giảm tự động hóa, cần thiết kế rõ trạng thái review và bằng chứng người duyệt.
  Đây là thay đổi workflow lớn hơn A nên cần phê duyệt riêng.

Chưa chọn A/B, chưa implement policy mới, không thay policy cũ và không thay
visibility/read behavior của dữ liệu hiện có. Không tự chuyển tất cả PubMed sang
public hoặc STAFF_ONLY. **R02 dừng riêng, chờ người dùng quyết định.**

## Đánh giá lại dữ liệu cũ

Đã dùng SQLite backup API lấy snapshot ngoài repository và chỉ mở snapshot với
`mode=ro` + `query_only=ON`. Hash snapshot trước/sau đánh giá không đổi.

| Source ID / PMID | Kết quả metadata hiện có | Lý do / giới hạn |
|---|---|---|
| 1 / 2761288 | Không đủ bằng chứng | Có phân bố tuổi/peak 2–5 yr nhưng chưa xác nhận population và scope đầy đủ của selector AGE=1–5; không kết luận bài sai khoa học |
| 2 / 33829352 | Có bằng chứng phù hợp — DIRECT | Childhood registry, nghiên cứu seasonality AL/ALL/AML; acronym do chính abstract định nghĩa. Kết quả không thấy seasonality ALL vẫn là nghiên cứu đúng chủ đề |
| 3 / 38969477 | Có bằng chứng phù hợp theo topic — DIRECT | Childhood outcome/ambient temperature; phơi nhiễm thai kỳ, không được coi là bằng chứng cho thời tiết hiện tại/H14 |
| 4 / 21672424 | Có bằng chứng phù hợp — DIRECT | Pediatric pneumonia và wind velocity được liên hệ trong kết quả |
| 5 / 29037396 | Có bằng chứng phù hợp theo topic — DIRECT | Pediatric pneumonia/ambient temperature; exposure thai kỳ có giới hạn như ID3 |
| 6 / 29227465 | Có bằng chứng phù hợp — DIRECT | Pediatric pharyngitis và seasonality trong metadata |
| 7 / 34468182 | Không đủ bằng chứng | Population toàn dân/mixed age; chưa xác nhận đúng pediatric selector Nam |
| 8 / 26446674 | Liên quan gián tiếp; chưa đủ cho auto-accept | Gate chưa xác nhận trực tiếp humidity–disease bằng exact catalog/explicit article identity trong cùng clause; có thể cần review, không đồng nghĩa bài không phù hợp |
| 9 / 34823378 | Không đủ bằng chứng | Chưa xác nhận pediatric population; không dùng bài về temperature để tự suy ra humidity phù hợp |

Trong 9 nguồn: 5 DIRECT, 1 INDIRECT, 3 INSUFFICIENT; không có bài nào bị kết luận
UNRELATED chỉ do thiếu metadata. Không có nguồn “chưa xác minh” về *khả năng đọc
metadata*: cả 9 đã đọc được; toàn văn, chất lượng nghiên cứu và URL live vẫn
**chưa xác minh**. Không gọi PubMed/WHO để bổ sung trong task này.

Nguồn cũ không tự bị xóa/ẩn hoặc đánh dấu lại. Reader Parent vẫn nguyên vẹn;
đánh giá này không được ghi vào DB thật và không thay các quyết định Admin.
Việc review/reconcile nguồn cũ theo contract được chọn là nhiệm vụ cần phê duyệt riêng.

## Kiểm thử và safety

- `test_reference_accuracy.py`: **54 PASS**; fixtures synthetic, không phải dữ liệu
  y khoa mới cho production. Bao gồm R01, population conflict, background-only,
  relation độc lập, Asthma/subtypes/invalid names, missing evidence, excerpt sau
  enrich, negative results, acronym và Manual Add/worker cùng gate.
- Regression chọn lọc tổng **391 PASS, 0 FAIL, 1 deselected**, bao gồm 54 tests trên:
  document workflows, permissions, dedupe/concurrency, CAS, hidden/deleted/archive,
  provider timeout/error, cooldown, policy cũ, Auto/Reviewed và general factors.
- Test model/ranking/SHAP ngoài phạm vi được deselect. Không chạy full suite.
  Test startup `/weather-options` từng FAIL 404 trong audit trước không thuộc lượt
  regression này; không thay flags/startup hoặc tuyên bố đã sửa failure đó.
- Runner chặn kết nối engine DB thật và outbound HTTP/socket; tests dùng mocks,
  in-memory/temporary DB. Không enqueue discovery thật, không server mới.
- Compile và diff/whitespace PASS. Frontend không đổi nên không chạy lại build/typecheck.
- Parent/frontend, Source Policy/reader, migrations, Count/Forecast/model/flags
  không đổi; DB thật giữ nguyên SHA256. Không stage/commit/push hoặc tác động server người dùng.

## Giới hạn trước SQL Server

Đây là gate deterministic bảo thủ, không phải systematic review hoặc chứng nhận
chính xác khoa học. Có thể bỏ sót cách diễn đạt, abbreviation không định nghĩa,
population chỉ có numeric age hoặc quan hệ chưa đủ trong metadata. Không hứa
recall tuyệt đối và không mở rộng query/provider trong task này.

Trước chuyển SQL Server: chọn contract A/B của R02; quyết định review/reconcile
nguồn cũ; kiểm thử constraints/Unicode/NULL/locking/dedupe trên SQL Server trong
nhiệm vụ riêng. Không migration hoặc thay DB trong task hiện tại.
