import json
import socket
import numpy as np
import pandas as pd
import pytest
from head_to_head.common import STUDY, ROOT, output, sha, verify_hash, offline, read_json
from head_to_head.data import equal_ids
from head_to_head.evaluation import score_partition
from poisson_bench.dataset.shared import expand_targets,validate_features
from poisson_bench.evaluation.metrics import evaluate,validate_matrices


def test_binary_and_linear_count_distinct_goals():
    # Binary rewards three positives above two; count rewards the high-count item.
    y=np.array([[100,1,1,1,1,1]])
    p=np.array([[0,6,5,4,3,2.]])
    q=['q'];d=list('abcdef')
    binary=evaluate((y>0).astype(int),p,q,d)[0]['NDCG@5']
    count=evaluate(y,p,q,d)[0]['NDCG@5']
    discount=1/np.log2(np.arange(2,7))
    assert binary==1
    assert count==pytest.approx(discount.sum()/(np.array([100,1,1,1,1])@discount))


def test_stable_canonical_ties():
    y=np.array([[0,0,0,0,0,9]])
    p=np.ones_like(y,float)
    summary,_,_=evaluate(y,p,['q'],list('abcdef'))
    assert summary['NDCG@5']==0
    assert summary['Precision@5']==0


def test_zero_query_contract():
    y=np.array([[1,0,0,0,0,0],[0,0,0,0,0,0]])
    p=np.ones_like(y,float)
    s,_,n=evaluate(y,p,['a','b'],list('abcdef'))
    assert s['valid_ranking_queries']==1 and s['zero_relevance_queries']==1
    assert s['NDCG@5']==1 and s['Recall@5']==1
    assert s['Precision@5']==pytest.approx(.1)
    assert np.isnan(n[1])


def test_all_zero_ndcg_undefined():
    s,_,_=evaluate(np.zeros((1,6)),np.ones((1,6)),['q'],list('abcdef'))
    assert s['NDCG@5'] is None and s['Recall@5'] is None


@pytest.mark.parametrize('actual,pred',[
    ([[1,np.nan]],[[.2,.3]]),([[1,0]],[[np.inf,.3]]),
    ([[-1,0]],[[.2,.3]]),([[.5,0]],[[.2,.3]]),
    ([[1,0]],[[-.1,.3]]),([[1,0]],[[.2]]),
])
def test_invalid_matrices_stop(actual,pred):
    with pytest.raises(ValueError):validate_matrices(np.array(actual),np.array(pred),['q'],['a','b'])


@pytest.mark.parametrize('actual,expected',[(['a','a'],['a','b']),(['b','a'],['a','b']),(['a'],['a','b']),(['a','x'],['a','b'])])
def test_no_silent_identity_repair(actual,expected):
    with pytest.raises(ValueError):equal_ids(actual,expected,'archive')


def test_sparse_zero_explicit_contract():
    t=pd.DataFrame({'query_id':['q'],'disease_group_id':['a'],'case_count_h14':[3]})
    contract={'storage':'sparse_positive_counts','missing_valid_pair_means':0}
    assert expand_targets(t,['q'],['a','b'],{'a','b'},contract).tolist()==[[3,0]]
    with pytest.raises(ValueError):expand_targets(t,['q'],['a','b'],{'a','b'},{})


@pytest.mark.parametrize('kind',['duplicate','unknown_disease','unknown_query','zero','nan'])
def test_sparse_bad_pairs_stop(kind):
    t=pd.DataFrame({'query_id':['q'],'disease_group_id':['a'],'case_count_h14':[3.]})
    if kind=='duplicate':t=pd.concat([t,t])
    if kind=='unknown_disease':t.loc[0,'disease_group_id']='x'
    if kind=='unknown_query':t.loc[0,'query_id']='x'
    if kind=='zero':t.loc[0,'case_count_h14']=0
    if kind=='nan':t.loc[0,'case_count_h14']=np.nan
    with pytest.raises(ValueError):expand_targets(t,['q'],['a','b'],{'a','b'},{'storage':'sparse_positive_counts','missing_valid_pair_means':0})


def test_capture_overlap_wins():
    part={'actual':np.array([[100,1,1,1,1,1],[0,0,0,0,0,0]]),'queries':['q','zero'],'diseases':list('abcdef'),
          'V3':np.array([[0,.9,.8,.7,.6,.5],[1,0,0,0,0,0]]),'M2':np.array([[100,5,4,3,2,1],[1,0,0,0,0,0]])}
    rows,per,orders,overlap,comparison=score_partition(part)
    assert overlap.tolist()==[.8,1]
    assert comparison['wins']['Binary']['counts']['tie']==1
    assert comparison['wins']['Count']['counts']['M2']==1
    assert per['V3']['captured_count'][0]==5
    assert per['M2']['captured_count'][0]==104
    assert comparison['zero_queries_excluded_from_wins']==1


