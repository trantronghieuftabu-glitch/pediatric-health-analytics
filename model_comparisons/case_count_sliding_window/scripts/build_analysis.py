"""Saved metrics, native Poisson TreeSHAP, Vietnamese notebooks; no training."""
from research import *
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import nbformat as nb

def figure(fig,name):
    folder=EXP/'results/figures';folder.mkdir(parents=True,exist_ok=True)
    for ext in ['png','svg']:fig.savefig(folder/f'{name}.{ext}',bbox_inches='tight')
    plt.close(fig)

def shap_analysis():
    offline();a,c,X,hist,y,ds,ids=dataset(('test',));full=EXP/'models/experimental/full';m=read(full/'manifest.json')
    probe=np.linspace(0,len(X)-1,12,dtype=int)
    max_log=0.;max_count=0.;sample_index=len(X)//2
    z=np.load(EXP/'results/predictions/test.npz',allow_pickle=False)
    i=int(np.argmax(z['M3_history_46'][sample_index]));chosen=ds[i];example=None;checks=[]
    for j,disease in enumerate(ds):
        row=next(r for r in m['models'] if r['mode']=='M3_history_46' and r['disease_group_id']==disease)
        path=EXP/row['path'];assert sha(path)==row['sha256']
        model=lgb.Booster(model_str=path.read_text(encoding='utf-8'))
        frame=X.iloc[probe].copy();frame[FEATURE]=hist[probe,j]
        contrib=model.predict(frame,pred_contrib=True,num_threads=4)
        raw=model.predict(frame,raw_score=True,num_threads=4);pred=model.predict(frame,num_threads=4)
        err=float(np.max(np.abs(contrib.sum(axis=1)-raw)))
        cnt=float(np.max(np.abs(np.exp(contrib.sum(axis=1))-pred)))
        assert err<1e-6 and cnt<1e-6
        max_log=max(max_log,err);max_count=max(max_count,cnt);checks.append({'disease_group_id':disease,'queries':len(probe),'max_log_error':err,'max_count_error':cnt})
        if disease==chosen:
            one=X.iloc[[sample_index]].copy();one[FEATURE]=hist[sample_index,j]
            v=model.predict(one,pred_contrib=True,num_threads=4)[0];p=float(model.predict(one,num_threads=4)[0]);raw_one=float(model.predict(one,raw_score=True,num_threads=4)[0])
            example={'query_id':ids['test'][sample_index],'disease_group_id':disease,'predicted_count_h14':p,'actual_count_h14':int(y[sample_index,j]),'base_log_count':float(v[-1]),'raw_log_count':raw_one,
              'features':[{'feature':f,'value':float(one.iloc[0][f]),'shap_log_count':float(v[k])} for k,f in enumerate(one.columns)],
              'selection':'Middle Test query; highest M3 predicted disease, not selected by smallest error'}
    save(EXP/'results/audit/shap.json',{'space':'log expected H14 count','models_checked':221,'queries_per_model':len(probe),'max_log_additivity_error':max_log,'max_count_reconstruction_error':max_count,
      'interpretation':'SHAP changes log expected count; exp(base + sum SHAP) reconstructs predicted count. Contributions are NOT count deltas, probability, rank movements or medical causality.','checks':checks,'example':example})
    contributions=pd.DataFrame(example['features']);contributions.to_csv(EXP/'results/metrics/shap_example.csv',index=False)
    top=contributions.reindex(contributions.shap_log_count.abs().sort_values(ascending=False).index[:10])
    if FEATURE not in top.feature.values:top=pd.concat([top.iloc[:9],contributions[contributions.feature==FEATURE]])
    top=top.sort_values('shap_log_count')
    fig,ax=plt.subplots(figsize=(10,5),layout='constrained');ax.barh(top.feature,top.shap_log_count,color=['#0d9488' if v>=0 else '#64748b' for v in top.shap_log_count]);ax.axvline(0,color='#334155',lw=.8);ax.set_xlabel('Đóng góp trong log(số lượt kỳ vọng H14)');ax.set_title(f'TreeSHAP M3 — nhóm {chosen}, query giữa Test');figure(fig,'shap_log_count')
    print('SHAP PASS',max_log,max_count,flush=True)

