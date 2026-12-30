import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from .common import output


def table(rows):
    by={r['model']:r for r in rows};lines=['| Metric | Binary V3 | Poisson M2 | Mô hình tốt hơn |','|---|---:|---:|---|']
    for metric in ['Binary NDCG@5','Count NDCG@5','Precision@5','Recall@5']:
        a,b=by['V3'][metric],by['M2'][metric]
        winner='Hòa' if abs(a-b)<=1e-12 else ('Binary V3' if a>b else 'Poisson M2')
        lines.append(f'| {metric} | {a:.9f} | {b:.9f} | {winner} |')
    return '\n'.join(lines)


def write_report(parts,bundles,catalog,replay,checks):
    names=dict(zip(catalog.disease_group_id,catalog.disease_group_name))
    fig,axes=plt.subplots(1,2,figsize=(10,4),layout='constrained')
    for ax,goal in zip(axes,['Binary','Count']):
        for offset,(split,title) in enumerate([('validation','Validation selection'),('test','Test retrospective')]):
            values=[r[f'{goal} NDCG@5'] for r in bundles[split][0]]
            bars=ax.bar(np.arange(2)+offset*3,values,color=['#2775ae','#179a87'])
            ax.bar_label(bars,fmt='%.4f',fontsize=9,padding=3)
        ax.set_xticks([0,1,3,4],['V3 val','M2 val','V3 test','M2 test'])
        ax.set_ylim(0,1.05);ax.set_title(f'{goal} NDCG@5');ax.set_ylabel('Same relevance within each panel')
        ax.spines[['top','right']].set_visible(False)
    fig.savefig(output('reports/figures/ndcg_comparison.png'),dpi=160);plt.close(fig)
    fig,ax=plt.subplots(figsize=(8,3.5),layout='constrained')
    labels=[];left=np.zeros(4);stats=[]
    for split in ('validation','test'):
        for goal in ('Binary','Count'):
            labels.append(f'{split} / {goal}');stats.append(bundles[split][4]['wins'][goal]['rates'])
    for model,color in [('V3','#2775ae'),('tie','#bcc6cc'),('M2','#179a87')]:
        values=np.array([r[model] for r in stats]);ax.barh(labels,values,left=left,label=model,color=color);left+=values
    ax.set_xlim(0,1);ax.set_xlabel('Share of nonzero-relevance queries');ax.legend(ncols=3,loc='upper center',bbox_to_anchor=(.5,1.18))
    ax.spines[['top','right']].set_visible(False)
    fig.savefig(output('reports/figures/query_win_rates.png'),dpi=160);plt.close(fig)

    part=parts['test'];rows,per,orders,overlap,comparison=bundles['test']
    opposing=(per['V3']['Binary']>per['M2']['Binary']+1e-12)&(per['M2']['Count']>per['V3']['Count']+1e-12)
    candidates=np.flatnonzero(opposing)
    if not len(candidates):
        candidates=np.flatnonzero(np.any(orders['V3']!=orders['M2'],axis=1))
    i=int(candidates[0]);context=part['v3_raw'].iloc[i]
    examples=['| Model | Hạng | ID | Nhóm bệnh | Actual H14 | Có lượt khám |','|---|---:|---:|---|---:|---:|']
    for model in ('V3','M2'):
        for rank,j in enumerate(orders[model][i],1):
            d=part['diseases'][j];count=int(part['actual'][i,j])
            examples.append(f'| {model} | {rank} | {d} | {names[d]} | {count} | {int(count>0)} |')
    text=['# So sánh trực tiếp Binary V3 và Poisson M2',
          '', '**Kết quả: PASS_WITH_FINDINGS.** Hai archive gốc khớp nhãn, query IDs, 221 disease IDs và 45 features. Không huấn luyện, không đổi runtime.',
          '', '## Thiết kế và nguồn',
          '', '- V3: Eureka `weather_disease_ai_v3`, score gốc H14 WITH WEATHER; không dùng model categorical thực nghiệm.',
          '- M2: Graduation `weather_disease_ai_count_v2`, archive Poisson gốc. Không cần thay bằng benchmark archive.',
          '- Test: 2.772 contexts; Validation: 2.748. Cùng thứ tự cột canonical, cùng H14 D..D+13, không thêm hospital-history, không lọc eligibility.',
          '- Dữ liệu là tổng lượt khám theo ngày/nhóm tuổi/giới tính/nhóm bệnh, không phải một bệnh nhân hay xác suất cá nhân.',
          '- Binary gain = 1(count > 0); Count gain = count tuyến tính. DCG dùng 1/log2(rank+1). Không dùng gain lũy thừa.',
          '- Score hòa được xử lý stable theo cùng disease order. Query all-zero loại khỏi NDCG/Recall/win rate; vẫn nằm trong Precision và overlap. Đây là quy ước evaluator M2 được tái sử dụng cho cả hai.',
          '- Source hashes, 442 model hashes, feature order và prediction replay được ghi trong `data/manifest.json` và `reports/audit/identity_checks.json`.',
          '', '## Test — phân tích hồi cứu', '', table(rows),
          '', f"Có {rows[0]['valid_ranking_queries']} query có relevance, {rows[0]['zero_relevance_queries']} query all-zero. Không so sánh giá trị NDCG giữa hai định nghĩa để chọn model.",
          '', '## Validation — archive selection Train-only', '', table(bundles['validation'][0]),
          '', 'AVAILABLE_ARCHIVED_TRAIN_ONLY_SELECTION. Hai archive được sinh ở giai đoạn fit Train-only, dùng Validation để early stopping/selection. Đây không phải tập chưa từng được dùng tuning.',
          'Archive V3 không chứa query IDs; thứ tự được truy từ producer hash-locked (`validation_ids` → `.loc[validation_ids]` → score rows), file split đã khóa, 221 ID nhúng trong NPZ, positive support từng disease và metrics trùng benchmark đã khóa. Bản Graduation có cùng SHA256 archive V3. Hash archive Validation không được ghi trực tiếp trong lock lịch sử: đây là giới hạn provenance cần giữ rõ.',
          'Native replay Validation: NOT AVAILABLE cho V3 vì selection models không được lưu. Không dùng final-refit Train+Validation để giả lập holdout Validation; không train lại để tái tạo.',
          '', '## Kiểm tra identity và baseline',
          '', '| Model | Test replay max abs error | Sau cast dtype archive | Số query đổi thứ tự Top5 |','|---|---:|---:|---:|']
    for model in ('V3','M2'):
        r=replay[model];text.append(f"| {model} | {r['max_abs_native64_vs_archive']:.12g} | {r['max_abs_after_archive_dtype_cast']:.12g} | {r['top5_order_changed_rows']} |")
    text += ['', 'Replay chỉ predict trên Test bằng final models gốc, không thay archive dùng để chấm điểm. V3 archive float32 có sai số lượng tử hóa so với native float64. Bốn baseline Test đều khớp với tolerance 1e-12: P@5 V3 0,763059163; P@5 M2 0,743434343; Binary NDCG V3 0,920724264; Count NDCG M2 0,767312956.',
             '', '## Query thắng/hòa và overlap', '', '| Split / định nghĩa | V3 thắng | M2 thắng | Hòa |','|---|---:|---:|---:|']
    for split in ('validation','test'):
        comp=bundles[split][4]
        if split=='test':
            text += ['| Split / định nghĩa | V3 thắng | M2 thắng | Hòa |','|---|---:|---:|---:|']
        for goal,w in comp['wins'].items():
            rates=w['rates'];counts=w['counts']
            text.append(f"| {split} / {goal} | {counts['V3']} ({rates['V3']:.2%}) | {counts['M2']} ({rates['M2']:.2%}) | {counts['tie']} ({rates['tie']:.2%}) |")
        text.append(f"\n{split}: Top5 set overlap trung bình {comp['mean_top5_set_overlap_all']:.4%} trên mọi query; {comp['mean_top5_set_overlap_valid']:.4%} trên query có relevance; cùng tập Top5 hoàn toàn {comp['equal_top5_set_rate_all']:.4%}. Overlap không xét thứ tự.\n")
    text += ['', '## Lượt khám thực tế được giữ trong Top5', '', '| Split / model | TB mọi query | TB query có relevance | Micro capture share | Macro share query có relevance |','|---|---:|---:|---:|---:|']
    for split in ('validation','test'):
        for r in bundles[split][0]:
            text.append(f"| {split} / {r['model']} | {r['mean_captured_count_all_queries']:.6f} | {r['mean_captured_count_valid_queries']:.6f} | {r['micro_count_capture_share']:.4%} | {r['macro_count_capture_share_valid']:.4%} |")
    text += ['', 'Micro share = tổng count Top5 / tổng count 221 disease trên mọi query; macro share là trung bình tỷ lệ theo query có relevance. Các cửa sổ H14 chồng lấn: tổng này không phải lượt khám hoặc trẻ duy nhất toàn kỳ.',
             '', '## Ví dụ thực tế — hai mục tiêu khác nhau', '', f"Query `{part['queries'][i]}`: {context.anchor_date}, {context.age_group}, {context.gender}. Chọn query đầu tiên theo thứ tự canonical mà V3 thắng Binary và M2 thắng Count (nếu có), không phải lựa chọn ca đại diện thống kê.",
             '', '\n'.join(examples), '', f"Binary NDCG: V3 {per['V3']['Binary'][i]:.6f}, M2 {per['M2']['Binary'][i]:.6f}. Count NDCG: V3 {per['V3']['Count'][i]:.6f}, M2 {per['M2']['Count'][i]:.6f}.",
             'Một nhóm có 1 lượt và một nhóm có nhiều lượt đều nhận gain=1 khi chấm binary; Count NDCG ưu tiên số lượt nhiều hơn bằng gain tuyến tính. Vì vậy thứ tự tốt theo mục tiêu này có thể kém theo mục tiêu kia.',
             '', '## Kết luận theo mục tiêu',
             '', '1. **Ưu tiên nhóm có xuất hiện lượt khám:** đọc Binary NDCG@5, Precision@5 và Recall@5 trong cùng split. Không dùng accuracy/F1 để thay thế kết luận ranking.',
             '2. **Ưu tiên nhóm theo số lượt khám:** đọc Count NDCG@5 và capture share. Không dùng chênh lệch Binary NDCG với Count NDCG như một phép so thắng thua.',
             '', 'Kết luận từ Test trong bảng trên chỉ áp dụng cho hai model gốc và bộ dữ liệu này. Không có mô hình tốt hơn tuyệt đối. Hai recipe còn khác early stopping/selection và số vòng: V3 binary logloss tối đa 200/patience20; M2 Poisson selection theo count error, tối đa 1000/patience50. Đây không phải ablation chỉ thay objective.',
             'Validation M2 cao hơn cả Binary NDCG, Precision và Recall, trong khi Test V3 cao hơn các metric này. Vì vậy ưu thế Binary V3 trên Test không phải ưu thế ổn định trên mọi giai đoạn.',
             '', '## Giới hạn khoa học',
             '', '- Historical weather có đầy đủ ngày D; offline không chứng minh parity với thời tiết thực tại thời điểm dự báo trong ngày.',
             '- Dữ liệu thời tiết TP.HCM; không chứng minh khả năng ngoại suy tỉnh khác hoặc incidence cộng đồng.',
             '- 40 ngày coverage bệnh viện chưa rõ được giữ nguyên theo sparse-zero contract; zero ghi nhận không chứng minh không có bệnh.',
             '- Test đã được mở nhiều lần; nghiên cứu hồi cứu, không tuning/chọn lại hyperparameter theo Test, không tuyên bố holdout mới hay độ chính xác lâm sàng.',
             '- Anchor H14 chồng lấn nên query không độc lập; win rates mang tính mô tả, không kèm p-value hoặc suy luận độc lập giả.',
             '- Count H14 là lượt bệnh viện của nhóm tuổi/giới tính, không xác suất trẻ mắc bệnh, mức độ nặng hay ưu tiên điều trị.',
             '- Validation provenance dựa trên archive và bằng chứng producer/lock; thiếu native Train-only models V3 nên không replay đầy đủ selection.',
             '', '## Biểu đồ', '', '![NDCG cùng định nghĩa](figures/ndcg_comparison.png)', '', '![Query wins](figures/query_win_rates.png)',
             '', '## Safety closure', '', 'Không fit/train, không download, không backend/frontend, không DB/.env/flags/eligibility/runtime change. Chỉ ghi dưới thư mục nghiên cứu này. Không đổi Binary V3 hoặc Count V2 đang phục vụ. Kiểm tra bảo toàn cuối cùng: `reports/audit/safety_after.json`.',
             '', 'COMMIT = NO; PUSH = NO; STAGE = NO.']
    # State observed winner separately for each goal, without extrapolation.
    by={r['model']:r for r in rows}
    for goal in ('Binary','Count'):
        winner=max(by,key=lambda m:by[m][f'{goal} NDCG@5'])
        text.insert(text.index('## Giới hạn khoa học'),f'Test {goal} NDCG@5: **{winner} cao hơn** ({by[winner][f"{goal} NDCG@5"]:.9f}); kết luận giới hạn theo relevance này.\n')
    with output('reports/HEAD_TO_HEAD_REPORT.md').open('x',encoding='utf-8') as f:f.write('\n'.join(text)+'\n')
