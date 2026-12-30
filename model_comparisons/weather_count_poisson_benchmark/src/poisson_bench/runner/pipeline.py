from pathlib import Path
import time
import gc
import numpy as np
import pandas as pd
from ..common import EXPERIMENT,ROOT,M2,ALGORITHMS,read_json,save_json,sha,offline,versions,config,model_config,output
from ..dataset.shared import M2Dataset
from ..models import ADAPTERS
from ..evaluation.metrics import evaluate,choose_trial,verify_refit

def assert_alignment(expected_queries,expected_diseases,pred_queries,pred_diseases):
    if tuple(expected_queries)!=tuple(pred_queries) or tuple(expected_diseases)!=tuple(pred_diseases):
        raise ValueError('Actual/prediction query/disease order mismatch; do not silently align by position')

def prediction_file(path,y,p,queries,diseases,model,split):
    evaluate(y,p,queries,diseases)
    path=output(path)
    if path.exists():raise FileExistsError('Prediction artifact already exists')
    np.savez_compressed(path,actual=y,prediction=p,query_ids=np.asarray(queries),disease_ids=np.asarray(diseases),model=np.asarray(model),split=np.asarray(split))

def long_prediction(path,y,p,queries,diseases,model,split):
    path=output(path)
    if path.exists():raise FileExistsError('Normalized prediction file already exists')
    rows=pd.DataFrame({'query_id':np.repeat(queries,len(diseases)),'disease_group_id':np.tile(diseases,len(queries)),
      'actual_count_h14':y.reshape(-1),'predicted_count_h14':p.reshape(-1),'model':model,'split':split})
    if rows.duplicated(['query_id','disease_group_id']).any():raise ValueError('Duplicate normalized prediction')
    rows.to_csv(path,index=False,compression='gzip')

def root_for(run):
    if not run or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in run):raise ValueError('Unsafe run name')
    return EXPERIMENT/'artifacts/runs'/run

