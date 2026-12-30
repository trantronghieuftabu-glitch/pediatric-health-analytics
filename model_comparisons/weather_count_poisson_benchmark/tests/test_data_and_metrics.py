import copy
import gzip
import json
import numpy as np
import pandas as pd
import pytest
from poisson_bench.common import EXPERIMENT,M2,read_json
from poisson_bench.dataset.shared import M2Dataset,DataError,validate_features,validate_ids,expand_targets,selected_csv
from poisson_bench.evaluation.metrics import evaluate,choose_trial,verify_refit
from poisson_bench.runner.pipeline import assert_alignment

def test_shared_M2_counts_splits_zero_policy(manifest):
    assert manifest['split_counts']=={'train':12864,'validation':2748,'test':2772}
    assert manifest['feature_count']==45 and len(manifest['disease_ids'])==221
    assert len(manifest['hospital_unobserved_global_dates'])==40
    assert manifest['target_contract']['missing_valid_pair_means']==0 and not manifest['test_labels_opened']
    assert all(p['purge_days']==13 for p in manifest['purge'])
    assert not any('hospital_encounters_previous' in x for x in manifest['feature_order'])

@pytest.mark.parametrize('failure',['missing_source','hash','schema','groups','category','target_schema'])
def test_manifest_integrity_fail_closed(manifest,artifact_dir,failure):
    obj=copy.deepcopy(manifest)
    if failure=='missing_source':obj['source_hashes']={'does_not_exist.csv':'0'*64}
    if failure=='hash':obj['source_hashes']={next(iter(obj['source_hashes'])):'0'*64}
    if failure=='schema':obj['feature_order']=obj['feature_order'][::-1]
    if failure=='groups':obj['disease_ids']=obj['disease_ids'][:-1]
    if failure=='category':obj['category_mappings_train_only']['gender']['Nam']=99
    if failure=='target_schema':obj['target_contract']['missing_valid_pair_means']=None
    path=artifact_dir/'manifest.json';path.write_text(json.dumps(obj,ensure_ascii=False),encoding='utf-8')
    with pytest.raises((DataError,FileNotFoundError)):M2Dataset(path)

def test_test_partition_cannot_be_opened_for_training():
    ds=M2Dataset()
    with pytest.raises(DataError,match='Test access forbidden'):ds.load('test')
    assert not ds.access_log

def test_training_parser_does_not_parse_Test_rows(artifact_dir):
    p=artifact_dir/'synthetic.csv.gz'
    with gzip.open(p,'wt',encoding='utf-8') as f:f.write('query_id,x\nTRAIN,1\nTEST,THIS IS NOT A NUMBER\n')
    d=selected_csv(p,['TRAIN'],{'x':float});assert len(d)==1 and d.x.iloc[0]==1

def test_wrong_partition_or_final_lock_rejected(artifact_dir):
    ds=M2Dataset()
    with pytest.raises(DataError):ds.load('wrong')
    p=artifact_dir/'fake_lock.json';p.write_text('{"stage":"SELECTION_LOCKED"}',encoding='utf-8')
    with pytest.raises(DataError):ds.load('test',test_lock=p)

@pytest.mark.parametrize('ids',[[],['q','q'],['']])
def test_duplicate_empty_ids_rejected(ids):
    with pytest.raises(DataError):validate_ids(ids,'queries')

def targets():return pd.DataFrame({'query_id':['q1'],'disease_group_id':['6'],'case_count_h14':[3]})
def test_absent_target_zero_only_with_explicit_contract(manifest):
    y=expand_targets(targets(),['q1','q2'],['6','169'],{'6','169'},manifest['target_contract'])
    assert y.tolist()==[[3,0],[0,0]]
    with pytest.raises(DataError):expand_targets(targets(),['q1'],['6'],{'6'}, {'storage':'UNKNOWN'})

@pytest.mark.parametrize('failure',['negative','nan','inf','fraction','duplicate','unknown_group','unknown_query'])
def test_invalid_target_is_never_silently_zeroed(manifest,failure):
    t=targets()
    if failure in ['negative','nan','inf','fraction']:t['case_count_h14']={'negative':-1,'nan':np.nan,'inf':np.inf,'fraction':1.5}[failure]
    if failure=='duplicate':t=pd.concat([t,t])
    if failure=='unknown_group':t['disease_group_id']='UNKNOWN'
    if failure=='unknown_query':t['query_id']='other'
    with pytest.raises(DataError):expand_targets(t,['q1'],['6'],{'6'},manifest['target_contract'])

