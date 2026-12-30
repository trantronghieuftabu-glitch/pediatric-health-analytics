"""Vietnamese report and figures from saved outputs only. Never trains."""
import numpy as np
import pandas as pd
from ..common import EXPERIMENT,M2,ALGORITHMS,read_json,save_json,output
from .pipeline import root_for,assert_alignment

def markdown(frame):
    cols=frame.columns.tolist();lines=['| '+' | '.join(cols)+' |','| '+' | '.join(['---']*len(cols))+' |']
    for row in frame.itertuples(index=False,name=None):
        lines.append('| '+' | '.join(f'{x:.6f}' if isinstance(x,float) else str(x) for x in row)+' |')
    return '\n'.join(lines)

def build_report(run):
    base=root_for(run);destination=EXPERIMENT/'reports/COMPARISON_REPORT.md'
    if destination.exists():raise FileExistsError('Completed report already exists; not overwriting')
    data=read_json(EXPERIMENT/'data/shared/manifest.json')
    if not (base/'test_results.json').exists():
        output(destination).write_text('# So sánh ba mô hình Poisson\n\n**PARTIAL**: chưa có đủ kết quả full221/Test. Không công bố mô hình thắng.\n\nXem README và reports/audit để biết trạng thái smoke/tests. Không production integration.\n',encoding='utf-8');return
    result=read_json(base/'test_results.json');selection=read_json(base/'selection_lock.json');final=read_json(base/'final_lock.json');recipe=read_json(base/'recipe_before_training.json')
    summary=pd.DataFrame(result['summary']);val=pd.read_csv(base/'validation_summary.csv')
    per=pd.read_csv(base/'test_per_disease.csv',dtype={'disease_group_id':str})
    for name,frame in [('validation_all_trials.csv',val),('test_summary.csv',summary),('test_per_disease.csv',per)]:
        p=output(EXPERIMENT/'reports'/name)
        if p.exists():raise FileExistsError(p)
        frame.to_csv(p,index=False)
    original=result['original_M2_reference_metrics'];comparison=summary[['algorithm','NDCG@5','MAE','RMSE','Precision@5','Recall@5','Mean_Poisson_Deviance']].copy()
    comparison=pd.concat([comparison,pd.DataFrame([{'algorithm':'M2_original_reference',**{key:original[key] for key in comparison.columns if key!='algorithm'}}])],ignore_index=True)
    output(EXPERIMENT/'reports/comparison_with_reference.csv').write_text(comparison.to_csv(index=False),encoding='utf-8')
    pivot=per.pivot(index='disease_group_id',columns='algorithm',values='MAE')
    support=pd.read_csv(M2/'validation/pre_phase2_audit/disease_count_support_221.csv',dtype={'disease_group_id':str},
      usecols=['disease_group_id','disease_group_name','train_nonzero_count','descriptive_support_group'])
    delta=pivot.reset_index().merge(support,on='disease_group_id',validate='one_to_one')
    improvements={}
    for algorithm in ['xgboost','catboost']:
        col=algorithm+'_minus_lightgbm_MAE';delta[col]=delta[algorithm]-delta.lightgbm
        improvements[algorithm]={'improved':int((delta[col]<0).sum()),'degraded':int((delta[col]>0).sum()),'tied':int((delta[col]==0).sum())}
        delta.sort_values(col).head(10).to_csv(output(EXPERIMENT/f'reports/{algorithm}_most_improved.csv'),index=False)
        delta.sort_values(col,ascending=False).head(10).to_csv(output(EXPERIMENT/f'reports/{algorithm}_most_degraded.csv'),index=False)
    delta.to_csv(output(EXPERIMENT/'reports/per_disease_deltas.csv'),index=False)
    bands=delta.groupby('descriptive_support_group',observed=True)[list(ALGORITHMS)].mean()
    bands['disease_count']=delta.groupby('descriptive_support_group').size();bands.to_csv(output(EXPERIMENT/'reports/support_bands.csv'))
    # Cost is measured with the actual four-thread CPU configuration; loading is included in batch inference.
    timing=[]
    for algorithm in ALGORITHMS:
        choices=[t for t in read_json(base/'all_trials.json') if t['algorithm']==algorithm]
        refit=[r for r in final['models'] if r['algorithm']==algorithm]
        missing=sum(r['seconds'] is None for r in refit)
        available=sum(r['seconds'] for r in refit if r['seconds'] is not None)
        timing.append({'algorithm':algorithm,'selection_seconds':sum(t['seconds'] for t in choices),
          'refit_seconds':None if missing else available,'recorded_refit_seconds_partial':available,
          'refit_models_missing_timer':missing,
          'test_inference_including_model_load_seconds':result['inference_seconds_including_load'][algorithm],
          'selected_trial':selection['chosen'][algorithm]['trial'],'best_iteration_median':float(np.median([r['best_iteration'] for r in refit])),
          'at_iteration_cap':sum(r['best_iteration']==recipe['config']['max_rounds'] for r in refit)})
    pd.DataFrame(timing).to_csv(output(EXPERIMENT/'reports/timing.csv'),index=False)
    chosen=selection['recommended_by_validation'];chosen_summary=summary.set_index('algorithm').loc[chosen]
    test_highest=str(summary.sort_values(['NDCG@5','MAE'],ascending=[False,True]).iloc[0].algorithm)
    save_json(EXPERIMENT/'reports/comparison.json',{'status':'PASS_WITH_FINDINGS','dataset_manifest':data,'validation_recommendation':chosen,
      'descriptive_highest_Test_NDCG':test_highest,'recommendation_changed_after_Test':False,'summary':result['summary'],
      'original_reference':original,'improvement_counts_vs_selected_LightGBM':improvements,'timing':timing,
      'one_seed_only':True,'historical_Test_reused':True,'production_integration':False})
    plots(base,summary,original,delta,val)
    notes=''
    if test_highest!=chosen:notes=f' Test có NDCG cao nhất ở {test_highest}, nhưng không dùng kết quả đó để đổi lựa chọn hoặc train thêm.'
    counts=[]
    for path in sorted((EXPERIMENT/'artifacts/runs').glob('*/final_lock.json')):
        item=read_json(path);counts.append({'run':path.parent.name,'selection_models':item['selection_models'],'final_models':item['final_models'],'scope':item['scope']})
    text=f'''# So sánh LightGBM, XGBoost và CatBoost Poisson — M2

Ngày: **06/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline, không thay M2 production hoặc triển khai cho Parent.

## Mục tiêu và dữ liệu chung

Cả ba dự đoán **số lượt bệnh viện H14 D..D+13**, theo cùng 221 nhóm bệnh và đúng 45 cột đầu vào. Thời tiết D/3D/7D, tuổi/giới tính/lịch gốc; `weather_code_current` Numerical. Không thêm lịch sử số lượt bệnh viện, không dùng feature M3, không download/rebuild weather riêng cho từng thuật toán.

Một adapter `src/poisson_bench/dataset/shared.py` tham chiếu các artifacts M2 đã khóa. `data/shared/manifest.json` chứa source hashes, schema, thứ tự IDs/features, mappings và split counts; không sao chép workbook bệnh nhân hoặc tạo ba bộ dataset.

| Split | Context | Vai trò |
|---|---:|---|
| Train | {data['split_counts']['train']} | Học model, mapping chỉ từ Train |
| Validation | {data['split_counts']['validation']} | Early stopping và chọn 1 trong 2 trial/thuật toán bằng NDCG@5 |
| Test | {data['split_counts']['test']} | Chỉ mở sau khi khóa lựa chọn và refit xong cả 3 |

Temporal membership và purge13 ngày giữ nguyên M2. Target sparse positive; absent pair **chỉ** thành0 khi identity nằm trong universe hợp lệ và schema M2 ghi rõ `missing_valid_pair_means=0`. NaN/Inf, unknown ID, negative/fractional count hoặc duplicate không được điền0. Giữ nguyên toàn bộ context và chính sách M2 đối với **40 ngày coverage bệnh viện chưa xác định**. Khác thí nghiệm M3 trước, không loại các cửa sổ đó; đây là giả định dữ liệu chung, không chứng nhận không có lượt khám thật.

## Training và tính công bằng

Seed 42, CPU tối đa 4 threads/model, không train các thuật toán song song; tối đa 1.000 rounds, patience 50. Mỗi thuật toán có đúng 2 cấu hình độ sâu, không thử thêm dựa trên Test. Mỗi bệnh chọn iteration bằng **MAE trên expected-count scale**, rồi refit Train+Validation với iteration đã khóa, không early stopping lại. Trial toàn cục được chọn bằng Validation NDCG@5 trước khi refit, hòa xét MAE rồi tên trial. Lựa chọn thuật toán cũng được khóa bằng Validation trước Test.

- LightGBM: Poisson, depth4/leaves15 đúng cấu hình M2, thêm depth6/leaves31. Depth4 tái lập toàn bộ221 validation predictions của M2 với max error **{selection['lightgbm_m2_validation_max_error']:.3e}**, cùng best_iteration. Original M2 không retrain/ghi đè; baseline benchmark train riêng để có cơ hội tuning giống hai thuật toán khác.
- XGBoost: `count:poisson`, CPU hist, native categorical (pandas categories cố định theo Train), depth4/6; output là Poisson mean. Native UBJSON giữ category metadata.
- CatBoost: `Poisson`, Plain CPU, depth4/6, raw category strings, `has_time=True`. Ba category chỉ6/2/2 giá trị: dùng native one-hot threshold10 để giữ thông tin nhưng giảm CPU so với CTR trong pilot. Đây là quyết định adapter trước full từ cardinality/resource profiling, không chọn bằng Test. Pilot CTR và artifact smoke cũ giữ nguyên.
- CatBoost **predict bằng `prediction_type="Exponent"`**. Custom `CountScaleMAE` tính `abs(y−exp(raw_log))`; unit/integration kiểm chứng. Probe cho thấy builtin `MAE` của Poisson đánh giá raw log-score, nên không được dùng thay thế. Numba JIT chỉ tăng tốc cùng công thức; không thay loss hoặc prediction semantics.

Đây là ngân sách tuning nhỏ được khai báo trước, không phải tìm optimum cho từng thư viện. Cùng thông tin đầu vào không có nghĩa cùng cấu trúc cây, regularization, category algorithm hoặc chi phí mỗi vòng. Config thực tế: `configs/*.json`, recipe/iterations/hash trong `artifacts/runs/{run}/`; exact package freeze trong `reports/audit/requirements_final_frozen.txt`.

## Kết quả Validation — dùng để chọn

{markdown(val[['algorithm','trial','NDCG@5','MAE','RMSE','seconds']])}

Đề xuất được khóa **trước Test: {chosen}**, trial {selection['chosen'][chosen]['trial']}. Validation ở bảng là model Train-only; không dùng điểm Validation in-sample của model đã refit như holdout.

## Kết quả Test — đánh giá mô tả cuối

NDCG@5 dùng **gain tuyến tính count**, discount `1/log2(rank+1)`, stable tie-break theo đúng221 disease IDs M2. Query không có relevance bỏ khỏi NDCG/Recall và báo riêng; MAE/RMSE/deviance tính mọi pair. Precision@5 dùng relevance `actual>0`, tính cả query all-zero; khác chỉ số Top5-overlap, không đổi tên hai khái niệm này. Poisson deviance clip prediction tối thiểu1e−15 chỉ khi tính metric.

{markdown(comparison)}

Test có **{int(summary.iloc[0].valid_ranking_queries)}** query hợp lệ cho ranking và **{int(summary.iloc[0].zero_relevance_queries)}** query không relevance, giống nhau ở cả3 thuật toán. Mỗi thuật toán có2.772×221 dự đoán, đã kiểm tra finite/nonnegative/đúng shape và identity. File chuẩn hóa CSV.gz có `query_id,disease_group_id,actual_count_h14,predicted_count_h14,model,split` trong artifacts. M2_original_reference là archive gốc đã đối chiếu actual/IDs, **không phải model thứ tư được train trong benchmark**.

Khuyến nghị vẫn **{chosen}** theo Validation; Test NDCG={chosen_summary['NDCG@5']:.6f}, MAE={chosen_summary['MAE']:.6f}.{notes} Không điều chỉnh hyperparameter, ranking hoặc chọn lại model sau Test.

## Theo nhóm bệnh, ổn định và chi phí

So với LightGBM benchmark được chọn: XGBoost cải thiện MAE ở {improvements['xgboost']['improved']} nhóm, suy giảm {improvements['xgboost']['degraded']}, hòa {improvements['xgboost']['tied']}; CatBoost cải thiện {improvements['catboost']['improved']}, suy giảm {improvements['catboost']['degraded']}, hòa {improvements['catboost']['tied']}. Xem `test_per_disease.csv`, `per_disease_deltas.csv`, danh sách tăng/giảm và `support_bands.csv`. Không chỉ báo các nhóm tốt hoặc loại nhóm hiếm.

{markdown(pd.DataFrame(timing))}

Giá trị thời gian là đo thật, gồm overhead lưu/hash ở selection và load model trong batch inference; không phải online latency tối ưu. Tiến trình đầu bị gián đoạn sau512 final checkpoint, không có traceback nên nguyên nhân UNKNOWN. Recovery chỉ kiểm tra/load checkpoint hiện có và refit151 CatBoost còn thiếu, giữ nguyên selection/config/source huấn luyện và chưa mở Test. Không ghi đè model. Các timer refit chưa kịp lưu được ghi NULL, không bịa thời gian0; cột partial chỉ cộng timer còn ghi nhận được. Selection seconds là tổng timer từng model, không gồm overhead đánh giá toàn trial. Log ban đầu vẫn giữ nguyên. Selection và các refit mới được so prediction trước/sau native save/reload. Với512 checkpoint khôi phục, recovery kiểm tra schema, tree count và prediction hợp lệ; không còn prediction trong RAM trước lần lưu ban đầu để đo lại chênh lệch đó. Trường reload_max_error=0 của record recovered không được xem là phép đo lại pre-save parity. Tests có repeated same-seed synthetic refits; `stability.json` ghi9 repeated real-data refits trước Test với max error0. Chỉ một seed42 và hai trial: không chứng minh ổn định giữa seed hoặc tổng quát hóa tương lai.

Models thực đã lưu theo từng run:

{markdown(pd.DataFrame(counts))}

Full run có **1.326 model selection (3×2×221) + 663 model final (3×221)**. Smoke/pilot/resource-profile và synthetic unit fits là validation kỹ thuật riêng, không trộn vào metrics full hoặc ngân sách lựa chọn full. Original M2 không bị thay đổi.

## Giới hạn khoa học

1. Weather historical toàn ngày D, runtime là forecast tại thời điểm request; không có issued-at đầy đủ. Vì target gồm D, kết quả hồi cứu không chứng nhận dự báo sớm H14 tại đầu D.
2. Nguồn endpoint/model weather lịch sử còn UNKNOWN; miền dữ liệu chủ yếu bệnh viện/TP.HCM, không suy ra chất lượng toàn quốc. Xem [weather audit](../../weather_history_audit/REPORT.md).
3. Giữ zero contract M2 ở40 ngày thiếu bằng chứng coverage; không chứng minh zero là không có encounter thật. Đây là giới hạn chung, không tự sửa labels trong benchmark.
4. H14 chồng lấp, context và nhóm bệnh phụ thuộc. Test lịch sử đã được dùng trong các nghiên cứu trước; không gọi đây là holdout hoàn toàn mới hoặc công bố ý nghĩa thống kê từ một lần chạy.
5. Equal two-trial budget không bảo đảm tối ưu cho từng algorithm. Không chọn model chỉ vì Test; không khẳng định mọi nhóm đều cải thiện. Count không phải xác suất mắc bệnh, số trẻ duy nhất hoặc nguy cơ cá nhân.

## Bằng chứng kỹ thuật và safety

Tests/logs tại `reports/audit/`; dataset manifest/checks, synthetic tests cho cả3, real-data smoke, native serialization, invalid inputs và Test boundary đều được kiểm chứng. Báo cáo kết quả tests cuối trong `reports/audit/completion.json`.

Chỉ tạo file trong `model_comparisons/weather_count_poisson_benchmark/`. Không sửa production frontend/backend, DB, `.env`, flags, eligibility, model M2/V3, nghiên cứu M3/Weather Code hoặc dữ liệu gốc; không mở/dừng server. So hash trước/sau và Git index trong `reports/audit/safety_closure.json`.

**COMMIT=NO · PUSH=NO · STAGE=NO. Không triển khai model được đề xuất.**
'''
    output(destination).write_text(text,encoding='utf-8')
    print('REPORT READY',destination,flush=True)

