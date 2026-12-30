import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from common import *

def test_feature_count_and_single_code():
    assert len(feature_order())==45
    assert [x for x in feature_order() if 'weather_code' in x]==[WC]

def test_unseen_and_missing_preserve_raw_codes_without_changing_other_features():
    c=load_contexts('v3').iloc[:4].copy();mapping=train_mapping(load_contexts('v3').loc[ids('train')])
    c[WC]=[0,61,95,np.nan]
    cat=encode(c,mapping,True,[0,61]);num=encode(c,mapping)
    assert cat[WC].tolist()==[0,61,-1,-1]
    assert cat[WC].dtype==np.int32
    pd.testing.assert_frame_equal(cat.drop(columns=WC),num.drop(columns=WC))

def test_split_purge_and_identity():
    c=load_contexts('count');groups={s:ids(s) for s in ['train','validation','test']}
    for a,b in [('train','validation'),('validation','test')]:
        assert not set(groups[a])&set(groups[b])
        assert pd.to_datetime(c.loc[groups[a],'anchor_date']).max()+pd.Timedelta(days=13)<pd.to_datetime(c.loc[groups[b],'anchor_date']).min()

def test_known_ranking_definitions_and_zero_queries():
    y=np.array([[3,0,1,0,0],[0,0,0,0,0]])
    p=np.array([[.9,.8,.7,.1,0],[0,0,0,0,0]])
    s=ranking(y,p,'count'); assert s['Precision@5']==.2 and s['Recall@5']==1 and s['zero_relevance_queries']==1
    assert 0<s['NDCG@5']<=1

def test_all_final_models_and_locks_have_native_category_indices():
    for family in ['v3','count']:
        base=EXP/'models/experimental'/family/'full';m=read_json(base/'manifest.json')
        assert m['model_count']==442 and sha(base/'selection_lock.json')==m['selection_lock_sha256']
        assert not m['test_loaded_in_training']
        for row in m['models']:
            assert sha(EXP/row['path'])==row['sha256']
            assert set(row['categorical_indices'])=={0,1,3}|({6} if row['mode']=='categorical' else set())

def test_metric_recalculation_matches_saved_results():
    saved=pd.read_csv(EXP/'results/metrics/summary.csv')
    for family in ['v3','count']:
        z=np.load(EXP/f'results/predictions/{family}_test.npz',allow_pickle=False)
        for mode in ['original','numerical','categorical']:
            s,_=metrics(z['actual'],z[mode],family,z['disease_ids'].astype(str).tolist())
            row=saved[(saved.family==family)&(saved.partition=='test')&(saved.variant==mode)].iloc[0]
            for key,value in s.items():
                if isinstance(value,(int,float)):assert abs(float(row[key])-value)<1e-10

def test_validation_selection_is_separate_from_test():
    summary=read_json(EXP/'results/metrics/experiment_summary.json')
    assert not summary['test_used_for_selection']
    for family in ['v3','count']:
        lock=read_json(EXP/f'models/experimental/{family}/full/selection_lock.json')
        assert lock['locked_before_test'] and not lock['test_used_for_selection']
        assert lock['recipe']['mapping_TRAIN_only']==train_mapping(load_contexts(family).loc[ids('train')])

def test_original_model_hashes_unchanged():
    audit=read_json(EXP/'results/audit/weather_code_audit.json')
    for rows in audit['originals'].values():
        for row in rows:assert sha(ROOT/row['path'])==row['sha256']
