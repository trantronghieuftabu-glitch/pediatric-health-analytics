"""Offline research only. Refuse overwrites; never import the production app.

Run from any cwd using the existing backend venv. For a repeat run, provide a
NEW --output-dir outside the repository; never replace prior outputs.
"""
from __future__ import annotations
import os
os.environ['PYTHONDONTWRITEBYTECODE']='1'
for key in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS'):
    os.environ[key]='2'
import argparse, ast, gzip, hashlib, io, json, socket, subprocess, sys, tempfile, time, warnings
from pathlib import Path
sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
W=REPO/'weather_disease_ai_count_v2'
sys.path.insert(0,str(W/'src'))
import numpy as np
import pandas as pd
import lightgbm as lgb
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.linear_model import PoissonRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, mean_poisson_deviance
from sklearn.exceptions import ConvergenceWarning
from threadpoolctl import threadpool_limits
from evaluate_count_models import selected_gzip_csv,target_matrix
from build_features import build_weather_features,add_calendar_features
from build_targets import build_count_targets
from split_data import split_anchor_dates_with_purge,build_split_query_ids

def sha(path):
    with Path(path).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

def put_json(path,value):
    with Path(path).open('x',encoding='utf-8') as f:
        json.dump(value,f,ensure_ascii=False,indent=2,allow_nan=False);f.write('\n')

def ordered_hash(ids):return hashlib.sha256(('\n'.join(ids)+'\n').encode()).hexdigest()