@pytest.mark.parametrize('failure',['order','missing','nan','inf','category'])
def test_feature_validation(manifest,failure):
    frame=pd.read_csv(M2/'data/processed/contexts.csv.gz',nrows=2)[manifest['feature_order']]
    if failure=='order':frame=frame.iloc[:,::-1]
    if failure=='missing':frame=frame.iloc[:,:-1]
    if failure=='nan':frame.iloc[0,7]=np.nan
    if failure=='inf':frame.iloc[0,7]=np.inf
    if failure=='category':frame['gender']='UNKNOWN'
    with pytest.raises(DataError):validate_features(frame,manifest['feature_order'],manifest['category_mappings_train_only'])

def test_linear_count_ndcg_stable_ties_and_zero_policy():
    y=np.array([[3,0,1,0,0,0],[0,0,0,0,0,0]])
    p=np.array([[6,5,4,3,2,1],[0,0,0,0,0,0]])
    summary,_,query=evaluate(y,p,['q1','q2'],list('abcdef'))
    expected=(3+1/np.log2(4))/(3+1/np.log2(3))
    assert abs(summary['NDCG@5']-expected)<1e-12
    assert summary['zero_relevance_queries']==1 and np.isnan(query[1])
    assert summary['Precision@5']==.2 and summary['Recall@5']==1
    zero=evaluate(np.zeros((2,6)),np.ones((2,6)),['q1','q2'],list('abcdef'))[0]
    assert zero['NDCG@5'] is None and zero['Recall@5'] is None
    with pytest.raises(ValueError):choose_trial([{'metrics':zero,'trial':'none'}])

@pytest.mark.parametrize('failure',['negative','nan','inf','shape','target_negative','target_nan'])
def test_invalid_prediction_matrix(failure):
    y=np.ones((2,5));p=np.ones((2,5))
    if failure=='negative':p[0,0]=-1
    if failure=='nan':p[0,0]=np.nan
    if failure=='inf':p[0,0]=np.inf
    if failure=='shape':p=p[:,:4]
    if failure=='target_negative':y[0,0]=-1
    if failure=='target_nan':y[0,0]=np.nan
    with pytest.raises(ValueError):evaluate(y,p,['q1','q2'],list('abcde'))

def test_actual_prediction_alignment_fail_closed():
    with pytest.raises(ValueError):assert_alignment(['a','b'],['6','169'],['b','a'],['6','169'])
    with pytest.raises(ValueError):assert_alignment(['a','b'],['6','169'],['a','b'],['169','6'])

def test_same_refit_contract_required():
    good={'fit_splits':['train','validation'],'early_stopping':False,'iterations_source':'validation_lock'}
    verify_refit(good)
    for key,value in [('fit_splits',['train']),('early_stopping',True),('iterations_source','test')]:
        with pytest.raises(ValueError):verify_refit({**good,key:value})

def test_validation_NDCG_selection_not_test_MAE():
    rows=[{'trial':'a','metrics':{'NDCG@5':.8,'MAE':2}}, {'trial':'b','metrics':{'NDCG@5':.7,'MAE':1}}]
    assert choose_trial(rows)['trial']=='a'

def test_run_output_path_cannot_escape_workspace():
    from poisson_bench.runner.pipeline import root_for
    with pytest.raises(ValueError):root_for('../outside')

def test_normalized_prediction_roundtrip(artifact_dir):
    from poisson_bench.runner.pipeline import long_prediction
    y=np.arange(10).reshape(2,5);p=y*.9+.1;q=['q1','q2'];d=list('abcde')
    path=artifact_dir/'predictions.csv.gz';long_prediction(path,y,p,q,d,'model','test')
    frame=pd.read_csv(path)
    assert frame.columns.tolist()==['query_id','disease_group_id','actual_count_h14','predicted_count_h14','model','split']
    assert frame.query_id.tolist()==['q1']*5+['q2']*5 and frame.disease_group_id.tolist()==d*2
    np.testing.assert_array_equal(frame.actual_count_h14.to_numpy().reshape(2,5),y)
    np.testing.assert_allclose(frame.predicted_count_h14.to_numpy().reshape(2,5),p,atol=1e-12)
    with pytest.raises(FileExistsError):long_prediction(path,y,p,q,d,'model','test')

def test_split_count_mismatch(manifest,artifact_dir):
    obj=copy.deepcopy(manifest);obj['split_counts']['train']+=1
    path=artifact_dir/'manifest.json';path.write_text(json.dumps(obj),encoding='utf-8')
    with pytest.raises(DataError,match='Split sample count mismatch'):M2Dataset(path).load('train')

def test_no_benchmark_training_after_Test(monkeypatch,artifact_dir):
    from poisson_bench.runner import pipeline
    prior=artifact_dir/'artifacts/runs/prior';prior.mkdir(parents=True)
    (prior/'test_evaluation_lock.json').write_text('{}',encoding='utf-8')
    monkeypatch.setattr(pipeline,'EXPERIMENT',artifact_dir)
    with pytest.raises(RuntimeError,match='further selection/training forbidden'):pipeline.train('another')
    assert not (artifact_dir/'artifacts/runs/another').exists()
