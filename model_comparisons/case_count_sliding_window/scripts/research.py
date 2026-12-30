"""Offline research only. Reuse audited encoders/metrics, never application code."""
from pathlib import Path
import importlib.util
import json
import hashlib
import socket
import time
import sys
import numpy as np
import pandas as pd
import lightgbm as lgb

EXP = Path(__file__).resolve().parents[1]
ROOT = EXP.parents[1]
COUNT = ROOT / 'weather_disease_ai_count_v2'
WEATHER = EXP.parent / 'weather_code_experiment'
spec = importlib.util.spec_from_file_location('weather_research_helpers', WEATHER/'scripts/common.py')
wc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wc)
FEATURE = 'hospital_encounters_previous_14d'
SPLITS = ('train', 'validation', 'test')

def read(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def save(path, obj):
    path = Path(path).resolve()
    assert path.is_relative_to(EXP)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False)+'\n', encoding='utf-8')
def sha(path): return wc.sha(path)
def offline(): wc.block_network()
def context():
    c = wc.load_contexts('count')
    c['anchor_date'] = pd.to_datetime(c.anchor_date)
    return c
def daily():
    d = pd.read_csv(COUNT/'data/processed/daily_cases.csv.gz', dtype={'disease_group_id':str})
    d['date'] = pd.to_datetime(d.date)
    assert not d.duplicated(['date','age_group','gender','disease_group_id']).any()
    assert (d.case_count_day > 0).all() and (d.case_count_day % 1 == 0).all()
    return d
def covered_windows(anchors, observed_dates, lo, hi):
    """No zero-filling an unknown calendar day, before/after source bounds included."""
    known = set(pd.to_datetime(observed_dates))
    return np.array([all(D+pd.Timedelta(days=k) in known for k in range(lo,hi+1)) for D in pd.to_datetime(anchors)])
def window_counts(d, c, ds, lo=-14, hi=-1):
    """Identity-specific sums from DAILY counts, never from the H14 labels."""
    grid = pd.date_range(min(d.date.min(),c.anchor_date.min()+pd.Timedelta(days=lo)),
                         max(d.date.max(),c.anchor_date.max()+pd.Timedelta(days=hi)))
    start = ((c.anchor_date+pd.Timedelta(days=lo)-grid[0]).dt.days).to_numpy()
    stop = ((c.anchor_date+pd.Timedelta(days=hi+1)-grid[0]).dt.days).to_numpy()
    out = np.zeros((len(c),len(ds)),dtype=np.int64)
    for (age,gender), indexes in c.groupby(['age_group','gender']).indices.items():
        part = d[(d.age_group==age)&(d.gender==gender)&d.disease_group_id.isin(ds)]
        values = part.pivot(index='date',columns='disease_group_id',values='case_count_day').reindex(index=grid,columns=ds).fillna(0).to_numpy(dtype=np.int64)
        cumulative = np.vstack([np.zeros((1,len(ds)),dtype=np.int64),values.cumsum(axis=0)])
        out[indexes] = cumulative[stop[indexes]]-cumulative[start[indexes]]
    return out
def sources():
    paths = [COUNT/f'data/splits/{s}_query_ids.csv' for s in SPLITS]
    paths += [COUNT/'data/processed'/p for p in ['contexts.csv.gz','daily_cases.csv.gz','targets_count_h14.csv.gz','dataset_metadata.json']]
    paths += [COUNT/'configs'/p for p in ['dataset_config.json','phase2_selected_config.json','phase2_candidate_configs.json']]
    paths += [COUNT/'models/final_221/manifest.json']
    return {str(p.relative_to(ROOT)):sha(p) for p in paths}
def verify_sources(expected):
    assert all(sha(ROOT/k)==v for k,v in expected.items())