def build():
    a=read(EXP/'results/audit/data_audit.json');s=pd.read_csv(EXP/'results/metrics/summary.csv');per=pd.read_csv(EXP/'results/metrics/per_disease.csv',dtype={'disease_group_id':str})
    test=s[s.partition=='test'].set_index('model');support=pd.read_csv(EXP/'results/metrics/train_support.csv',dtype={'disease_group_id':str})
    names=['M2_original_45','M2_matched_45','M3_history_46'];labels=['M2 gốc\n45 đặc trưng','Đối chứng\n45 đặc trưng','M3 lịch sử\n46 đặc trưng']
    colors=['#94a3b8','#3b82f6','#0d9488'];fig,axes=plt.subplots(1,2,figsize=(11,4),layout='constrained')
    for ax,key in zip(axes,['NDCG@5','MAE']):
        bars=ax.bar(labels,test.loc[names,key],color=colors);ax.bar_label(bars,fmt='%.4f',padding=4);ax.set_title(key+(' (cao hơn tốt hơn)' if key=='NDCG@5' else ' (thấp hơn tốt hơn)'));ax.margins(y=.2)
    fig.suptitle('Cùng Test lịch sử, 2.772 context × 221 nhóm');figure(fig,'model_comparison')
    tab=per[per.partition=='test'].pivot(index='disease_group_id',columns='model',values='MAE')
    tab['M3_minus_original']=tab.M3_history_46-tab.M2_original_45;tab['M3_minus_matched']=tab.M3_history_46-tab.M2_matched_45
    tab=tab.reset_index().merge(support,on='disease_group_id',validate='one_to_one')
    catalog=pd.read_csv(COUNT/'data/processed/disease_catalog.csv',dtype={'disease_group_id':str})
    if 'disease_group_name' in catalog:tab=tab.merge(catalog[['disease_group_id','disease_group_name']],on='disease_group_id',how='left')
    tab.to_csv(EXP/'results/metrics/per_disease_deltas.csv',index=False)
    tab.sort_values('M3_minus_matched').head(10).to_csv(EXP/'results/metrics/most_improved.csv',index=False)
    tab.sort_values('M3_minus_matched',ascending=False).head(10).to_csv(EXP/'results/metrics/most_degraded.csv',index=False)
    bands=tab.groupby('train_support_band',observed=True)[names+['M3_minus_original','M3_minus_matched']].mean()
    bands['disease_count']=tab.groupby('train_support_band').size();bands.to_csv(EXP/'results/metrics/support_bands.csv')
    delta=[]
    for reference in ['M2_original_45','M2_matched_45']:
        delta.append({'reference':reference,**{key:float(test.loc['M3_history_46',key]-test.loc[reference,key]) for key in ['Precision@5','Recall@5','NDCG@5','MAE','RMSE','Mean_Poisson_Deviance']}})
    pd.DataFrame(delta).to_csv(EXP/'results/metrics/deltas.csv',index=False)
    z=np.load(EXP/'results/predictions/test.npz',allow_pickle=False);c=context().loc[z['query_ids'].astype(str)];ds=z['disease_ids'].astype(str).tolist()
    # Fixed illustrative disease and first age/sex pair; no error-based selection.
    disease='169';j=ds.index(disease);pair=c.iloc[0];mask=(c.age_group==pair.age_group)&(c.gender==pair.gender)
    fig,ax=plt.subplots(figsize=(12,4),layout='constrained');ax.plot(c.loc[mask,'anchor_date'],z['actual'][mask,j],label='Thực tế H14',color='#334155',lw=1.5)
    for name,color in [('M2_original_45','#3b82f6'),('M3_history_46','#0d9488')]:ax.plot(c.loc[mask,'anchor_date'],z[name][mask,j],label=name,color=color,alpha=.85)
    ax.set_title(f'Nhóm 169 — {pair.age_group}, {pair.gender}; mỗi ngày cập nhật quan sát');ax.set_ylabel('Số lượt bệnh viện trong D..D+13');ax.legend();figure(fig,'predicted_vs_actual')
    ex=read(EXP/'results/audit/shap.json')['example'];q=ex['query_id'];D=context().loc[q,'anchor_date'];d=daily();row=context().loc[q];part=d[(d.disease_group_id==ex['disease_group_id'])&(d.age_group==row.age_group)&(d.gender==row.gender)]
    grid=pd.date_range(D-pd.Timedelta(days=14),D+pd.Timedelta(days=13));values=part.set_index('date').case_count_day.reindex(grid,fill_value=0)
    frame=pd.DataFrame({'date':grid.strftime('%Y-%m-%d'),'daily_encounters':values.values,'role':['Input D-14..D-1' if date<D else 'Target D..D+13' for date in grid]})
    frame.to_csv(EXP/'results/metrics/window_example.csv',index=False)
    fig,ax=plt.subplots(figsize=(11,3.6),layout='constrained');ax.bar(grid,values,color=['#0d9488' if date<D else '#f59e0b' for date in grid]);ax.axvline(D-pd.Timedelta(hours=12),color='#334155',ls='--');ax.set_title('Ví dụ thật: 14 ngày input (teal) tách khỏi H14 target (amber)');ax.tick_params(axis='x',rotation=25);ax.set_ylabel('Lượt trong ngày');figure(fig,'window_explained')
    save(EXP/'results/metrics/conclusion.json',{'M3_minus_references':delta,'diseases_improved_MAE_vs_matched':int((tab.M3_minus_matched<0).sum()),'diseases_degraded_MAE_vs_matched':int((tab.M3_minus_matched>0).sum()),'diseases_tied_MAE_vs_matched':int((tab.M3_minus_matched==0).sum()),
      'train_exclusions':a['excluded_count'],'history_window':[-14,-1],'test_reused_historical':True,'seed_count':1,'recommendation':'Offline evidence only; no production integration; retrospective data-availability assumptions remain unverified'})
    notebooks(a)
    report(a,test,delta,tab,bands)

