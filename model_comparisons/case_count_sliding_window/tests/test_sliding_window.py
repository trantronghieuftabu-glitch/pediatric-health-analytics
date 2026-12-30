from pathlib import Path
import sys
import numpy as np
import pandas as pd
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import research as r

def toy():
    dates=pd.date_range('2024-01-01',periods=40)
    d=pd.DataFrame({'date':dates,'age_group':'child','gender':'female','disease_group_id':'6','case_count_day':np.arange(1,41)})
    c=pd.DataFrame({'anchor_date':[pd.Timestamp('2024-01-20')],'age_group':['child'],'gender':['female']})
    return d,c

def test_exact_D_minus14_to_D_minus1():
    d,c=toy()
    assert r.window_counts(d,c,['6'])[0,0]==sum(range(6,20))

def test_future_D_through_Dplus13_cannot_change_history():
    d,c=toy();expected=r.window_counts(d,c,['6'])
    d.loc[d.date>=c.anchor_date.iloc[0],'case_count_day']=999999
    assert np.array_equal(r.window_counts(d,c,['6']),expected)

def test_older_than_D_minus14_cannot_change_history():
    d,c=toy();expected=r.window_counts(d,c,['6'])
    d.loc[d.date<c.anchor_date.iloc[0]-pd.Timedelta(days=14),'case_count_day']=999999
    assert np.array_equal(r.window_counts(d,c,['6']),expected)

@pytest.mark.parametrize('column,value',[('age_group','other'),('gender','other'),('disease_group_id','169')])
def test_identity_no_cross_group_leak(column,value):
    d,c=toy();extra=d.copy();extra[column]=value;extra.case_count_day=999999
    assert np.array_equal(r.window_counts(pd.concat([d,extra]),c,['6']),r.window_counts(d,c,['6']))

def test_outside_source_history_is_not_eligible():
    d,c=toy();c.anchor_date=pd.Timestamp('2024-01-10')
    assert not r.covered_windows(c.anchor_date,d.date,-14,-1)[0]

def test_unknown_global_date_is_not_fabricated_zero():
    d,c=toy();d=d[d.date!=pd.Timestamp('2024-01-10')]
    assert not r.covered_windows(c.anchor_date,d.date,-14,-1)[0]

def test_known_day_absent_identity_zero_under_export_contract():
    d,c=toy(); d.loc[d.date==pd.Timestamp('2024-01-10'),'disease_group_id']='other'
    assert r.covered_windows(c.anchor_date,d.date,-14,-1)[0]
    assert r.window_counts(d,c,['6'])[0,0]==sum(range(6,20))-10

def test_actual_boundary_and_independent_targets():
    a=r.read(r.EXP/'results/audit/data_audit.json')
    assert a['independent_H14_max_error']==0 and len(a['boundary_examples'])==18
    assert all(x['purged_days']==13 for x in a['purge_checks'])
    assert a['M3_features']==a['M2_features']+[r.FEATURE]
    assert len(a['M2_features'])==45 and len(a['M3_features'])==46
    assert a['unknown_day_handling'].startswith('Exclude context')
    assert not a['test_selection']

def test_original_inputs_unchanged():
    r.verify_sources(r.read(r.EXP/'results/audit/data_audit.json')['sources'])

def test_every_retained_context_has_observed_history_and_target_dates():
    a=r.read(r.EXP/'results/audit/data_audit.json');c=r.context();observed=r.daily().date
    for split,qi in a['eligible_query_ids'].items():
        assert set(qi).issubset(r.wc.ids(split))
        assert r.covered_windows(c.loc[qi,'anchor_date'],observed,-14,-1).all()
        assert r.covered_windows(c.loc[qi,'anchor_date'],observed,0,13).all()

def test_same_original_training_configuration_and_no_refit_validation_claim():
    lock=r.read(r.EXP/'models/experimental/full/selection_lock.json')
    original=r.read(r.COUNT/'configs/phase2_selected_config.json')['shared_parameters']
    assert lock['recipe']['params']==original
    assert lock['recipe']['feature_names']['M3_history_46']==lock['recipe']['feature_names']['M2_matched_45']+[r.FEATURE]
    summary=pd.read_csv(r.EXP/'results/metrics/summary.csv')
    assert set(summary.partition)=={'validation_selection','test'}
    for mode,metrics in lock['validation'].items():
        row=summary[(summary.partition=='validation_selection')&(summary.model==mode)].iloc[0]
        assert abs(row.MAE-metrics['MAE'])<1e-12

def test_final_models_no_weather_code_category_and_test_not_selected():
    for scope in ['smoke','full']:
        directory=r.EXP/'models/experimental'/scope
        manifest=r.read(directory/'manifest.json');lock=r.read(directory/'selection_lock.json')
        assert manifest['selection_lock_sha256']==r.sha(directory/'selection_lock.json')
        assert not manifest['test_loaded_in_training'] and lock['locked_before_test'] and not lock['test_used_for_selection']
        for row in manifest['models']:
            path=r.EXP/row['path'];assert r.sha(path)==row['sha256']
            model=r.lgb.Booster(model_str=path.read_text(encoding='utf-8'))
            assert set(model.params['categorical_feature'])=={0,1,3}
            assert model.num_feature()==(46 if row['mode']=='M3_history_46' else 45)

def test_metric_recalculation_and_original_parity():
    z=np.load(r.EXP/'results/predictions/test.npz',allow_pickle=False)
    summary=pd.read_csv(r.EXP/'results/metrics/summary.csv')
    for mode in ['M2_original_45','M2_matched_45','M3_history_46','Naive_previous14']:
        calculated,_=r.wc.metrics(z['actual'],z[mode],'count',z['disease_ids'].astype(str).tolist())
        row=summary[(summary.model==mode)&(summary.partition=='test')].iloc[0]
        for key in ['MAE','RMSE','Mean_Poisson_Deviance','Precision@5','Recall@5','NDCG@5']:
            assert abs(calculated[key]-row[key])<1e-10
    assert r.read(r.EXP/'results/audit/evaluation.json')['original_archive_max_error']<1e-10

def test_shap_log_space_additivity():
    a=r.read(r.EXP/'results/audit/shap.json')
    assert a['max_log_additivity_error']<1e-6 and a['max_count_reconstruction_error']<1e-6
    assert a['space']=='log expected H14 count'
