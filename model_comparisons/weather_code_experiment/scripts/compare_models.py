"""Evaluate locked, completed fits; no training and no configuration selection here."""
from common import *

def run():
    block_network()
    # Refuse to open TEST targets before both independent families finish fitting.
    for family in ['v3','count']:
        directory=EXP/'models/experimental'/family/'full'
        m=read_json(directory/'manifest.json')
        assert m['model_count']==442 and m['test_loaded_in_training'] is False
        assert sha(directory/'selection_lock.json')==m['selection_lock_sha256']
    disease=disease_ids(); query=ids('test'); ycounts=load_counts(query,disease)
    frozen={};summaries=[];per=[];all_checks={};weather_slices=[]
    for family in ['v3','count']:
        directory=EXP/'models/experimental'/family/'full'
        m=read_json(directory/'manifest.json');lock=read_json(directory/'selection_lock.json');recipe=lock['recipe']
        contexts=load_contexts(family).loc[query]
        y=(ycounts>0).astype(np.uint8) if family=='v3' else ycounts
        scores={name:np.empty(y.shape) for name in ['original','numerical','categorical']}
        inputs={mode:encode(contexts,recipe['mapping_TRAIN_only'],mode=='categorical',recipe['known_weather_codes_TRAIN_only']) for mode in ['numerical','categorical']}
        orig_X=encode(contexts,original_mapping(family))
        for i,d in enumerate(disease):
            p,_=original_model(family,d)
            scores['original'][:,i]=lgb.Booster(model_str=p.read_text(encoding='utf-8')).predict(orig_X,num_threads=4)
            for mode in ['numerical','categorical']:
                row=next(row for row in m['models'] if row['mode']==mode and row['disease_group_id']==d)
                p=EXP/row['path'];assert sha(p)==row['sha256']
                model=lgb.Booster(model_str=p.read_text(encoding='utf-8'))
                expected=[0,1,3]+([6] if mode=='categorical' else [])
                assert set(model.params['categorical_feature'])==set(expected)
                scores[mode][:,i]=model.predict(inputs[mode],num_threads=4)
        assert all(np.isfinite(x).all() for x in scores.values())
        checks={'original_feature_order_pass':True,'categorical_indices_all_221_pass':True}
        if family=='count':
            stored=np.load(COUNT/'evaluation/phase2/predictions/test_final_predictions.npz',allow_pickle=False)
            assert stored['query_ids'].astype(str).tolist()==query and stored['disease_ids'].astype(str).tolist()==disease
            assert np.array_equal(stored['actual'],y)
            checks['original_test_score_reproduction_max_abs']=float(np.max(np.abs(stored['prediction']-scores['original'])))
            assert checks['original_test_score_reproduction_max_abs']<1e-10
        else:
            stored=np.load(V3/'final_test/lightgbm_ovr_h3_h7_h14/scores/h14_with_weather.npy',allow_pickle=False)
            checks['original_test_score_reproduction_max_abs']=float(np.max(np.abs(stored-scores['original'])))
            assert checks['original_test_score_reproduction_max_abs']<1e-6 # archived scores use float32
        checks['original_vs_retrained_numerical_max_abs']=float(np.max(np.abs(scores['original']-scores['numerical'])))
        for mode,pred in scores.items():
            s,rows=metrics(y,pred,family,disease)
            summaries.append({'family':family,'partition':'test','variant':mode,**s})
            per.extend({'family':family,'partition':'test','variant':mode,**row} for row in rows)
            for code in sorted(contexts[WC].unique()):
                mask=contexts[WC].to_numpy()==code
                slice_metrics=metric_one(y[mask].reshape(-1),pred[mask].reshape(-1),family)
                weather_slices.append({'family':family,'variant':mode,'weather_code':int(code),'queries':int(mask.sum()),
                  'unseen_in_train':int(code) not in recipe['known_weather_codes_TRAIN_only'],**slice_metrics})
        validation=np.load(EXP/f'results/predictions/{family}_full_221_validation.npz',allow_pickle=False)
        for mode in ['numerical','categorical']:
            s,rows=metrics(validation['actual'],validation[mode],family,disease)
            summaries.append({'family':family,'partition':'validation','variant':mode,**s})
            per.extend({'family':family,'partition':'validation','variant':mode,**row} for row in rows)
        np.savez_compressed(EXP/f'results/predictions/{family}_test.npz',actual=y,query_ids=np.asarray(query),disease_ids=np.asarray(disease),**scores)
        frozen[family]={'primary':lock['primary'],'validation_preferred':lock['validation_preferred'],
                        'selection_lock_sha256':m['selection_lock_sha256'],'models_per_variant':221}
        all_checks[family]=checks
        print(f'{family}: test evaluation complete for original + matched numerical + categorical, 221 each',flush=True)
    summary=pd.DataFrame(summaries);summary.to_csv(EXP/'results/metrics/summary.csv',index=False,encoding='utf-8-sig')
    detail=pd.DataFrame(per);detail.to_csv(EXP/'results/metrics/per_disease.csv',index=False,encoding='utf-8-sig')
    pd.DataFrame(weather_slices).to_csv(EXP/'results/metrics/test_weather_code_slices.csv',index=False,encoding='utf-8-sig')
    deltas=[]
    for family in ['v3','count']:
        for partition in ['validation','test']:
            sub=summary[(summary.family==family)&(summary.partition==partition)].set_index('variant')
            columns=['F1','Precision','Recall','ROC_AUC','Average_Precision','macro_F1','Precision@5','Recall@5','NDCG@5'] if family=='v3' else ['MAE','RMSE','Mean_Poisson_Deviance','Precision@5','Recall@5','NDCG@5']
            for metric in columns:
                for base in ['numerical']+(['original'] if partition=='test' else []):
                    n=float(sub.loc[base,metric]);c=float(sub.loc['categorical',metric])
                    deltas.append({'family':family,'partition':partition,'baseline':base,'metric':metric,'numerical_or_original':n,'categorical':c,'delta_categorical_minus_baseline':c-n,'better_direction':'lower' if metric in ['MAE','RMSE','Mean_Poisson_Deviance'] else 'higher'})
    pd.DataFrame(deltas).to_csv(EXP/'results/metrics/deltas.csv',index=False,encoding='utf-8-sig')
    paired=detail[detail.variant=='categorical'].merge(detail[detail.variant=='numerical'],on=['family','partition','disease_group_id'],suffixes=('_categorical','_numerical'))
    for col in ['F1','Precision','Recall','ROC_AUC','Average_Precision','MAE','RMSE','Mean_Poisson_Deviance']:
        paired[col+'_delta']=paired[col+'_categorical']-paired[col+'_numerical']
    paired.to_csv(EXP/'results/metrics/per_disease_deltas.csv',index=False,encoding='utf-8-sig')
    write_json(EXP/'results/metrics/experiment_summary.json',{'scope':'all 221 disease groups for each independent family','selection':frozen,'checks':all_checks,
        'test_used_for_selection':False,'binary_threshold':.5,'ranking_relevance':'count_h14>0; same221 and query order within each pair; precision includes zero-relevance queries, recall/NDCG exclude and report them',
        'test_limit':'reused historical test; no new holdout, no significance claim',
        'metrics':[{k:v for k,v in row.items() if not (isinstance(v,float) and np.isnan(v))} for row in summary.to_dict('records')]})

if __name__=='__main__':run()