def notebooks(a):
    boot="""from pathlib import Path
import json
import numpy as np
import pandas as pd
from IPython.display import display, Image
here=Path.cwd().resolve()
EXP=next(q for p in [here,*here.parents] for q in [p,p/'case_count_sliding_window',p/'model_comparisons/case_count_sliding_window'] if q.name=='case_count_sliding_window' and (q/'results/metrics/summary.csv').exists())
audit=json.loads((EXP/'results/audit/data_audit.json').read_text(encoding='utf-8'))
summary=pd.read_csv(EXP/'results/metrics/summary.csv')
assert audit['independent_H14_max_error']==0
"""
    def make(name,cells):
        n=nb.v4.new_notebook(cells=[nb.v4.new_markdown_cell(cells[0]),nb.v4.new_code_cell(boot)]+cells[1:])
        n.metadata['kernelspec']={'display_name':'Weather Code Experiment (isolated)','language':'python','name':'weather-code-experiment'}
        path=EXP/'notebooks'/name;path.parent.mkdir(exist_ok=True);nb.write(n,path)
    md=nb.v4.new_markdown_cell;code=nb.v4.new_code_cell
    make('01_sliding_window_explained.ipynb',[
      '# Cửa sổ trượt lịch sử lượt bệnh viện\n\nNgày D, cộng đúng lượt **cùng bệnh, tuổi, giới tính** từ D−14 đến D−1. Đây là số lượt bệnh viện, không phải số trẻ mắc bệnh hay xác suất cá nhân. Notebook chỉ đọc kết quả, không train.',
      md('## Ví dụ bằng dữ liệu thật\nMàu teal là input đã quan sát; amber là target tương lai D..D+13, tuyệt đối không đưa vào feature. Mỗi ngày D mới được cập nhật lịch sử thực tế. Không phải dự báo một lần cho cả Test.'),
      code("display(pd.read_csv(EXP/'results/metrics/window_example.csv')); display(Image(filename=str(EXP/'results/figures/window_explained.png')))"),
      md('## Thiếu dữ liệu khác với 0 lượt\n40 ngày không có bản ghi toàn viện được coi là chưa biết; không điền 0. Chỉ coi nhóm không có dòng là 0 ở ngày đã có quan sát toàn viện, theo giả định export đầy đủ. Không có timestamp tiếp nhận nên **chưa xác minh độ trễ**; giả định dữ liệu D−1 sẵn sàng tại D. Thời tiết toàn ngày D cũng chỉ phù hợp protocol hồi cứu.'),
      code("display(pd.DataFrame({'gốc':audit['original_counts'],'hợp lệ':audit['eligible_counts']})); display(pd.DataFrame(audit['purge_checks'])); display(pd.DataFrame(audit['boundary_examples']))"),
      md('## Trước và sau\n45 đặc trưng gốc giữ nguyên thứ tự/encoding; Weather Code vẫn Numerical. M3 thêm đúng một tổng lịch sử riêng cho từng bệnh. Target vẫn H14. Khóa split gốc và purge 13 ngày; chỉ loại context thiếu quan sát, không chuyển context sang split khác.'),
      code("display(pd.DataFrame({'thứ tự':range(1,47),'đặc trưng':audit['M3_features']})); assert audit['M3_features'][:-1]==audit['M2_features']")])
    make('02_count_v2_baseline.ipynb',[
      '# M2 — Count V2 Poisson gốc\n\nTham chiếu 221 model gốc, 45 đặc trưng; không train lại, không ghi đè. Đối chứng `M2_matched_45` là một bộ experimental khác, train trên cùng context hợp lệ của M3 để tránh nhiễu do loại 1.428 context Train.',
      code("display(summary[summary.model.isin(['M2_original_45','M2_matched_45'])]); print(json.loads((EXP/'results/audit/evaluation.json').read_text(encoding='utf-8')))"),
      md('## Protocol cố định\nLightGBM Poisson seed 42; cấu hình gốc, tối đa 1000 vòng, early stopping 50 vòng theo MAE trên Validation. Số vòng của từng bệnh được khóa trước Test. Sau đó refit Train+Validation. Mapping category chỉ học Train. Không dùng Test để chọn tham số.'),
      code("lock=json.loads((EXP/'models/experimental/full/selection_lock.json').read_text(encoding='utf-8')); display(lock['recipe']); assert lock['locked_before_test'] and not lock['test_used_for_selection']"),
      md('NDCG dùng gain tuyến tính = số lượt H14; relevance = số lượt > 0; tie theo thứ tự 221 model. Precision@5 tính cả query không relevance; Recall/NDCG bỏ query không relevance và có báo số lượng.'),
      code("display(Image(filename=str(EXP/'results/figures/predicted_vs_actual.png')))" )])
    make('03_count_v2_with_case_history.ipynb',[
      '# M3 — Poisson + một feature lịch sử 14 ngày\n\n221 model experimental riêng, 46 đặc trưng. Lịch sử có thể phản ánh mức hoạt động gần đây của bệnh viện; không được suy ra quan hệ nhân quả hoặc nguy cơ cá nhân.',
      code("display(summary[summary.model=='M3_history_46']); manifest=json.loads((EXP/'models/experimental/full/manifest.json').read_text(encoding='utf-8')); assert manifest['model_count']==442 and not manifest['test_loaded_in_training']; print('221 M3 + 221 đối chứng riêng')"),
      md('## TreeSHAP trong log-count space\nTổng SHAP + base = raw log(expected count); exp(tổng) = expected H14 count. Một SHAP +0,1 **không** phải thêm 0,1 lượt, không phải tăng 0,1 xác suất và không chứng minh một yếu tố gây bệnh.'),
      code("shap=json.loads((EXP/'results/audit/shap.json').read_text(encoding='utf-8')); print({k:shap[k] for k in ['space','models_checked','queries_per_model','max_log_additivity_error','max_count_reconstruction_error']}); display(pd.read_csv(EXP/'results/metrics/shap_example.csv')); display(Image(filename=str(EXP/'results/figures/shap_log_count.png'))); assert shap['max_log_additivity_error']<1e-6"),
      md('## Giới hạn vận hành\nCần dữ liệu hospital daily cập nhật và đáng tin. Chưa chứng minh tính sẵn có D−1; chưa kiểm thử deployment; không tích hợp production trong thí nghiệm này.')])
    make('04_model_comparison.ipynb',[
      '# So sánh mô hình — kết quả đã chạy thật\n\nCùng Test 2.772 context × 221 nhóm. Test lịch sử đã dùng trong nghiên cứu trước; đây là bằng chứng mô tả hồi cứu, chưa phải đánh giá độc lập mới. Một seed; H14 chồng lấp giữa các ngày, không được coi các query là độc lập.',
      code("display(summary); display(pd.read_csv(EXP/'results/metrics/deltas.csv')); display(Image(filename=str(EXP/'results/figures/model_comparison.png')))"),
      md('## Nhóm cải thiện, suy giảm và ít dữ liệu\nBăng support được chia bằng Train, không dùng Test để chọn model. Tổng thể tốt hơn không có nghĩa mọi nhóm đều tốt hơn.'),
      code("display(pd.read_csv(EXP/'results/metrics/most_improved.csv')); display(pd.read_csv(EXP/'results/metrics/most_degraded.csv')); display(pd.read_csv(EXP/'results/metrics/support_bands.csv'))"),
      md('## Thời gian và kết luận trung thực\nTraining thực tế và inference end-to-end có cả đọc model/chuẩn bị frame được ghi riêng. Không so thời gian này như benchmark production tối ưu. M2 gốc không retrain; timing train gốc không được đo lại.'),
      code("display(json.loads((EXP/'results/metrics/timing.json').read_text(encoding='utf-8'))); display(json.loads((EXP/'results/metrics/conclusion.json').read_text(encoding='utf-8')))")])