def train(run,smoke=False):
    offline();base=root_for(run)
    if list((EXPERIMENT/'artifacts/runs').glob('*/test_evaluation_lock.json')):
        raise RuntimeError('Test has already been opened in this benchmark; further selection/training forbidden')
    if base.exists():raise FileExistsError('Run exists; choose a NEW run ID. Never overwrite scientific artifacts.')
    base.mkdir(parents=True)
    ds=M2Dataset();tr=ds.load('train');va=ds.load('validation');cfg=config();all_ids=list(tr.disease_ids)
    support=(tr.target>0).sum(axis=0);ordered=np.argsort(support,kind='stable')
    ids=[all_ids[ordered[-1]],all_ids[ordered[len(ordered)//2]],all_ids[ordered[0]]] if smoke else all_ids
    positions=[all_ids.index(d) for d in ids];yt=tr.target[:,positions];yv=va.target[:,positions]
    manifest_hash=sha(EXPERIMENT/'data/shared/manifest.json')
    config_hashes={str(p.relative_to(EXPERIMENT)):sha(p) for p in sorted((EXPERIMENT/'configs').glob('*.json'))}
    source_hashes={str(p.relative_to(EXPERIMENT)):sha(p) for p in (EXPERIMENT/'src').rglob('*.py')}
    recipe={'scope':'smoke_3' if smoke else 'full_221','disease_ids':ids,'dataset_manifest_sha256':manifest_hash,'config':cfg,
      'config_hashes':config_hashes,'source_hashes':source_hashes,'versions':versions(),'selection_splits':['train','validation'],
      'Test_targets_parsed':False,'native_category_semantics':'same raw information; LightGBM native integer category, XGBoost fixed pandas categories, CatBoost raw strings with has_time=True',
      'time_order':'Original M2 query order, chronological anchors; no shuffling of rows'}
    save_json(base/'recipe_before_training.json',recipe,exclusive=True)
    trials=[];detail=[];records=[];prepared={};start=time.perf_counter();baseline_parity=None
    for algorithm in ALGORITHMS:
        conf=model_config(algorithm)
        if len(conf['trials'])!=cfg['candidates_per_algorithm']:raise ValueError('Unequal tuning opportunities')
        encoder=ADAPTERS[algorithm](conf['trials'][0]['params'],ds.mapping,ds.order)
        X=encoder.encode(tr.raw);Xv=encoder.encode(va.raw);prepared[algorithm]=(X,Xv)
        for trial in conf['trials']:
            pred=np.empty(yv.shape);trial_start=time.perf_counter();rows=[]
            for j,disease in enumerate(ids):
                ts=time.perf_counter();adapter=ADAPTERS[algorithm](trial['params'],ds.mapping,ds.order)
                best=adapter.select(X,yt[:,j],Xv,yv[:,j],cfg['max_rounds'],cfg['early_stopping_rounds'])
                if not 1<=best<=cfg['max_rounds']:raise ValueError('Invalid selected iteration')
                pred[:,j]=adapter.predict(Xv)
                path=base/f'selection/{algorithm}/{trial["name"]}/disease_{disease}{adapter.extension}';adapter.save(path)
                loaded=ADAPTERS[algorithm](trial['params'],ds.mapping,ds.order);loaded.load(path)
                error=float(np.max(np.abs(loaded.predict(Xv.iloc[:32])-adapter.predict(Xv.iloc[:32]))))
                if error>1e-10:raise ValueError('Native save/reload prediction mismatch')
                row={'algorithm':algorithm,'trial':trial['name'],'disease_group_id':disease,'best_iteration':best,'seconds':time.perf_counter()-ts,
                  'path':str(path.relative_to(EXPERIMENT)),'sha256':sha(path),'reload_max_error':error}
                rows.append(row);detail.append(row)
                if (j+1)%25==0 or j==len(ids)-1:print(algorithm,trial['name'],'selection',j+1,'/',len(ids),round(time.perf_counter()-trial_start,1),'s',flush=True)
                del adapter,loaded
            metrics,_,_=evaluate(yv,pred,va.query_ids,ids)
            prediction_file(base/f'predictions/validation_{algorithm}_{trial["name"]}.npz',yv,pred,va.query_ids,ids,algorithm,'validation_selection')
            trials.append({'algorithm':algorithm,'trial':trial['name'],'params':trial['params'],'metrics':metrics,'seconds':time.perf_counter()-trial_start,'iterations':rows})
            # Compatibility check is on original TRAIN-only validation candidate,
            # before Test; original models never fitted or changed here.
            if algorithm=='lightgbm' and trial['name']=='m2_depth4':
                old=np.load(M2/'evaluation/phase2/predictions/validation_poisson.npz',allow_pickle=False)
                assert_alignment(va.query_ids,all_ids,old['query_ids'].astype(str),old['disease_ids'].astype(str))
                baseline_parity=float(np.max(np.abs(old['prediction'][:,positions]-pred)))
                if baseline_parity>1e-10:raise ValueError('Important M2 LightGBM validation incompatibility; STOP')
                original=read_json(M2/'configs/phase2_selected_config.json')['best_iteration']
                if any(r['best_iteration']!=original[r['disease_group_id']] for r in rows):raise ValueError('M2 selected iterations changed')
                if not smoke:
                    historical=read_json(M2/'evaluation/phase3/ranking_rule_lock.json')['validation_metrics']['NDCG_at_5']
                    if abs(metrics['NDCG@5']-historical)>1e-12:raise ValueError('Ranking definition differs from locked M2 NDCG')
            save_json(base/f'selection/{algorithm}/{trial["name"]}/manifest.json',{'models':rows,'params':trial['params'],'metrics':metrics,'Test_used':False},exclusive=True)
    chosen={algorithm:choose_trial([t for t in trials if t['algorithm']==algorithm]) for algorithm in ALGORITHMS}
    recommended=max(ALGORITHMS,key=lambda alg:(chosen[alg]['metrics']['NDCG@5'],-chosen[alg]['metrics']['MAE']))
    selection={'stage':'SELECTION_LOCKED','dataset_manifest_sha256':manifest_hash,'recipe_sha256':sha(base/'recipe_before_training.json'),
      'chosen':chosen,'recommended_by_validation':recommended,'config_hashes':config_hashes,'disease_ids':ids,
      'lightgbm_m2_validation_max_error':baseline_parity,'early_stopping_metric':'Expected-count MAE for ALL algorithms',
      'Test_used_for_selection':False,'access_log':ds.access_log,'scope':recipe['scope']}
    save_json(base/'selection_lock.json',selection,exclusive=True);selection_sha=sha(base/'selection_lock.json')
    for algorithm in ALGORITHMS:
        X,Xv=prepared[algorithm];Xfit=pd.concat([X,Xv],ignore_index=True);yfit=np.concatenate([yt,yv])
        trial=chosen[algorithm];t=time.perf_counter()
        for j,disease in enumerate(ids):
            ts=time.perf_counter();best=trial['iterations'][j]['best_iteration']
            if trial['iterations'][j]['disease_group_id']!=disease:raise ValueError('Selected iteration association mismatch')
            adapter=ADAPTERS[algorithm](trial['params'],ds.mapping,ds.order);adapter.refit(Xfit,yfit[:,j],best)
            path=base/f'final/{algorithm}/disease_{disease}{adapter.extension}';adapter.save(path)
            loaded=ADAPTERS[algorithm](trial['params'],ds.mapping,ds.order);loaded.load(path)
            error=float(np.max(np.abs(adapter.predict(Xv.iloc[:32])-loaded.predict(Xv.iloc[:32]))))
            if error>1e-10:raise ValueError('Final reload mismatch')
            record={'algorithm':algorithm,'disease_group_id':disease,'best_iteration':best,'params':trial['params'],
              'path':str(path.relative_to(EXPERIMENT)),'sha256':sha(path),'seconds':time.perf_counter()-ts,
              'fit_splits':['train','validation'],'early_stopping':False,'iterations_source':'validation_lock','reload_max_error':error}
            verify_refit(record);records.append(record)
            if (j+1)%25==0 or j==len(ids)-1:print(algorithm,'final refit',j+1,'/',len(ids),round(time.perf_counter()-t,1),'s',flush=True)
            del adapter,loaded
        gc.collect()
    if sha(base/'selection_lock.json')!=selection_sha:raise ValueError('Selection lock changed during refit')
    final={'stage':'FINAL_REFITS_COMPLETE','dataset_manifest_sha256':manifest_hash,'selection_lock_sha256':selection_sha,
      'models':records,'final_models':len(records),'selection_models':len(detail),'Test_used':False,'access_log':ds.access_log,
      'fit_rule':cfg['final_refit'],'seconds':time.perf_counter()-start,'scope':recipe['scope']}
    save_json(base/'final_lock.json',final,exclusive=True)
    pd.DataFrame([{k:r[k] for k in ['algorithm','trial','seconds']}|r['metrics'] for r in trials]).to_csv(base/'validation_summary.csv',index=False)
    save_json(base/'all_trials.json',trials,exclusive=True)
    print('TRAINING COMPLETE',len(detail),'selection +',len(records),'final models; recommended on Validation:',recommended,flush=True)

def evaluate_test(run):
    offline();base=root_for(run)
    if (base/'test_evaluation_lock.json').exists():raise FileExistsError('Test already opened; use saved predictions for analysis')
    final=read_json(base/'final_lock.json');selection=read_json(base/'selection_lock.json')
    if final['scope']!='full_221' or final['final_models']!=663:raise ValueError('Only complete full221 x3 can open Test')
    if final['selection_lock_sha256']!=sha(base/'selection_lock.json'):raise ValueError('Selection lock changed')
    for rel,h in selection['config_hashes'].items():
        if sha(EXPERIMENT/rel)!=h:raise ValueError('Config changed after selection')
    for record in final['models']:
        verify_refit(record)
        if sha(EXPERIMENT/record['path'])!=record['sha256']:raise ValueError('Final model hash mismatch')
    save_json(base/'test_evaluation_lock.json',{'stage':'TEST_OPEN_AUTHORIZED','final_lock_sha256':sha(base/'final_lock.json'),
      'selection_lock_sha256':sha(base/'selection_lock.json'),'recommended_before_Test':selection['recommended_by_validation'],
      'no_further_training_or_tuning':True},exclusive=True)
    ds=M2Dataset();data=ds.load('test',test_lock=base/'final_lock.json');ids=list(data.disease_ids)
    summary=[];per=[];query_metrics=[];times={}
    for algorithm in ALGORITHMS:
        params=selection['chosen'][algorithm]['params'];encoder=ADAPTERS[algorithm](params,ds.mapping,ds.order);X=encoder.encode(data.raw)
        pred=np.empty(data.target.shape);start=time.perf_counter()
        records=[r for r in final['models'] if r['algorithm']==algorithm]
        assert_alignment(data.query_ids,ids,data.query_ids,[r['disease_group_id'] for r in records])
        for i,record in enumerate(records):
            adapter=ADAPTERS[algorithm](params,ds.mapping,ds.order);adapter.load(EXPERIMENT/record['path']);pred[:,i]=adapter.predict(X)
        times[algorithm]=time.perf_counter()-start
        metrics,groups,ndcg=evaluate(data.target,pred,data.query_ids,ids)
        summary.append({'algorithm':algorithm,'selected_trial':selection['chosen'][algorithm]['trial'],'partition':'test',**metrics})
        per.extend({'algorithm':algorithm,**r} for r in groups)
        query_metrics.extend({'algorithm':algorithm,'query_id':q,'NDCG@5':None if np.isnan(v) else float(v)} for q,v in zip(data.query_ids,ndcg))
        prediction_file(base/f'predictions/test_{algorithm}.npz',data.target,pred,data.query_ids,ids,algorithm,'test')
        long_prediction(base/f'predictions/test_{algorithm}_long.csv.gz',data.target,pred,data.query_ids,ids,algorithm,'test')
        print(algorithm,'TEST',metrics['NDCG@5'],metrics['MAE'],flush=True)
    # Original M2 is an external reference, NOT a fourth trained algorithm.
    reference=np.load(M2/'evaluation/phase2/predictions/test_final_predictions.npz',allow_pickle=False)
    assert_alignment(data.query_ids,ids,reference['query_ids'].astype(str),reference['disease_ids'].astype(str))
    if not np.array_equal(data.target,reference['actual']):raise ValueError('Actual targets differ from original M2 Test')
    reference_metrics,_,_=evaluate(data.target,reference['prediction'],data.query_ids,ids)
    save_json(base/'test_results.json',{'summary':summary,'original_M2_reference_metrics':reference_metrics,
      'reference_role':'Saved original M2 Test predictions, never retrained; reference only','recommended_by_validation':selection['recommended_by_validation'],
      'inference_seconds_including_load':times,'Test_access_log':ds.access_log,'historical_Test_previously_used':True,
      'selection_changed_after_Test':False},exclusive=True)
    pd.DataFrame(summary).to_csv(base/'test_summary.csv',index=False)
    pd.DataFrame(per).to_csv(base/'test_per_disease.csv',index=False)
    pd.DataFrame(query_metrics).to_csv(base/'test_query_ranking.csv',index=False)
    print('FINAL TEST COMPLETE; no further selection/training authorized',flush=True)

def stability(run):
    """Repeat nine selected real-data smoke refits before Test; no score selection."""
    offline();base=root_for(run)
    if list((EXPERIMENT/'artifacts/runs').glob('*/test_evaluation_lock.json')):raise RuntimeError('Real-data refits forbidden after Test')
    if (base/'stability.json').exists():raise FileExistsError('Stability evidence already exists')
    final=read_json(base/'final_lock.json');selection=read_json(base/'selection_lock.json')
    if final['scope']!='smoke_3':raise ValueError('Use the preselected three Train-support smoke diseases')
    ds=M2Dataset();tr=ds.load('train');va=ds.load('validation');records=[]
    for algorithm in ALGORITHMS:
        params=selection['chosen'][algorithm]['params'];adapter=ADAPTERS[algorithm](params,ds.mapping,ds.order)
        X=adapter.encode(tr.raw);Xv=adapter.encode(va.raw);Xfit=pd.concat([X,Xv],ignore_index=True)
        for row in [r for r in final['models'] if r['algorithm']==algorithm]:
            i=ds.diseases.index(row['disease_group_id']);frozen=ADAPTERS[algorithm](params,ds.mapping,ds.order);frozen.load(EXPERIMENT/row['path'])
            repeated=ADAPTERS[algorithm](params,ds.mapping,ds.order);t=time.perf_counter()
            repeated.refit(Xfit,np.concatenate([tr.target[:,i],va.target[:,i]]),row['best_iteration'])
            error=float(np.max(np.abs(frozen.predict(Xv)-repeated.predict(Xv))))
            if error>1e-10 or sha(EXPERIMENT/row['path'])!=row['sha256']:raise ValueError('Same-seed reproducibility failed')
            records.append({'algorithm':algorithm,'disease_group_id':row['disease_group_id'],'max_abs_prediction_error':error,'repeat_fit_seconds':time.perf_counter()-t})
        print(algorithm,'real-data same-seed stability PASS',flush=True)
    save_json(base/'stability.json',{'status':'PASS','repeat_fit_count':len(records),'Test_used':False,'records':records},exclusive=True)