def test_hash_mismatch_stops(tmp_path):
    p=tmp_path/'source';p.write_text('original')
    digest=sha(p);verify_hash(p,digest)
    p.write_text('changed')
    with pytest.raises(ValueError):verify_hash(p,digest)


@pytest.mark.parametrize('path',['../forbidden.json',str(ROOT/'database.db')])
def test_output_confined(path):
    with pytest.raises(ValueError):output(path)


def test_network_denied(monkeypatch):
    old=(socket.create_connection,socket.socket.connect,socket.socket.connect_ex)
    offline()
    try:
        with pytest.raises(RuntimeError):socket.create_connection(('example.com',443))
    finally:
        socket.create_connection,socket.socket.connect,socket.socket.connect_ex=old


def test_original_metric_baselines_and_native_identity():
    evidence=read_json(STUDY/'reports/audit/identity_checks.json')
    assert evidence['status']=='PASS'
    assert len(evidence['baseline_checks'])==4
    assert all(abs(r['actual']-r['expected'])<1e-12 for r in evidence['baseline_checks'])
    assert evidence['native_test_replay']['M2']['max_abs_native64_vs_archive']<=1e-10
    assert evidence['native_test_replay']['V3']['max_abs_native64_vs_archive']<=1e-6


def test_evidence_no_final_refit_validation_inference():
    evidence=read_json(STUDY/'reports/audit/identity_checks.json')
    assert evidence['validation_native_replay'].startswith('NOT AVAILABLE')
    assert all(r['test_only'] and r['training_calls']==0 for r in evidence['native_test_replay'].values())
    assert evidence['alignment']['test']['queries']==2772
    assert evidence['alignment']['validation']['queries']==2748


def test_manifest_sources_remain_unchanged():
    manifest=read_json(STUDY/'data/manifest.json')
    assert len(manifest['disease_ids'])==221 and len(manifest['feature_order'])==45
    for p,digest in manifest['source_hashes'].items():verify_hash(p,digest)


@pytest.mark.parametrize('kind',['reorder','missing','nan','unknown_category'])
def test_feature_schema_and_values_stop(kind):
    manifest=read_json(STUDY/'data/manifest.json')
    order=manifest['feature_order'];mapping=manifest['category_mappings']
    row={c:(next(iter(mapping[c])) if c in mapping else 0.) for c in order}
    frame=pd.DataFrame([row])
    if kind=='reorder':frame=frame[list(reversed(order))]
    if kind=='missing':frame=frame.drop(columns=[order[-1]])
    if kind=='nan':frame.loc[0,'temperature_mean_current']=np.nan
    if kind=='unknown_category':frame.loc[0,'gender']='unknown'
    with pytest.raises(ValueError):validate_features(frame,order,mapping)


@pytest.mark.parametrize('kind',['features','objective','trees'])
def test_native_model_identity_fail_closed(kind,tmp_path,monkeypatch):
    from head_to_head import predictions
    path=tmp_path/'models';path.mkdir();(path/'model.txt').write_text('dummy')
    monkeypatch.setattr(predictions,'V3_BUNDLE',path)
    monkeypatch.setattr(predictions,'M2',tmp_path)
    (path/'final_221').mkdir();(path/'final_221/model.txt').write_text('dummy')
    class FakeBooster:
        def __init__(self,**kwargs):pass
        def feature_name(self):return ['wrong'] if kind=='features' else ['month']
        def dump_model(self):return {'objective':'wrong' if kind=='objective' else 'binary'}
        def predict(self,*args,**kwargs):return np.array([.5])
        def num_trees(self):return 999
    monkeypatch.setattr(predictions.lgb,'Booster',FakeBooster)
    vm={'models':[{'model_path':'model.txt'}]}
    mm={'models':[{'model_path':'model.txt','actual_tree_count':1}],'feature_order':['month']}
    part={'v3_raw':pd.DataFrame({'month':[1]}),'m2_raw':pd.DataFrame({'month':[1]}),'V3':np.array([[.5]]),'M2':np.array([[.5]])}
    if kind=='trees':
        # Return matching objective per model so the M2 tree identity check is reached.
        objectives=iter(['binary','poisson'])
        def identity(self):return {'objective':next(objectives)}
        monkeypatch.setattr(FakeBooster,'dump_model',identity)
    with pytest.raises(ValueError):predictions.native_replay(part,vm,mm,{})


def test_original_source_locks_and_schema():
    from head_to_head.data import verify_sources
    vm,mm,sources=verify_sources()
    assert vm['feature_order']==mm['feature_order']
    assert len(sources)>442