def repository_snapshot():
    names=set(subprocess.check_output(['git','ls-files','-co','--exclude-standard'],cwd=REPO,text=True,encoding='utf-8').splitlines())
    for part in ('phase5g','phase6a'):
        path=W/f'integration/{part}/validation/safety_baseline.json'
        if path.exists():names.update(json.loads(path.read_text(encoding='utf-8-sig')))
    for directory in (W/'data',W/'models',W/'runtime_bundle',REPO/'seasonal_disease_backend/app/ml'):
        names.update(p.relative_to(REPO).as_posix() for p in directory.rglob('*') if p.is_file() and '__pycache__' not in p.parts)
    names.update(p.relative_to(REPO).as_posix() for p in (REPO/'seasonal_disease_backend').glob('*.db'))
    names.add('seasonal_disease_backend/.env')
    # Only this approved experiment directory may acquire new files.
    files={name:sha(REPO/name) for name in sorted(names) if (REPO/name).is_file() and not (REPO/name).resolve().is_relative_to(HERE)}
    return {'files':files,'branch':subprocess.check_output(['git','branch','--show-current'],cwd=REPO,text=True).strip(),'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=REPO,text=True).strip(),'index':subprocess.check_output(['git','diff','--cached','--name-only'],cwd=REPO,text=True)}

def metrics(y,pred,epsilon=1e-12):
    y=np.asarray(y,dtype=float);pred=np.asarray(pred,dtype=float)
    if y.shape!=pred.shape or not np.isfinite(y).all() or not np.isfinite(pred).all() or (y<0).any() or (pred<0).any():raise ValueError('Invalid counts/predictions')
    positive=np.maximum(pred,epsilon)
    error=pred-y
    terms=positive-y
    mask=y>0
    terms[mask]+=y[mask]*(np.log(y[mask])-np.log(positive[mask]))
    answer={'n_test':int(y.size),'MAE':float(np.abs(error).mean()),'RMSE':float(np.sqrt(np.mean(error**2))),'mean_poisson_deviance':float(2*terms.mean()),'predictions_floored_for_deviance':int((pred<epsilon).sum())}
    # Independent sklearn definitions verify every reported metric.
    np.testing.assert_allclose([answer['MAE'],answer['RMSE'],answer['mean_poisson_deviance']],[mean_absolute_error(y,pred),np.sqrt(mean_squared_error(y,pred)),mean_poisson_deviance(y,positive)],rtol=1e-11,atol=1e-11)
    assert all(np.isfinite(answer[k]) for k in ('MAE','RMSE','mean_poisson_deviance'))
    return answer

class HistoricalMean:
    def fit(self,X,y,minimum=20):
        frame=X[['age_group','gender']].copy();frame['target']=np.asarray(y,dtype=float)
        self.global_mean=float(np.mean(y));self.minimum=minimum
        self.cells=frame.groupby(['age_group','gender']).target.agg(['mean','count'])
        self.ages=frame.groupby('age_group').target.agg(['mean','count'])
        return self
    def predict(self,X):
        result=[]
        for age,gender in X[['age_group','gender']].itertuples(index=False,name=None):
            if (age,gender) in self.cells.index and self.cells.loc[(age,gender),'count']>=self.minimum:value=self.cells.loc[(age,gender),'mean']
            elif age in self.ages.index and self.ages.loc[age,'count']>=self.minimum:value=self.ages.loc[age,'mean']
            else:value=self.global_mean
            result.append(value)
        return np.asarray(result,dtype=float)

def partition(dataset,ids):
    c=selected_gzip_csv(W/'data/processed/contexts.csv.gz',ids,{'query_id':str})
    assert not c.query_id.duplicated().any() and set(c.query_id)==set(ids)
    c=c.set_index('query_id',drop=False).loc[ids].reset_index(drop=True)
    assert list(c.columns)==['query_id','anchor_date',*dataset['feature_order']]
    return c

def targets(ids,diseases):
    t=selected_gzip_csv(W/'data/processed/targets_count_h14.csv.gz',ids,{'query_id':str,'disease_group_id':str})
    assert not t.duplicated(['query_id','disease_group_id']).any()
    assert np.issubdtype(t.case_count_h14.dtype,np.integer) and (t.case_count_h14>0).all()
    return target_matrix(t,ids,diseases)

def validate_input_metadata(config):
    dataset=json.loads((W/'configs/dataset_config.json').read_text(encoding='utf-8'))
    schema=json.loads((W/'schemas/feature_schema.json').read_text(encoding='utf-8'))
    lock=json.loads((W/'evaluation/phase2/selection_lock.json').read_text(encoding='utf-8'))
    final=json.loads((W/'models/final_221/manifest.json').read_text(encoding='utf-8'))
    candidate=json.loads((W/'models/phase2_candidates/poisson/manifest.json').read_text(encoding='utf-8'))
    runtime=json.loads((W/'runtime_bundle/count_v2/manifest.json').read_text(encoding='utf-8'))
    assert config['disease_ids']==['169','170','165','6','176']
    assert dataset['horizon_days']==runtime['horizon_days']==14 and dataset['purge_gap_days']==13
    assert dataset['feature_order']==schema['feature_order']==final['feature_order']==runtime['feature_order']==lock['feature_order']
    assert len(dataset['feature_order'])==45 and final['target']==runtime['target']=='case_count_h14'
    assert final['final_fit_partitions']==['train','validation'] and candidate['fit_partition']=='TRAIN only'
    assert not final['TEST_used_in_fit'] and not final['TEST_used_in_selection']
    assert sha(W/'models/final_221/manifest.json')==runtime['source_provenance']['phase2_manifest_sha256']
    assert sha(W/'evaluation/phase2/selection_lock.json')==final['selection_lock_sha256']==runtime['source_provenance']['phase2_selection_lock_sha256']
    locked=[]
    for name,digest in lock['locked_file_hashes'].items():
        path=Path(name);assert path.resolve().is_relative_to(REPO)
        assert sha(path)==digest,str(path);locked.append(path.relative_to(REPO).as_posix())
    for item in dataset['raw_and_split_provenance']:
        assert sha(W/item['local_path'])==item['copy_sha256']==item['source_sha256']
    runtime_models={r['disease_group_id']:r for r in runtime['models']}
    for entry in final['models']:
        path=W/'models/final_221'/entry['model_path']
        deployed=runtime_models[entry['disease_group_id']]
        assert sha(path)==entry['model_sha256']==deployed['sha256']==sha(W/'runtime_bundle/count_v2'/deployed['model_path'])
    for entry in candidate['models']:
        assert sha(W/f'models/phase2_candidates/poisson/disease_{int(entry["disease_group_id"]):03d}.txt')==entry['model_sha256']
    return dataset,final,candidate,runtime,locked

def write_report(out,config,summary,rows,audit):
    names=summary['disease_names'];labels={'historical_mean':'Historical Mean (TRAIN)','poisson_regression':'Poisson Regression (TRAIN)','lightgbm_train_only':'LightGBM Poisson TRAIN-only','lightgbm_final':'LightGBM final (TRAIN+VAL)'}
    lines=['# Đối chứng Count V2 trên năm nhóm bệnh','',f"Ngày: {config['date_local']} — **PASS_WITH_FINDINGS**.",'','## Mục tiêu và phương pháp','','So sánh Historical Mean có phân nhóm tuổi/giới và Poisson Regression với LightGBM Poisson hiện có. Historical Mean kiểm tra lợi ích so với mức đếm lịch sử; Poisson Regression kiểm tra mô hình đếm với log-link tuyến tính. Không cố tình làm yếu baseline và không retrain LightGBM.','','**Đối chiếu cùng tập fit:** ba dòng Historical Mean, Poisson Regression và LightGBM TRAIN-only đều fit 12.864 query TRAIN. Bản LightGBM TRAIN-only đã lưu được chọn số vòng bằng VALIDATION; Poisson Regression cũng được chọn regularization bằng VALIDATION. **Bản final đang triển khai** fit thêm VALIDATION (15.612 query), chỉ là tham chiếu riêng; không gán toàn bộ chênh lệch của final cho thuật toán.','','## Dataset, split và chống leakage','','- TRAIN: 07/01/2021–14/12/2023 (12.864 query).','- VALIDATION: 28/12/2023–12/08/2024 (2.748 query), chỉ chọn một alpha chung.','- TEST: 26/08/2024–13/04/2025 (2.772 query/bệnh; 13.860 cặp cho năm bệnh).','- Giữ nguyên ID/thứ tự split, 45 features và target hospital encounter count H14 D..D+13. Missing cặp hợp lệ trong sparse target = 0.','- Recompute split/purge và H14 của năm bệnh từ daily aggregate; kiểm tra weather features từ daily weather và provenance D−6..D. Không đọc workbook bệnh nhân vào báo cáo.','- TRAIN label cuối 27/12/2023 < VALIDATION đầu 28/12/2023; VALIDATION label cuối 25/08/2024 < TEST đầu 26/08/2024.','- Cửa sổ target trong cùng split chồng lấn, không phải mẫu độc lập; TEST đã được nghiên cứu/audit trước đây, không phải holdout mới.','','## Cấu hình khóa trước TEST','','Historical Mean tính trung bình TRAIN theo (tuổi, giới); thiếu ô hoặc <20 query thì lùi về tuổi rồi toàn bệnh. Không smoothing/không chọn cấu hình theo TEST. Poisson Regression one-hot tuổi/giới/tháng/mùa/weather-code, scale các biến số còn lại; toàn bộ preprocessing chỉ fit TRAIN. Cùng 45 cột gốc, không thêm target/lag count.','','Poisson Regression thử đúng ba alpha 0.01/0.1/1.0, chọn một alpha chung bằng macro-MAE VALIDATION; solver L-BFGS, tối đa2.000 vòng, tol1e−7, hai threads, seed42 (solver không ngẫu nhiên).',f"**Alpha được chọn: {summary['selected_alpha']}.** Không convergence warning; không fit/tune sau khi mở TEST.",'','MAE/RMSE dùng dự đoán count thực, không làm tròn. Mean Poisson Deviance dùng μ=max(prediction,1e−12) cho tất cả phương pháp; CSV ghi số điểm cần floor. Floor chỉ phục vụ domain của metric, không sửa prediction để tính MAE/RMSE.','','## Kết quả TEST thật','','| ID | Mô hình | N | MAE | RMSE | Poisson deviance* |','|---|---|---:|---:|---:|---:|']
    for row in rows:
        lines.append(f"| {row['disease_group_id']} | {labels[row['model']]} | {row['n_test']} | {row['MAE']:.6f} | {row['RMSE']:.6f} | {row['mean_poisson_deviance']:.6f} |")
    lines+=['','*Deviance có floor đã mô tả; không gọi là accuracy. Số đầy đủ, input/model/query hashes, lựa chọn alpha và replay evidence nằm trong metrics.csv, audit.json, protocol_lock.json, summary.json.','','![So sánh trên cùng TEST](comparison.png)','','## Tổng hợp và nhận xét','','Macro là trung bình cộng năm metric theo bệnh, trọng số mỗi bệnh1/5. RMSE macro là trung bình năm RMSE; pooled RMSE tính trên13.860 cặp được ghi riêng trong summary.json, không trộn hai định nghĩa.','','| Mô hình | Macro MAE | Macro RMSE | Macro deviance |','|---|---:|---:|---:|']
    for model,result in summary['macro_metrics'].items():lines.append(f"| {labels[model]} | {result['MAE']:.6f} | {result['RMSE']:.6f} | {result['mean_poisson_deviance']:.6f} |")
    lines+=['','Đối chiếu thuật toán cùng TRAIN (LightGBM TRAIN-only so với hai baseline):']
    for disease in config['disease_ids']:
        own=next(r for r in rows if r['disease_group_id']==disease and r['model']=='lightgbm_train_only')
        pieces=[]
        for baseline in ('historical_mean','poisson_regression'):
            other=next(r for r in rows if r['disease_group_id']==disease and r['model']==baseline)
            better=[k for k in ('MAE','RMSE','mean_poisson_deviance') if own[k]<other[k]]
            worse=[k for k in ('MAE','RMSE','mean_poisson_deviance') if own[k]>other[k]]
            pieces.append(f"so {labels[baseline]}: tốt hơn ở {', '.join(better) or 'không metric nào'}; kém hơn ở {', '.join(worse) or 'không metric nào'}")
        lines.append(f"- **{disease} — {names[disease]}:** "+'; '.join(pieces)+'.')
    lines+=['','Ưu điểm của LightGBM là mô tả được quan hệ phi tuyến/tương tác, nhưng lợi thế này phải được đối chiếu với metric thật ở từng bệnh. Poisson Regression đơn giản, ít tham số và dễ kiểm tra; không dùng kết quả thua/thắng để suy ra quan hệ nhân quả. Historical Mean rẻ, minh bạch và vẫn có thể tốt hơn khi dữ liệu thay đổi theo thời gian. Giữ toàn bộ kết quả bất lợi trong bảng.','','## Đoạn dùng trong luận văn','','“Thực nghiệm đối chứng được thực hiện trên năm nhóm bệnh được chọn phục vụ demo (ID169,170,165,6,176), với target là số lượt encounter bệnh viện trong14 ngày, giữ nguyên45 đặc trưng và split thời gian có purge13 ngày. Các mô hình được đánh giá trên cùng2.772 context TEST mỗi bệnh bằng MAE, RMSE và mean Poisson deviance. Historical Mean và Poisson Regression chỉ học TRAIN; preprocessing chỉ fit TRAIN và regularization được chọn bằng VALIDATION trước khi mở TEST. Để so sánh cùng lượng dữ liệu học, sử dụng artifact LightGBM TRAIN-only đã lưu; model final học TRAIN+VALIDATION được báo cáo riêng. Kết quả trong bảng thể hiện mức cải thiện hoặc suy giảm theo từng nhóm và chỉ số, không chứng minh LightGBM ưu việt trên toàn bộ221 bệnh hoặc độ tin cậy lâm sàng.”','','## Giới hạn và khả năng tái lập','','- Năm bệnh không phải mẫu ngẫu nhiên/đại diện221 bệnh; không suy rộng hoặc tuyên bố ý nghĩa thống kê.','- Target đếm lượt bệnh viện, không phải số trẻ duy nhất, incidence cộng đồng hoặc xác suất cá nhân.','- H14 overlap tạo phụ thuộc; không dùng số query như kích thước mẫu độc lập cho kiểm định.','- Weather lịch sử ở HCM, current weather dùng toàn ngày D; không giả định sẵn có đầu ngày hoặc dùng dữ liệu weather tương lai.','- TEST lịch sử đã xem; không dùng kết quả lần này để sửa recipe/model/baseline hoặc lựa chọn bệnh.','- Bản final có thêm dữ liệu fit nên không phải phép cô lập tác động thuật toán so với baseline TRAIN-only.','- Không có ablation nên không kết luận thời tiết gây cải thiện; không khẳng định clinical reliability.','- Không bắt buộc mở thêm thuật toán hoặc retrain để dùng bảng này trong luận văn. Nếu cần kết luận cho221 nhóm/external validation thì đó là phạm vi nghiên cứu khác.','','Xem README.md để chạy và verify; không overwrite kết quả đã có. Dữ liệu/predictions trung gian ở thư mục tạm riêng ngoài repo; không đưa lên Git.']
    with (out/'REPORT.md').open('x',encoding='utf-8') as f:f.write('\n'.join(lines)+'\n')

def run(out):
    config=json.loads((HERE/'config.json').read_text(encoding='utf-8'))
    assert config['baseline_fit_partition']=='train'
    for name in config['output_files']:assert not (out/name).exists(),f'Refuse overwrite: {out/name}'
    assert out==HERE or not out.is_relative_to(REPO),'Repeat outputs must be outside repo'
    out.mkdir(parents=True,exist_ok=True)
    temp=Path(tempfile.mkdtemp(prefix='count-v2-baseline-20261022-'))
    baseline=repository_snapshot();put_json(temp/'repository.before.json',baseline)
    assert baseline['index']=='','Index must be clean'
    guards={'network_calls':0,'database_connections':0,'lightgbm_training_calls':0}
    def no_network(*a,**k):guards['network_calls']+=1;raise RuntimeError('Offline experiment: network forbidden')
    socket.socket.connect=socket.socket.connect_ex=no_network
    def no_lgb(*a,**k):guards['lightgbm_training_calls']+=1;raise RuntimeError('Existing LightGBM inference only')
    lgb.train=lgb.engine.train=lgb.LGBMModel.fit=lgb.Booster.refit=lgb.Booster.update=no_lgb
    def audit_event(event,args):
        if event=='sqlite3.connect':guards['database_connections']+=1;raise RuntimeError('No database access in baseline experiment')
        if event=='open' and len(args)>2 and isinstance(args[0],(str,bytes,os.PathLike)):
            mode=args[1] or '';flags=args[2]
            writing=any(c in mode for c in 'wax+') or isinstance(flags,int) and bool(flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC))
            if writing:
                path=Path(os.fsdecode(args[0])).resolve()
                if not (path.is_relative_to(temp) or path.is_relative_to(out)):raise RuntimeError('Write outside experiment/private temp forbidden: '+str(path))
    sys.addaudithook(audit_event)
    print('Audit started; no baseline fitted and no TEST target parsed.',flush=True)
    dataset,final,candidate,runtime,locked=validate_input_metadata(config)
    ids={s:pd.read_csv(W/f'data/splits/{s}_query_ids.csv',dtype=str).query_id.tolist() for s in ('train','validation','test')}
    assert [len(ids[s]) for s in ids]==[12864,2748,2772]
    assert not(set(ids['train'])&set(ids['validation']) or set(ids['train'])&set(ids['test']) or set(ids['validation'])&set(ids['test']))
    full=pd.read_csv(W/'data/processed/contexts.csv.gz',dtype={'query_id':str})
    full['anchor_date']=pd.to_datetime(full.anchor_date)
    regenerated,split_meta=build_split_query_ids(full,split_anchor_dates_with_purge(full.anchor_date))
    assert all(regenerated[s].query_id.tolist()==ids[s] for s in ids)
    partitions={s:partition(dataset,ids[s]) for s in ('train','validation','test')}
    features=dataset['feature_order'];diseases=config['disease_ids']
    for s,c in partitions.items():
        assert len(ids[s])==len(set(ids[s]))
        encoded=c[features].copy()
        for col,mapping in dataset['category_mappings'].items():encoded[col]=encoded[col].map(mapping)
        assert np.isfinite(encoded.to_numpy(dtype=float)).all()
    weather=pd.read_csv(W/'data/interim/daily_weather.csv.gz')
    weather['date']=pd.to_datetime(weather.date)
    rebuilt,_,weather_cols=build_weather_features(weather)
    check=full[['anchor_date',*weather_cols]].merge(rebuilt,on='anchor_date',validate='many_to_one',suffixes=('_stored','_rebuilt'))
    weather_error=max(float(np.abs(check[col+'_stored']-check[col+'_rebuilt']).max()) for col in weather_cols)
    assert weather_error<=1e-9
    calendar=add_calendar_features(full[['anchor_date']])
    assert (calendar.month.to_numpy()==full.month.to_numpy()).all() and (calendar.season.to_numpy()==full.season.to_numpy()).all()
    for col in ('day_of_year_sin','day_of_year_cos'):np.testing.assert_allclose(calendar[col],full[col],atol=1e-14,rtol=1e-14)
    provenance=pd.read_csv(W/'data/interim/weather_date_provenance.csv.gz')
    for key in ('current','lookback_3d','lookback_7d'):
        assert (pd.to_datetime(provenance[key+'_end'])==pd.to_datetime(provenance.anchor_date)).all()
    assert (pd.to_datetime(provenance.lookback_7d_start)==pd.to_datetime(provenance.anchor_date)-pd.Timedelta(days=6)).all()
    train=partitions['train'];val=partitions['validation'];test=partitions['test']
    y=targets(ids['train'],diseases);yv=targets(ids['validation'],diseases)
    preproc=ColumnTransformer([('categorical',OneHotEncoder(handle_unknown='ignore',sparse_output=False),config['poisson_regression']['categorical_columns']),('numeric',StandardScaler(),[f for f in features if f not in config['poisson_regression']['categorical_columns']])],remainder='drop')
    X=preproc.fit_transform(train[features]);Xv=preproc.transform(val[features])
    assert list(preproc.feature_names_in_)==features and np.isfinite(X).all() and np.isfinite(Xv).all()
    scal=preproc.named_transformers_['numeric'];assert np.all(np.asarray(scal.n_samples_seen_)==len(train))
    val_rows=[];estimators={};fit_details=[]
    mean=[HistoricalMean().fit(train,y[:,i],config['historical_mean']['minimum_cell_queries']) for i in range(5)]
    started=time.perf_counter()
    with threadpool_limits(limits=config['threads']):
        for alpha in config['poisson_regression']['alpha_candidates']:
            models=[];scores=[]
            for i,disease in enumerate(diseases):
                est=PoissonRegressor(alpha=alpha,solver='lbfgs',max_iter=config['poisson_regression']['max_iter'],tol=config['poisson_regression']['tol'],fit_intercept=True,warm_start=False)
                with warnings.catch_warnings(record=True) as caught:
                    warnings.simplefilter('always');est.fit(X,y[:,i])
                assert not any(issubclass(w.category,ConvergenceWarning) for w in caught),f'Poisson convergence failure alpha={alpha} disease={disease}'
                assert not caught,[str(w.message) for w in caught]
                score=float(np.abs(est.predict(Xv)-yv[:,i]).mean());scores.append(score);models.append(est)
                fit_details.append({'disease_group_id':disease,'alpha':alpha,'iterations':int(est.n_iter_),'validation_MAE':score,'warnings':[]})
            val_rows.append({'alpha':alpha,'macro_validation_MAE':float(np.mean(scores))});estimators[alpha]=models
            print(json.dumps({'alpha':alpha,'validation_macro_MAE':np.mean(scores),'elapsed_seconds':time.perf_counter()-started}),flush=True)
    selected=min(val_rows,key=lambda r:(r['macro_validation_MAE'],-r['alpha']))['alpha']
    input_paths=[W/'data/processed/contexts.csv.gz',W/'data/processed/targets_count_h14.csv.gz',W/'data/processed/daily_cases.csv.gz',W/'data/interim/daily_weather.csv.gz',W/'data/interim/weather_date_provenance.csv.gz',W/'configs/dataset_config.json',W/'models/final_221/manifest.json',W/'models/phase2_candidates/poisson/manifest.json',W/'runtime_bundle/count_v2/manifest.json',*[W/f'data/splits/{s}_query_ids.csv' for s in ids]]
    protocol={'config_sha256':sha(HERE/'config.json'),'runner_sha256':sha(__file__),'selected_alpha':selected,'validation_candidates':val_rows,'fit_rows':len(train),'preprocessing_fit_rows':len(train),'all_baseline_fits_complete_before_TEST_target_read':True,'test_targets_read':False,'input_hashes':{p.relative_to(REPO).as_posix():sha(p) for p in input_paths},'ordered_query_hashes':{s:ordered_hash(v) for s,v in ids.items()},'fit_details':fit_details}
    put_json(out/'protocol_lock.json',protocol)
    print('Protocol locked. Now opening TEST targets for evaluation only.',flush=True)
    yt=targets(ids['test'],diseases)
    # Verify H14 against independent day-count reconstruction, including zero pairs.
    daily=pd.read_csv(W/'data/processed/daily_cases.csv.gz',dtype={'disease_group_id':str})
    daily=daily[daily.disease_group_id.isin(diseases)].copy()
    all_contexts=pd.concat(list(partitions.values()),ignore_index=True)
    all_contexts['anchor_date']=pd.to_datetime(all_contexts.anchor_date)
    rebuilt_targets=build_count_targets(daily,all_contexts)
    for s,actual in [('train',y),('validation',yv),('test',yt)]:
        rebuilt_y=target_matrix(rebuilt_targets[rebuilt_targets.query_id.isin(ids[s])],ids[s],diseases)
        assert np.array_equal(actual,rebuilt_y),f'H14 target mismatch {s}'
    Xt=preproc.transform(test[features]);assert np.isfinite(Xt).all()
    predictions={'historical_mean':np.column_stack([m.predict(test) for m in mean]),'poisson_regression':np.column_stack([m.predict(Xt) for m in estimators[selected]])}
    encoded=test[features].copy()
    for col,mapping in dataset['category_mappings'].items():encoded[col]=encoded[col].map(mapping)
    for variant,directory in [('lightgbm_train_only',W/'models/phase2_candidates/poisson'),('lightgbm_final',W/'runtime_bundle/count_v2/models')]:
        cols=[]
        for disease in diseases:
            booster=lgb.Booster(model_str=(directory/f'disease_{int(disease):03d}.txt').read_text(encoding='utf-8'))
            assert booster.feature_name()==features and booster.params['objective']=='poisson'
            pred=booster.predict(encoded,num_threads=2)
            np.testing.assert_allclose(pred,booster.predict(encoded,num_threads=2),rtol=1e-13,atol=1e-13)
            cols.append(pred)
        predictions[variant]=np.column_stack(cols)
    saved_path=W/'evaluation/phase2/predictions/test_final_predictions.npz'
    with np.load(saved_path,allow_pickle=False) as saved:
        assert saved['query_ids'].tolist()==ids['test']
        index=[saved['disease_ids'].tolist().index(d) for d in diseases]
        assert np.array_equal(saved['actual'][:,index],yt)
        parity=float(np.max(np.abs(saved['prediction'][:,index]-predictions['lightgbm_final'])))
        assert parity<=1e-10
    rows=[];macro={};pooled={}
    for model,pred in predictions.items():
        assert pred.shape==yt.shape and np.isfinite(pred).all() and (pred>=0).all()
        own=[]
        for i,disease in enumerate(diseases):
            row={'disease_group_id':disease,'model':model,'fit_partition':'train+validation' if model=='lightgbm_final' else 'train',**metrics(yt[:,i],pred[:,i],config['metrics']['poisson_prediction_floor'])}
            rows.append(row);own.append(row)
        macro[model]={k:float(np.mean([r[k] for r in own])) for k in ('MAE','RMSE','mean_poisson_deviance')}
        pooled[model]=metrics(yt.ravel(),pred.ravel(),config['metrics']['poisson_prediction_floor'])
    with (out/'metrics.csv').open('x',encoding='utf-8',newline='') as f:pd.DataFrame(rows).to_csv(f,index=False,float_format='%.15g',lineterminator='\n')
    np.savez_compressed(temp/'predictions.npz',actual=yt,query_ids=np.asarray(ids['test']),disease_ids=np.asarray(diseases),**predictions)
    names={r['disease_group_id']:r['disease_group_name'] for r in final['models'] if r['disease_group_id'] in diseases}
    audit={'dataset_split_verified':True,'raw_source_and_split_hashes_verified':True,'locked_inputs_verified':locked,'exact_feature_order':features,'disease_ids':diseases,'split_metadata_recomputed':split_meta,'h14_daily_reconstruction_exact':True,'weather_reconstruction_max_absolute_error':weather_error,'weather_max_date_relative_to_anchor':0,'preprocessor_training_rows':len(train),'encoded_glm_features':int(X.shape[1]),'saved_final_prediction_max_absolute_error':parity,'same_test_order_for_every_model':True,'test_queries':len(test),'test_positive_counts_by_disease':{d:int((yt[:,i]>0).sum()) for i,d in enumerate(diseases)},'guards':guards,'new_environment_packages_installed':False,'scratch_directory':str(temp)}
    summary={'status':'PASS_WITH_FINDINGS','date_local':config['date_local'],'selected_alpha':selected,'validation_alpha_scores':val_rows,'disease_names':names,'macro_definition':'Arithmetic mean of five per-disease metrics, equal weight1/5','macro_metrics':macro,'pooled_metrics':pooled,'versions':{'python':sys.version.split()[0],'numpy':np.__version__,'pandas':pd.__version__,'sklearn':sklearn.__version__,'lightgbm':lgb.__version__},'baseline_fit_partition':'train','deployed_lightgbm_fit_partition':'train+validation','no_post_test_fit_or_selection':True,'historical_test_already_examined':True,'baseline_fit_count':{'historical_mean':5,'poisson_regression':15},'existing_lightgbm_training_count':0,'scratch_predictions':str(temp/'predictions.npz'),'scratch_prediction_sha256':sha(temp/'predictions.npz'),'input_query_hashes':protocol['ordered_query_hashes']}
    put_json(out/'audit.json',audit);put_json(out/'summary.json',summary)
    write_report(out,config,summary,rows,audit)
    # Recharts is already installed in the frontend: local static chart export,
    # no package install, app source/server or patient data involved.
    render=subprocess.run(['node',str(HERE/'render_chart.mjs'),str(out),str(temp)],cwd=REPO,capture_output=True,text=True,encoding='utf-8',timeout=90)
    assert render.returncode==0,render.stdout+'\n'+render.stderr
    after=repository_snapshot();assert after==baseline,'Pre-existing file/index changed'
    assert all(v==0 for v in guards.values()),guards
    assert subprocess.run(['git','diff','--check'],cwd=REPO,capture_output=True).returncode==0
    closure={'real_db_changed':False,'application_source_changed':False,'new_experiment_files_created':True,'existing_models_changed':False,'lightgbm_retrained':False,'baselines_trained':True,'count_flags_changed':False,'env_changed':False,'eligibility_changed':False,'existing_files_overwritten_deleted':False,'git_index_changed':False,'external_network_used':False,'commit_created':False,'push_performed':False,'guard_counts':guards,'preexisting_files_hash_verified':len(baseline['files']),'real_db_sha256':sha(REPO/'seasonal_disease_backend/database.db'),'only_repository_output_directory':HERE.relative_to(REPO).as_posix(),'scratch_directory':str(temp),'git_diff_check':'PASS'}
    put_json(out/'safety_closure.json',closure)
    print(json.dumps({'status':'PASS_WITH_FINDINGS','output':str(out),'selected_alpha':selected,'macro':macro,'guards':guards,'protected_files':len(baseline['files'])},ensure_ascii=True),flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--output-dir',type=Path,default=HERE)
    args=parser.parse_args()
    run(args.output_dir.resolve())
