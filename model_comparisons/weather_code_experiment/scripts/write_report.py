from common import *

def table(frame):
    columns=list(frame.columns)
    rows=['| '+' | '.join(columns)+' |','| '+' | '.join(['---']*len(columns))+' |']
    for row in frame.itertuples(index=False,name=None):
        rows.append('| '+' | '.join(f'{x:.6f}' if isinstance(x,(float,np.floating)) else str(x) for x in row)+' |')
    return '\n'.join(rows)

def run():
    summary=pd.read_csv(EXP/'results/metrics/summary.csv')
    deltas=pd.read_csv(EXP/'results/metrics/deltas.csv')
    audit=read_json(EXP/'results/audit/weather_code_audit.json')
    result=read_json(EXP/'results/metrics/experiment_summary.json')
    lines=['# Weather Code Categorical Experiment V1 — 04/11/2026',
      '\n**PASS_WITH_FINDINGS**. Hoàn tất đủ 221 nhóm ở từng dòng, hai phép so sánh độc lập. Không cập nhật production.',
      '\n## Trả lời mục tiêu',
      '\nKhông có quy tắc chung “categorical luôn tốt hơn”. Bảng dưới ghi riêng model gốc, Numerical đối chứng và Categorical. Preference khóa từ Validation, Test lịch sử chỉ dùng mô tả.',
      '\n## Audit Weather Code',
      '\nCả 442 model gốc đều khai báo categorical indices `[0,1,3]` (age_group, gender, season), không có index6. `weather_code_current` là mã duy nhất; 45 features giữ nguyên thứ tự. Raw integer Open-Meteo được giữ, không đổi thành mô tả. Hourly→daily dùng mode nonmissing; hòa mode chọn mã nhỏ nhất. Current là ngày D; 3/7 ngày dùng trailing D-2..D và D-6..D nhưng không có weather-code summary feature.',
      '\nHourly codes thật: '+str(audit['hourly_weather_codes'])+'; missing hourly='+str(audit['hourly_missing'])+'. Daily codes: '+str(audit['daily_codes'])+'.',
      '\n'+table(pd.DataFrame([{'split':s,'queries':v['rows'],'from':v['anchor_from'],'to':v['anchor_to'],'codes':str(v['values']),'missing':v['missing'],'unseen_from_train':str(v['unseen_from_train'])} for s,v in audit['weather_by_split'].items()])),
      '\nMã63 chỉ có ở Test (12 queries), nhánh categorical map -1/missing theo Train vocabulary đã freeze. Không cho Test bổ sung category. Mã nguyên gốc0/61 không bị relabel thành ordinal index liên tục; native categorical_feature thực sự gồm6. Các raw code integer hợp lệ được kiểm tra theo Open-Meteo WMO set, không có mã lạ trong context. Raw/hourly missing và values được audit trước, không dùng để chọn recipe.',
      '\n## Dữ liệu, target, split và tái lập',
      '\nTrain12.864 queries 2021-01-07→2023-12-14; Validation2.748 2023-12-28→2024-08-12; Test2.772 2024-08-26→2025-04-13. Split IDs hash khớp V3 lock, disjoint, purge13anchors. H14 D..D+13 không cắt sang split sau. Weather không dùng ngày sauD; D bao gồm cả ngày nên không khẳng định tất cả weather đã biết từ đầu ngày.',
      '\n**Giới hạn V3 target**: file V3 targets.csv.gz không có ở Graduation; không truy cập Eureka. Binary H14 được suy từ count H14>0. Count inputs khớp hash selection_lock; đã tái tính '+str(audit['trainval_target_pairs_recomputed'])+' cặp Train+Validation từ daily encounters aggregate, khớp hoàn toàn. Positive supports final fit khớp toàn 221 V3 model metadata, và có historical parity evidence trước đây. Context V3 giữ đúng file hash gốc; context Count numeric lệch tối đa '+str(audit['contexts_parity_max_abs'])+'. Đây là tái dựng local được xác minh, không giả là original V3 target file đã được đọc/hash.',
      '\n**Khác biệt preprocessing có kiểm soát**: pipeline V3 gốc fit mapping age/gender/season trên Train+Validation ở final fit; experiment chỉ fit Train để tuân thủ yêu cầu không để Validation/Test học preprocessing. Các category thật giống mapping gốc, kiểm chứng từ artifacts. LightGBM hiện tại='+lgb.__version__+'; không ép ghi đè dependency production về version lịch sử. Vì vậy Numerical retrain cùng điều kiện được giữ riêng nhằm cô lập hiệu ứng categorical. Sai khác với model gốc thể hiện trong bảng checks, không đánh tráo hai baseline.',
      '\n## Protocol training và lựa chọn',
      '\nSmoke 3 nhóm ID 169 và 6 (very_high_support), ID 1 (very_low_support); smoke không gồm nhóm hỗ trợ trung bình, sau đó đủ 221 mỗi dòng vì tài nguyên đủ. Mỗi dòng có221 Numerical + 221 Categorical final models và selection models riêng. Original 221 models được reference, không copy. Toàn bộ files mới dưới experiment, model/predictions/runtime ignored.',
      '\nV3: original binary hyperparameters/cap200/patience20, eval binary_logloss. Count: original Poisson hyperparameters/cap1000/patience50, eval count-MAE, delta_step0.7. Cùng seed42 và tài nguyên trong từng cặp; không weight/oversample hay tuning thêm. Numerical và Categorical independently early-stop trên Validation, lock số vòng, refit Train+Validation không early-stop. Mapping44 cột khác giống nhau, weathercode xử lý thêm categorical là khác biệt chủ đích. Không TEST target nào được load trong train scripts. compare chỉ mở target Test sau khi cả hai fullmanifest hoàn thành.',
      '\nPreference từValidation: macro-F1 choV3, MAE choCount. Threshold0.5 cố định cho binary. Không chọn threshold/feature handling từTest. Recipe/selection lock lưu trong models/experimental/...; timestamp filesystem không được dùng làm bằng chứng khoa học duy nhất.',
      '\n## Metrics và định nghĩa',
      '\nBinary summary F1/Precision/Recall/AUC/AP là micro flatten, có macro kèm; từng nhóm có metric riêng. AUC undefined nếu chỉ1class; AP không dương ghi blank/None. Count MAE/RMSE/mean Poisson deviance tính count scale; epsilon1e-15 chỉ bảo vệ domain deviance. Không so MAE giữaBinary vàCount.',
      '\nRanking cùng 221 labels và query order trong từng cặp; relevance=count>0; Precision@5 kể query rỗng, Recall/NDCG chỉ query có relevance và báo số bỏ. NDCG gain binary V3, linear count Count; tie theo disease order stable; không dùng 2^count hoặc top5 overlap để giả Precision@5.',
    ]
    for family in ['v3','count']:
        title='V3 Binary' if family=='v3' else 'Count V2 Poisson'
        cols=['partition','variant']+(['F1','Precision','Recall','ROC_AUC','Average_Precision','macro_F1'] if family=='v3' else ['MAE','RMSE','Mean_Poisson_Deviance'])+['Precision@5','Recall@5','NDCG@5']
        lines += ['\n## '+title,'\n'+table(summary[summary.family==family][cols]),
          '\nChênh lệch = Categorical trừ baseline. Âm tốt cho MAE/RMSE/deviance, dương tốt cho classification/ranking. Baseline `original` và `numerical` luôn tách riêng.',
          '\n'+table(deltas[(deltas.family==family)&(deltas.partition=='test')][['baseline','metric','numerical_or_original','categorical','delta_categorical_minus_baseline']]),
          '\nPreference đã khóa từ Validation: **'+result['selection'][family]['validation_preferred']+'** theo '+result['selection'][family]['primary']+'.',
          '\n![So sánh](figures/'+family+'_comparison.png)',
          '\nReproduction checks: `'+json.dumps(result['checks'][family],ensure_ascii=False)+'`.',
        ]
        d=deltas[(deltas.family==family)&(deltas.partition=='test')&(deltas.baseline=='numerical')].set_index('metric')
        if family=='v3':
            lines.append('\nNhận xét: Binary là kết quả đa chiều; xem đồng thời F1 micro/macro và NDCG, không chỉ chọn chỉ số có lợi. Test ΔF1='+f"{d.loc['F1','delta_categorical_minus_baseline']:+.6f}"+'; ΔNDCG@5='+f"{d.loc['NDCG@5','delta_categorical_minus_baseline']:+.6f}"+'. Không tuyên bố categorical thắng toàn diện khi metric đi khác chiều hoặc thay đổi rất nhỏ.')
        else:
            mae=float(d.loc['MAE','delta_categorical_minus_baseline']);base=float(d.loc['MAE','numerical_or_original'])
            lines.append('\nNhận xét: Test ΔMAE='+f'{mae:+.6f} ({100*mae/base:+.3f}%)'+'; ΔNDCG@5='+f"{d.loc['NDCG@5','delta_categorical_minus_baseline']:+.6f}"+'. Đây là mức cải thiện/suy giảm thực nghiệm mô tả của một lần chạy, không phải độ chắc chắn thống kê.')
    lines += ['\n## Kết luận và giới hạn',
      '\nChưa đủ bằng chứng để khuyến nghị thay Weather Code trong hệ thống đang chạy. Kết quả đầy đủ 221nhóm giúp đánh giá trên universe hiện có, nhưng chỉ1 seed, historical test reuse, H14 overlap và nhóm rất ít support vẫn giới hạn generalization. Không báo p-value/CI theo giả định query độc lập. Muốn xác nhận mạnh hơn cần pre-register đánh giá thời gian ngoài mẫu chưa xem, nhiều seed và phân tích phụ thuộc theo ngày; không thực hiện phase đó trong task này.',
      '\nKhông sử dụng hospital count history như input, không đổitarget/H14/featureorder, không trainingproduction, không featureflags/eligibility/DB migration. Count không phải personal probability, unique children hay community incidence.',
      '\n## Artifacts và evidence',
      '\n- `metrics/summary.csv`, `deltas.csv`, `per_disease.csv`, `per_disease_deltas.csv`, `test_weather_code_slices.csv`: kết quả thật và phần mã 63 unseen.',
      '- `audit/weather_code_audit.json`: values, split, source/model hash, provenance và categoricalindices.',
      '- `../models/experimental/{v3,count}/full/{recipe_before_training,selection_lock,manifest}.json`: immutable training record/reference hashes.',
      '- `audit/targeted_tests.log`: kiểm chứng native categorical, mapping missing/unseen, target/split, artifact/hash và metric recalculation.',
      '- `audit/notebook_execution.json`: từng notebook executed từ đầu đến cuối, không outputerror.',
      '- `audit/safety_closure.json`: toàn57.624 file nguồn/data/model/runtime cũ hash trước/sau, HEAD/index/status; không thay đổi.',
      '\nThư viện plot/notebook chỉ cài `.runtime` trongexperiment với inherited sitepackages; Backend venv không bị pip modify. Các kernel notebook chỉ là tiến trình task tạm và tự shutdown sau execute; không Backend/Frontend server, không dừng user process.',
      '\nTham chiếu technical duy nhất: [LightGBM categorical feature support](https://lightgbm.readthedocs.io/en/latest/Advanced-Topics.html#categorical-feature-support), nonnegative int32 category IDs; negative→missing. Không chuyển mã thành mô tả.',
      '\n**COMMIT=NO; PUSH=NO; STAGE=NO. DỪNG; không thay model production.**'
    ]
    (EXP/'results/REPORT.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    print('REPORT written from real metrics',flush=True)

if __name__=='__main__':run()