def report(a,test,delta,tab,bands):
    sh=read(EXP/'results/audit/shap.json');timing=read(EXP/'results/metrics/timing.json');conclusion=read(EXP/'results/metrics/conclusion.json')
    def table(frame):
        columns=frame.columns.tolist();lines=['| '+' | '.join(columns)+' |','| '+' | '.join(['---']*len(columns))+' |']
        for row in frame.itertuples(index=False,name=None):lines.append('| '+' | '.join(f'{v:.6f}' if isinstance(v,float) else str(v) for v in row)+' |')
        return '\n'.join(lines)
    benefit=all(row['NDCG@5']>0 and row['MAE']<0 for row in delta)
    comparison_sentence=('M3 tăng NDCG@5 và giảm MAE so với cả M2 gốc lẫn đối chứng matched. Có bằng chứng lợi ích hồi cứu của feature lịch sử trong protocol này.' if benefit else 'M3 chưa cải thiện đồng thời NDCG@5 và MAE so với cả hai tham chiếu; kết quả còn hỗn hợp, không kết luận model mới tốt hơn toàn diện.')
    naive_sentence=('Naive lịch sử có NDCG@5 cao hơn M3; không gọi M3 là phương pháp xếp hạng tốt nhất trong bảng.' if test.loc['Naive_previous14','NDCG@5']>test.loc['M3_history_46','NDCG@5'] else 'M3 có NDCG@5 không thấp hơn naive lịch sử trong lần đánh giá này.')
    text=f'''# Count V2 + lịch sử lượt bệnh viện 14 ngày — V1

Ngày: 04/11/2026. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline; không tích hợp production.

## Thiết kế và dữ liệu

- M2 gốc: tham chiếu nguyên 221 model Poisson, 45 đặc trưng. M3: 221 model riêng, thêm đúng `hospital_encounters_previous_14d` (46 cột). Weather Code Numerical ở mọi model, categorical chỉ indices 0, 1, 3.
- Đối chứng `M2_matched_45`: 221 model experimental khác, chỉ vì dữ liệu Train hợp lệ ít hơn bản gốc; không thay thế M2 gốc. Cùng params/seed42/stopping và contexts với M3.
- Daily source {a['daily_rows']:,} dòng, {a['source_start']}..{a['source_end']}. Có {len(a['unknown_calendar_days'])} ngày không có bản ghi toàn viện: coi là UNKNOWN, không coi là 0. Loại context nếu D−14..D+13 chứa ngày unknown/ngoài coverage.
- Train {a['original_counts']['train']} → {a['eligible_counts']['train']}; Validation {a['eligible_counts']['validation']}; Test {a['eligible_counts']['test']}. {a['excluded_count']} context bị loại chỉ ở Train. Giữ nguyên membership/split và purge 13 ngày, không di chuyển query giữa splits.
- Tái dựng độc lập {a['independent_H14_daily_rebuild_pairs']:,} target từ daily D..D+13: sai số tối đa {a['independent_H14_max_error']}. Không dùng target H14 để tạo feature lịch sử.
- M2 original dự đoán Test khớp archive gốc (xem `audit/evaluation.json`). Tập 221 và context/target/definitions khi đánh giá giống nhau cho tất cả phương pháp.

## Protocol đã khóa trước Test

Cấu hình Poisson gốc: seed42, max1000 cây, patience50 theo MAE Validation; refit Train+Validation với iteration khóa từng model. Mapping chỉ học Train. Smoke 3 nhóm theo support Train: {', '.join(a['smoke_diseases_train_only'])}, sau đó đủ 221 nhóm. Không tìm 7/28 ngày, không Deep Learning, không chọn lại bằng Test. Native model reload và hash đã kiểm tra. Partition `validation_selection` dùng score từ model selection chưa refit; không báo dự đoán Validation của model final đã học Validation như score holdout.

## Kết quả Test

Precision@5: relevance count>0, mẫu số 5 và tính cả query không relevance. Recall/NDCG bỏ query không relevance (số lượng ghi trong summary). NDCG gain tuyến tính số lượt, tie theo manifest order. Count metrics tính mọi context×221; Poisson deviance clip prediction tối thiểu 1e−15 (baseline lịch sử có thể bằng0).

{table(test.reset_index()[['model','Precision@5','Recall@5','NDCG@5','MAE','RMSE','Mean_Poisson_Deviance']])}

Delta M3 − tham chiếu (NDCG dương tốt; MAE âm tốt):

{table(pd.DataFrame(delta))}

So với đối chứng matched: {conclusion['diseases_improved_MAE_vs_matched']} nhóm giảm MAE, {conclusion['diseases_degraded_MAE_vs_matched']} tăng MAE, {conclusion['diseases_tied_MAE_vs_matched']} hòa. Không suy ra lợi ích đồng đều. Chi tiết trong `metrics/per_disease_deltas.csv`, `most_improved.csv`, `most_degraded.csv`, `support_bands.csv`. Naive_previous14 chỉ lặp tổng lịch sử làm dự đoán H14, không fit.

## SHAP

Native Poisson TreeSHAP cho 221 model, {sh['queries_per_model']} query rải đều Test/model. Max |base+ΣSHAP−raw_log_count| = {sh['max_log_additivity_error']:.3e}; max |exp(base+ΣSHAP)−predicted_count| = {sh['max_count_reconstruction_error']:.3e}. SHAP ở **log-count**, không phải số lượt tăng/giảm trực tiếp, không phải xác suất, không chứng minh causal hay exact rank movement. Ví dụ cố định query giữa Test, chọn nhóm dự đoán lớn nhất, không chọn theo sai số nhỏ nhất.

## Thời gian

Train cả hai bộ đối chứng+M3 (selection + refit): {timing['training_seconds']:.2f}s. Chi tiết `metrics/timing.json` và selection records. Inference bao gồm đọc 221 model và chuẩn bị frame; không coi là đo latency production tối ưu. Không đo lại training M2 gốc.

## Giới hạn bắt buộc

1. Chưa có ingestion timestamp/reporting latency. **Giả định** mọi bản ghi D−1 có sẵn tại D; không chứng minh triển khai thực tế chống leakage theo thời gian nhận dữ liệu. Nếu nhập liệu trễ thì phải thiết kế lag khác trong task riêng.
2. Ở ngày có global observations, absent disease/age/sex row được hiểu là0 theo contract sparse complete-export hiện hành. Không thể chứng nhận độc lập export đầy đủ; 40 ngày hoàn toàn không có dòng đã được loại, không zero-fill. Dữ liệu thống kê là lượt bệnh viện, không tỷ lệ mắc bệnh cộng đồng.
3. Mô phỏng cập nhật mỗi ngày bằng quan sát thực tế đến D−1, kể cả quan sát trong Validation/Test đã xảy ra trước D. **Không** phải dự báo một lần toàn giai đoạn. Prior observations ở purge ngày hợp lệ cho rolling scenario, không đưa future labels vào feature.
4. Thời tiết toàn ngày D giữ nguyên protocol gốc; không khẳng định biết sẵn thời tiết cả ngày tại buổi sáng D. Không xác nhận năng lực dự báo realtime nếu thiếu weather forecast as-of tương ứng.
5. H14 overlaps; các query phụ thuộc. Test lịch sử đã dùng trong nhiều nghiên cứu, chỉ một seed, chưa external/forward validation. Không công bố ý nghĩa thống kê hoặc suy rộng vận hành từ các delta mô tả này.
6. M2 gốc học thêm 1.428 context đầu/lỗ dữ liệu; vì vậy có matched45 riêng để phân biệt hiệu quả feature và hiệu quả thay tập Train. Test không đổi, so sánh gốc vẫn được báo minh bạch.

## Artifacts và tái lập

4 notebook tiếng Việt chỉ phân tích, không tự train; PNG/SVG trong `figures/`. Models/predictions/data cache ignored. Scripts guard không ghi đè manifest hoàn tất. `audit/` lưu source hashes, exclusions, boundary checks, relocation evidence, tests, notebook execution và safety closure. Weather Code cũ được bảo toàn, không retrain hoặc đổi kết luận PASS_WITH_FINDINGS.

Kết luận khoa học: {comparison_sentence} {naive_sentence} Lợi ích quan sát chỉ có giá trị trong protocol hồi cứu và các giả định đã nêu, chưa đủ bằng chứng triển khai production. Không tự bật model/flag, không production integration. COMMIT/PUSH/STAGE = NO.
'''
    (EXP/'results/REPORT.md').write_text(text,encoding='utf-8')

if __name__=='__main__':
    shap_analysis();build()
