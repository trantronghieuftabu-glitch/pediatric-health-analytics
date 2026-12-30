"""Matched Numerical/Categorical experiments, separated from original artifacts."""
from common import *
import argparse

def run(family, smoke=False):
    block_network(); audit=read_json(EXP/'results/audit/weather_code_audit.json')
    assert audit['existing_models_weather_code'].startswith('NUMERICAL')
    all_ds=disease_ids(); ds=['169','6','1'] if smoke else all_ds
    directory=EXP/'models/experimental'/family/('smoke' if smoke else 'full')
    directory.mkdir(parents=True,exist_ok=True)
    if (directory/'manifest.json').exists(): raise RuntimeError('Completed experiment exists: refusing overwrite')
    context=load_contexts(family); ti=ids('train'); vi=ids('validation')
    train=context.loc[ti]; val=context.loc[vi]; mapping=train_mapping(train)
    known=sorted(set(train[WC].dropna().astype(int)))
    ytrain=load_counts(ti,ds); yval=load_counts(vi,ds)
    if family=='v3': ytrain=(ytrain>0).astype(np.uint8);yval=(yval>0).astype(np.uint8)
    frames={}
    for mode in ['numerical','categorical']:
        frames[mode]=(encode(train,mapping,mode=='categorical',known),encode(val,mapping,mode=='categorical',known))
    other=[x for x in feature_order() if x!=WC]
    for i in [0,1]:pd.testing.assert_frame_equal(frames['numerical'][i][other],frames['categorical'][i][other])
    if family=='v3':
        cfg=read_json(V3/'benchmarks/lightgbm_ovr_h3_h7_h14/benchmark_config.json')
        params=read_json(V3/'deployment/lightgbm_h14_weather/locked_config.json')['classifier'].copy()
        params['n_estimators']=cfg['n_estimators']; stopping=cfg['early_stopping_rounds']
    else:
        cfg=read_json(COUNT/'configs/phase2_candidate_configs.json')
        params=read_json(COUNT/'configs/phase2_selected_config.json')['shared_parameters'].copy()
        stopping=cfg['early_stopping']['rounds']
    recipe={'family':family,'scope':'smoke_3' if smoke else 'full_221','disease_ids':ds,'feature_order':feature_order(),
       'parameters':params,'early_stopping_rounds':stopping,'mapping_TRAIN_only':mapping,'known_weather_codes_TRAIN_only':known,
       'single_intended_difference':'categorical_feature adds weather_code_current, unseen weather codes map to missing -1 only in categorical mode',
       'validation_metric':'binary_logloss' if family=='v3' else 'original_count_MAE',
       'original_models':'reference only; not modified or copied','threshold_binary':.5,
       'test_used_for_selection':False,'lightgbm':lgb.__version__,
       'audit_sha256':sha(EXP/'results/audit/weather_code_audit.json')}
    write_json(directory/'recipe_before_training.json',recipe)
    predictions={mode:np.empty(yval.shape) for mode in frames};records=[];started=time.perf_counter()
    cls=lgb.LGBMClassifier if family=='v3' else lgb.LGBMRegressor
    for i,d in enumerate(ds):
        for mode,(X,Xv) in frames.items():
            cats=BASE_CATS+([WC] if mode=='categorical' else [])
            model=cls(**params)
            if family=='v3':eval_metric='binary_logloss'
            else:
                def eval_metric(y,p): return 'count_mae',float(np.abs(y-np.maximum(p,0)).mean()),False
            model.fit(X,ytrain[:,i],eval_set=[(Xv,yval[:,i])],eval_metric=eval_metric,categorical_feature=cats,
                      callbacks=[lgb.early_stopping(stopping,first_metric_only=True,verbose=False),lgb.log_evaluation(0)])
            best=int(model.best_iteration_);assert best>0
            predictions[mode][:,i]=model.booster_.predict(Xv,num_threads=params['n_jobs'])
            model_path=directory/f'validation_{mode}'/f'disease_{d}.txt';model_path.parent.mkdir(exist_ok=True)
            model_path.write_text(model.booster_.model_to_string(num_iteration=best),encoding='utf-8')
            actual=list(model.booster_.params['categorical_column']) if 'categorical_column' in model.booster_.params else [feature_order().index(x) for x in cats]
            reloaded=lgb.Booster(model_str=model_path.read_text(encoding='utf-8'))
            assert reloaded.feature_name()==feature_order()
            assert set(reloaded.params['categorical_feature'])==set(feature_order().index(x) for x in cats)
            records.append({'disease_group_id':d,'mode':mode,'best_iteration':best,'iteration_cap':params['n_estimators'],
                            'categorical_indices':reloaded.params['categorical_feature'],'validation_model_sha256':sha(model_path)})
        if (i+1)%20==0 or i==len(ds)-1:print(f'{family} selection {i+1}/{len(ds)} {time.perf_counter()-started:.1f}s',flush=True)
    validation={}
    for mode,pred in predictions.items():validation[mode]=metrics(yval,pred,family,ds)[0]
    primary='macro_F1' if family=='v3' else 'MAE'
    # Recommendation is frozen from validation only; Test can describe, not choose.
    delta=validation['categorical'][primary]-validation['numerical'][primary]
    preferred='categorical' if (delta>0 if family=='v3' else delta<0) else 'numerical' if delta!=0 else 'tie'
    lock={'recipe':recipe,'iterations':records,'validation':validation,'primary':primary,
          'validation_preferred':preferred,'test_used_for_selection':False,'locked_before_test':True}
    write_json(directory/'selection_lock.json',lock);lock_hash=sha(directory/'selection_lock.json')
    fit=pd.concat([train,val],ignore_index=True);yfit=np.concatenate([ytrain,yval]);models=[]
    for mode in frames:
        Xfit=encode(fit,mapping,mode=='categorical',known);cats=BASE_CATS+([WC] if mode=='categorical' else [])
        for i,d in enumerate(ds):
            best=next(x['best_iteration'] for x in records if x['mode']==mode and x['disease_group_id']==d)
            final=cls(**{**params,'n_estimators':best});final.fit(Xfit,yfit[:,i],categorical_feature=cats)
            path=directory/mode/f'disease_{d}.txt';path.parent.mkdir(exist_ok=True)
            path.write_text(final.booster_.model_to_string(),encoding='utf-8')
            saved=lgb.Booster(model_str=path.read_text(encoding='utf-8'))
            probe=frames[mode][1].iloc[:20]
            assert np.allclose(final.booster_.predict(probe),saved.predict(probe),rtol=0,atol=1e-12)
            models.append({'mode':mode,'disease_group_id':d,'path':str(path.relative_to(EXP)),'sha256':sha(path),'trees':saved.num_trees(),
                           'categorical_indices':saved.params['categorical_feature']})
        print(f'{family} final refit {mode} complete {len(ds)} models {time.perf_counter()-started:.1f}s',flush=True)
    assert sha(directory/'selection_lock.json')==lock_hash
    write_json(directory/'manifest.json',{'family':family,'research_only':True,'scope':recipe['scope'],'model_count':len(models),
       'models':models,'selection_lock_sha256':lock_hash,'source_hashes':audit['source_hashes'],
       'fit_query_count':len(fit),'validation_query_count':len(val),'test_loaded_in_training':False,'seconds':time.perf_counter()-started})
    dest=EXP/'results/predictions';dest.mkdir(exist_ok=True)
    np.savez_compressed(dest/f'{family}_{recipe["scope"]}_validation.npz',actual=yval,disease_ids=np.asarray(ds),query_ids=np.asarray(vi),**predictions)
    print(f'{family} TRAINING DONE; {len(models)} isolated models; validation preference {preferred}; TEST targets not loaded',flush=True)

if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('family',choices=['v3','count']);a.add_argument('--smoke',action='store_true');o=a.parse_args();run(o.family,o.smoke)