def plots(base,summary,original,delta,validation):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    colors=['#2563eb','#0d9488','#b47532'];ordered=summary.set_index('algorithm').loc[list(ALGORITHMS)]
    folder=EXPERIMENT/'reports/figures';folder.mkdir(parents=True,exist_ok=True)
    def save(fig,name):
        for ext in ['png','svg']:
            path=folder/f'{name}.{ext}'
            if path.exists():raise FileExistsError(path)
            fig.savefig(path,bbox_inches='tight')
        plt.close(fig)
    fig,axes=plt.subplots(1,2,figsize=(11,4),layout='constrained')
    for ax,key in zip(axes,['NDCG@5','MAE']):
        bars=ax.bar(['LightGBM','XGBoost','CatBoost'],ordered[key],color=colors);ax.bar_label(bars,fmt='%.4f',padding=4)
        ax.axhline(original[key],ls='--',color='#64748b',lw=1,label='M2 gốc (tham chiếu)');ax.set_title(key+(' — cao hơn tốt hơn' if key=='NDCG@5' else ' — thấp hơn tốt hơn'));ax.margins(y=.2);ax.legend(fontsize=8)
    fig.suptitle('Poisson Count H14 — cùng2.772 Test context ×221 nhóm');save(fig,'test_comparison')
    fig,axes=plt.subplots(1,2,figsize=(11,4),layout='constrained')
    for ax,algorithm,color in zip(axes,['xgboost','catboost'],colors[1:]):
        ax.hist(delta[algorithm+'_minus_lightgbm_MAE'],bins=35,color=color);ax.axvline(0,color='#334155',lw=1);ax.set_title(algorithm+' − LightGBM: MAE từng nhóm');ax.set_xlabel('Âm = cải thiện');ax.set_ylabel('Số nhóm bệnh')
    save(fig,'per_disease_MAE_deltas')
    # Fixed illustrative disease/cohort, not selected for lowest model error.
    bundles={alg:np.load(base/f'predictions/test_{alg}.npz',allow_pickle=False) for alg in ALGORITHMS}
    first=bundles['lightgbm'];q=first['query_ids'].astype(str);ds=first['disease_ids'].astype(str)
    for bundle in bundles.values():
        assert_alignment(q,ds,bundle['query_ids'].astype(str),bundle['disease_ids'].astype(str))
        if not np.array_equal(first['actual'],bundle['actual']):raise ValueError('Saved actual matrices disagree')
    j=ds.tolist().index('169');mask=np.array([x.endswith('_C00') for x in q]);dates=pd.to_datetime([x[1:9] for x in q[mask]])
    fig,ax=plt.subplots(figsize=(12,4),layout='constrained');ax.plot(dates,first['actual'][mask,j],label='Thực tế H14',color='#334155',lw=1.6)
    for algorithm,color in zip(ALGORITHMS,colors):ax.plot(dates,bundles[algorithm]['prediction'][mask,j],label=algorithm,color=color,alpha=.8)
    ax.set_title('Ví dụ cố định: nhóm169, cohort C00 — không chọn theo sai số');ax.set_ylabel('Số lượt bệnh viện D..D+13');ax.legend();save(fig,'predicted_vs_actual')
    fig,ax=plt.subplots(figsize=(9,4),layout='constrained')
    for i,algorithm in enumerate(ALGORITHMS):
        rows=validation[validation.algorithm==algorithm];ax.plot(np.arange(len(rows)),rows['NDCG@5'],marker='o',label=algorithm,color=colors[i])
    ax.set_xticks([0,1],['depth4','depth6']);ax.set_title('Độ nhạy cấu hình trên Validation (không Test tuning)');ax.set_ylabel('NDCG@5');ax.legend();save(fig,'validation_trial_sensitivity')