def dataset(splits=SPLITS):
    audit = read(EXP/'results/audit/data_audit.json'); verify_sources(audit['sources'])
    c=context(); ds=wc.disease_ids(); ids={s:audit['eligible_query_ids'][s] for s in splits}
    qi=sum(ids.values(),[]); c=c.loc[qi]
    z=np.load(EXP/'results/data/history.npz',allow_pickle=False)
    assert z['query_ids'].astype(str).tolist()==sum(audit['eligible_query_ids'].values(),[])
    positions={q:i for i,q in enumerate(z['query_ids'].astype(str))}
    hist=z['history'][[positions[q] for q in qi]]
    y=wc.load_counts(qi,ds)
    mapping=audit['mapping_train_only']; X=wc.encode(c,mapping,False)
    return audit,c,X,hist,y,ds,ids

def audit_data():
    offline(); c=context(); d=daily(); ds=wc.disease_ids()
    assert len(ds)==221 and len(wc.feature_order())==45
    original={s:wc.ids(s) for s in SPLITS}
    observed=d.date.unique(); full=pd.date_range(d.date.min(),d.date.max())
    missing=full.difference(observed)
    hist_ok=covered_windows(c.anchor_date,observed,-14,-1)
    label_ok=covered_windows(c.anchor_date,observed,0,13)
    eligible={s:[q for q in original[s] if hist_ok[c.index.get_loc(q)] and label_ok[c.index.get_loc(q)]] for s in SPLITS}
    qi=sum(eligible.values(),[]); kept=c.loc[qi]
    hist=window_counts(d,kept,ds)
    y=wc.load_counts(qi,ds)
    rebuilt=window_counts(d,kept,ds,0,13)
    assert np.array_equal(y,rebuilt), 'Independent H14 daily reconstruction mismatch'
    boundaries=[]
    for a,b in [('train','validation'),('validation','test')]:
        end=c.loc[original[a],'anchor_date'].max(); start=c.loc[original[b],'anchor_date'].min()
        assert (start-end).days==14 and end+pd.Timedelta(days=13)<start
        boundaries.append({'from':a,'to':b,'last_anchor':str(end.date()),'next_anchor':str(start.date()),'purged_days':13,
          'next_history_start':str((start-pd.Timedelta(days=14)).date()),'next_history_end':str((start-pd.Timedelta(days=1)).date()),
          'history_uses_observed_prior_split_or_purge_days':True})
    ntrain=len(eligible['train']); supports=(y[:ntrain]>0).sum(axis=0)
    # Smoke selection depends on TRAIN only; no Test metrics used.
    sorted_i=np.argsort(supports,kind='stable'); smoke=[ds[sorted_i[-1]],ds[sorted_i[len(ds)//2]],ds[sorted_i[0]]]
    assert len(set(smoke))==3
    mapping=wc.train_mapping(c.loc[eligible['train']])
    for s in SPLITS: assert eligible[s] and set(eligible[s]).issubset(original[s])
    train_table=pd.DataFrame({'disease_group_id':ds,'train_nonzero_queries':supports,'train_target_mean':y[:ntrain].mean(axis=0)})
    train_table['train_support_band']=pd.cut(supports,[-1,50,500,2000,100000],labels=['very_low','low','medium','high']).astype(str)
    (EXP/'results/data').mkdir(parents=True,exist_ok=True)
    np.savez_compressed(EXP/'results/data/history.npz',history=hist,query_ids=np.asarray(qi),disease_ids=np.asarray(ds))
    (EXP/'results/metrics').mkdir(parents=True,exist_ok=True)
    train_table.to_csv(EXP/'results/metrics/train_support.csv',index=False)
    excluded=[]
    for s in SPLITS:
        for q in original[s]:
            i=c.index.get_loc(q)
            if q not in set(eligible[s]): excluded.append({'query_id':q,'split':s,'anchor_date':str(c.loc[q,'anchor_date'].date()),'history_unknown':not bool(hist_ok[i]),'target_unknown':not bool(label_ok[i])})
    pd.DataFrame(excluded).to_csv(EXP/'results/audit/excluded_contexts.csv',index=False)
    sample=[]
    # Verify direct inclusive endpoints at every split boundary and selected groups.
    for s in SPLITS:
        for q in [eligible[s][0],eligible[s][-1]]:
            row=c.loc[q]; D=row.anchor_date
            for disease in smoke:
                subset=d[(d.age_group==row.age_group)&(d.gender==row.gender)&(d.disease_group_id==disease)&d.date.between(D-pd.Timedelta(days=14),D-pd.Timedelta(days=1))]
                value=int(subset.case_count_day.sum()); assert value==hist[qi.index(q),ds.index(disease)]
                sample.append({'split':s,'query_id':q,'D':str(D.date()),'age_group':row.age_group,'gender':row.gender,'disease_group_id':disease,'start':str((D-pd.Timedelta(days=14)).date()),'end':str((D-pd.Timedelta(days=1)).date()),'history_sum':value})
    audit={'status':'PASS_WITH_FINDINGS','date':'2026-11-04','sources':sources(),'daily_rows':len(d),'source_start':str(d.date.min().date()),'source_end':str(d.date.max().date()),
      'unknown_calendar_days':missing.strftime('%Y-%m-%d').tolist(),'original_counts':{s:len(original[s]) for s in SPLITS},'eligible_counts':{s:len(eligible[s]) for s in SPLITS},
      'eligible_query_ids':eligible,'excluded_count':len(excluded),'disease_count':len(ds),'M2_features':wc.feature_order(),'M3_features':wc.feature_order()+[FEATURE],
      'mapping_train_only':mapping,'smoke_diseases_train_only':smoke,'train_zero_support_ids':[ds[i] for i in np.flatnonzero(supports==0)],'purge_checks':boundaries,'boundary_examples':sample,
      'independent_H14_daily_rebuild_pairs':int(y.size),'independent_H14_max_error':int(np.max(np.abs(y-rebuilt))),
      'reporting_latency':'UNKNOWN: retrospective assumption all D-1 records are available at D; no ingestion timestamps to verify',
      'sparse_zero_assumption':'On globally observed dates only, an absent disease/age/gender row is zero under existing complete-export aggregate contract; completeness cannot be independently certified',
      'unknown_day_handling':'Exclude context if any date in D-14..D+13 has no global record or is outside observed bounds. No zero imputation of unknown windows.',
      'weather_timing':'Original whole-day D weather retained; retrospective daily-aggregate protocol, not validated real-time morning forecasting',
      'scenario':'Rolling daily updated observed counts; NOT one-shot forecast across whole Test period',
      'test_selection':False,'matched_control_required':bool(len(excluded))}
    save(EXP/'results/audit/data_audit.json',audit)
    print({k:audit[k] for k in ['original_counts','eligible_counts','excluded_count','smoke_diseases_train_only','train_zero_support_ids','independent_H14_max_error']},flush=True)

def train(smoke=False):
    offline(); audit,c,X,hist,y,ds,ids=dataset(('train','validation'))
    assert not audit['train_zero_support_ids'], 'No evidence for fitting Poisson to all 221 after filtering'
    directory=EXP/'models/experimental'/('smoke' if smoke else 'full')
    assert not (directory/'manifest.json').exists(), 'Refusing overwrite completed training'
    directory.mkdir(parents=True,exist_ok=True)
    selected=audit['smoke_diseases_train_only'] if smoke else ds
    params=read(COUNT/'configs/phase2_selected_config.json')['shared_parameters']
    stopping=read(COUNT/'configs/phase2_candidate_configs.json')['early_stopping']['rounds']
    n=len(ids['train']); records=[]; t=time.perf_counter()
    recipe={'models':['M2_matched_45','M3_history_46'],'params':params,'stopping':stopping,'validation_metric':'original_count_MAE',
      'seed':42,'test_used_for_selection':False,'test_loaded':False,'history_window':[-14,-1],'sources':audit['sources'],
      'mapping':audit['mapping_train_only'],'disease_ids':selected,'feature_names':{'M2_matched_45':list(X.columns),'M3_history_46':list(X.columns)+[FEATURE]},
      'train_queries':n,'validation_queries':len(ids['validation']),'lightgbm':lgb.__version__}
    save(directory/'recipe_before_training.json',recipe)
    val_predictions={mode:np.empty((len(ids['validation']),len(selected))) for mode in recipe['models']}
    for j,disease in enumerate(selected):
        i=ds.index(disease)
        for mode in recipe['models']:
            frame=X.copy()
            if mode=='M3_history_46': frame[FEATURE]=hist[:,i]
            ts=time.perf_counter(); model=lgb.LGBMRegressor(**params)
            def mae(target,pred): return 'count_mae',float(np.abs(target-np.maximum(pred,0)).mean()),False
            model.fit(frame.iloc[:n],y[:n,i],eval_set=[(frame.iloc[n:],y[n:,i])],eval_metric=mae,categorical_feature=wc.BASE_CATS,
                      callbacks=[lgb.early_stopping(stopping,first_metric_only=True,verbose=False),lgb.log_evaluation(0)])
            best=int(model.best_iteration_); assert 1<=best<=1000
            val_predictions[mode][:,j]=model.booster_.predict(frame.iloc[n:],num_threads=4)
            path=directory/f'validation_{mode}'/f'disease_{disease}.txt'; path.parent.mkdir(exist_ok=True)
            path.write_text(model.booster_.model_to_string(num_iteration=best),encoding='utf-8')
            records.append({'mode':mode,'disease_group_id':disease,'best_iteration':best,'selection_seconds':time.perf_counter()-ts,'validation_sha256':sha(path)})
        if (j+1)%20==0 or j==len(selected)-1: print('Selection',j+1,'/',len(selected),round(time.perf_counter()-t,1),'s',flush=True)
    lock={'recipe':recipe,'iterations':records,'validation':{m:wc.metrics(y[n:,[ds.index(d) for d in selected]],p,'count',selected)[0] for m,p in val_predictions.items()},'locked_before_test':True,'test_used_for_selection':False}
    save(directory/'selection_lock.json',lock); lock_sha=sha(directory/'selection_lock.json'); models=[]
    for j,disease in enumerate(selected):
        i=ds.index(disease)
        for mode in recipe['models']:
            frame=X.copy()
            if mode=='M3_history_46': frame[FEATURE]=hist[:,i]
            best=next(r['best_iteration'] for r in records if r['disease_group_id']==disease and r['mode']==mode)
            ts=time.perf_counter(); final=lgb.LGBMRegressor(**{**params,'n_estimators':best}); final.fit(frame,y[:,i],categorical_feature=wc.BASE_CATS)
            path=directory/mode/f'disease_{disease}.txt';path.parent.mkdir(exist_ok=True)
            path.write_text(final.booster_.model_to_string(),encoding='utf-8')
            loaded=lgb.Booster(model_str=path.read_text(encoding='utf-8'))
            assert loaded.feature_name()==recipe['feature_names'][mode] and set(loaded.params['categorical_feature'])=={0,1,3}
            assert np.allclose(loaded.predict(frame.iloc[-10:],num_threads=4),final.booster_.predict(frame.iloc[-10:],num_threads=4),rtol=0,atol=1e-12)
            models.append({'mode':mode,'disease_group_id':disease,'path':str(path.relative_to(EXP)),'sha256':sha(path),'best_iteration':best,'refit_seconds':time.perf_counter()-ts})
        if (j+1)%20==0 or j==len(selected)-1: print('Refit',j+1,'/',len(selected),round(time.perf_counter()-t,1),'s',flush=True)
    assert sha(directory/'selection_lock.json')==lock_sha
    save(directory/'manifest.json',{'model_count':len(models),'models':models,'selection_lock_sha256':lock_sha,'sources':audit['sources'],'seconds':time.perf_counter()-t,'test_loaded_in_training':False})
    print('TRAIN PASS',len(models),flush=True)

def evaluate():
    offline(); audit,c,X,hist,y,ds,ids=dataset(); n=len(ids['train']); nv=len(ids['validation']); nt=n+nv
    full=EXP/'models/experimental/full'; manifest=read(full/'manifest.json'); lock=read(full/'selection_lock.json')
    assert manifest['model_count']==442 and manifest['selection_lock_sha256']==sha(full/'selection_lock.json') and lock['locked_before_test']
    preds={}; inference={}
    # M2 original is referenced, never fitted/copied/replaced.
    for mode in ['M2_original_45','M2_matched_45','M3_history_46']:
        pred=np.empty(y.shape);start=time.perf_counter()
        for i,disease in enumerate(ds):
            frame=X.copy()
            if mode=='M3_history_46': frame[FEATURE]=hist[:,i]
            if mode=='M2_original_45':
                path,row=wc.original_model('count',disease); assert sha(path)==row['model_sha256']
                frame=wc.encode(c,wc.original_mapping('count'),False)
            else:
                row=next(r for r in manifest['models'] if r['mode']==mode and r['disease_group_id']==disease)
                path=EXP/row['path']; assert sha(path)==row['sha256']
            model=lgb.Booster(model_str=path.read_text(encoding='utf-8')); pred[:,i]=model.predict(frame,num_threads=4)
        assert np.isfinite(pred).all() and (pred>0).all();preds[mode]=pred;inference[mode]={'seconds':time.perf_counter()-start,'queries':len(c),'models':221,'includes_model_load_and_frame_build':True}
        print(mode,'inference complete',flush=True)
    preds['Naive_previous14']=hist.astype(float)
    # Final refits have seen Validation: do NOT report their in-sample Validation
    # predictions as holdout scores. Use the frozen selection-stage metrics.
    rows=[{'partition':'validation_selection','model':mode,**values} for mode,values in lock['validation'].items()];per=[]
    for s,sl in [('test',slice(nt,None))]:
        for mode,pred in preds.items():
            agg,groups=wc.metrics(y[sl],pred[sl],'count',ds); rows.append({'partition':s,'model':mode,**agg})
            per.extend({'partition':s,'model':mode,**g} for g in groups)
    pd.DataFrame(rows).to_csv(EXP/'results/metrics/summary.csv',index=False)
    pd.DataFrame(per).to_csv(EXP/'results/metrics/per_disease.csv',index=False)
    p=EXP/'results/predictions';p.mkdir(exist_ok=True)
    np.savez_compressed(p/'test.npz',actual=y[nt:],history=hist[nt:],query_ids=np.asarray(ids['test']),disease_ids=np.asarray(ds),**{k:v[nt:] for k,v in preds.items()})
    save(EXP/'results/metrics/timing.json',{'training_seconds':manifest['seconds'],'inference_all_eligible_contexts':inference,'original_M2_training':'Not retrained; original historical timing not measured here'})
    # Original archive parity ensures actual M2, aligned by query AND disease.
    archived=np.load(COUNT/'evaluation/phase2/predictions/test_final_predictions.npz',allow_pickle=False)
    aq={str(q):i for i,q in enumerate(archived['query_ids'])};ad={str(d):i for i,d in enumerate(archived['disease_ids'])}
    old=archived['prediction'][np.ix_([aq[q] for q in ids['test']],[ad[d] for d in ds])]
    error=float(np.max(np.abs(old-preds['M2_original_45'][nt:])))
    assert error<1e-10
    save(EXP/'results/audit/evaluation.json',{'original_archive_max_error':error,'same_test_queries':True,'same_221_order':True,'configuration_changed_after_test':False,'selection_lock_sha256':sha(full/'selection_lock.json')})
    print(pd.DataFrame(rows)[['partition','model','MAE','NDCG@5','Precision@5','Recall@5']].to_string(index=False),flush=True)

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('step',choices=['audit','smoke','train','evaluate']);o=parser.parse_args()
    {'audit':audit_data,'smoke':lambda:train(True),'train':train,'evaluate':evaluate}[o.step]()
