"""Pure checks for experiment estimators/metrics; no app, DB or model training."""
import importlib.util
from pathlib import Path
import sys
import numpy as np
import pandas as pd
import pytest
spec=importlib.util.spec_from_file_location('count_baseline_comparison',Path(__file__).with_name('run_comparison.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

def test_count_metrics_against_hand_calculation():
    result=module.metrics(np.array([0,1,4]),np.array([.5,1,2]))
    assert result['MAE']==pytest.approx(2.5/3)
    assert result['RMSE']==pytest.approx(np.sqrt(4.25/3))
    assert result['mean_poisson_deviance']==pytest.approx((1+2*(4*np.log(2)-2))/3)

def test_zero_predictions_have_explicit_deviance_floor_not_changed_mae():
    result=module.metrics(np.array([0,2]),np.array([0,0]))
    assert result['MAE']==1 and result['RMSE']==pytest.approx(np.sqrt(2))
    assert result['predictions_floored_for_deviance']==2
    assert np.isfinite(result['mean_poisson_deviance'])

@pytest.mark.parametrize('prediction',[[-1,1],[np.nan,1],[np.inf,1],[0]])
def test_invalid_prediction_cannot_be_reported_as_a_metric(prediction):
    with pytest.raises(ValueError):module.metrics(np.array([0,1]),np.array(prediction))

def test_historical_mean_fallback_uses_only_fitted_cells():
    train=pd.DataFrame({'age_group':['A','A','A','B'],'gender':['M','M','F','M']})
    estimator=module.HistoricalMean().fit(train,np.array([2,4,6,8]),minimum=1)
    test=pd.DataFrame({'age_group':['A','A','C'],'gender':['M','UNSEEN','M']})
    np.testing.assert_array_equal(estimator.predict(test),[3,4,5])

def test_historical_mean_low_support_cell_falls_back_to_age():
    train=pd.DataFrame({'age_group':['A','A','A'],'gender':['M','M','F']})
    estimator=module.HistoricalMean().fit(train,np.array([2,4,6]),minimum=2)
    test=pd.DataFrame({'age_group':['A'],'gender':['F']})
    np.testing.assert_array_equal(estimator.predict(test),[4])

def test_metrics_support_real_valued_count_predictions_without_rounding():
    result=module.metrics(np.array([1,1]),np.array([1.1,1.2]))
    assert result['MAE']==pytest.approx(.15)
    assert result['RMSE']>0

def test_saved_predictions_reproduce_every_metric_and_macro():
    import json
    here=Path(__file__).resolve().parent
    summary=json.loads((here/'summary.json').read_text(encoding='utf-8'))
    config=json.loads((here/'config.json').read_text(encoding='utf-8'))
    csv=pd.read_csv(here/'metrics.csv',dtype={'disease_group_id':str})
    assert len(csv)==20 and csv.n_test.eq(2772).all()
    assert module.sha(summary['scratch_predictions'])==summary['scratch_prediction_sha256']
    with np.load(summary['scratch_predictions'],allow_pickle=False) as saved:
        assert saved['disease_ids'].tolist()==config['disease_ids']
        assert module.ordered_hash(saved['query_ids'].tolist())==summary['input_query_hashes']['test']
        assert len(set(saved['query_ids']))==2772
        for model in summary['macro_metrics']:
            for i,disease in enumerate(config['disease_ids']):
                calculated=module.metrics(saved['actual'][:,i],saved[model][:,i])
                recorded=csv[(csv.model==model)&(csv.disease_group_id==disease)].iloc[0]
                for key in ('MAE','RMSE','mean_poisson_deviance'):
                    assert recorded[key]==pytest.approx(calculated[key],rel=1e-12,abs=1e-12)
            own=csv[csv.model==model]
            for key in ('MAE','RMSE','mean_poisson_deviance'):
                assert summary['macro_metrics'][model][key]==pytest.approx(own[key].mean(),rel=1e-12)
            assert summary['pooled_metrics'][model]['RMSE']>summary['macro_metrics'][model]['RMSE']

def test_saved_protocol_and_audit_retain_input_hashes_and_boundaries():
    import json
    here=Path(__file__).resolve().parent
    lock=json.loads((here/'protocol_lock.json').read_text(encoding='utf-8'))
    audit=json.loads((here/'audit.json').read_text(encoding='utf-8'))
    assert lock['config_sha256']==module.sha(here/'config.json')
    assert lock['runner_sha256']==module.sha(here/'run_comparison.py')
    assert lock['fit_rows']==lock['preprocessing_fit_rows']==12864
    assert lock['all_baseline_fits_complete_before_TEST_target_read']
    assert lock['test_targets_read'] is False
    for relative,digest in lock['input_hashes'].items():assert module.sha(module.REPO/relative)==digest
    assert audit['same_test_order_for_every_model'] and audit['h14_daily_reconstruction_exact']
    assert audit['weather_max_date_relative_to_anchor']==0
    assert audit['weather_reconstruction_max_absolute_error']==0
    assert audit['saved_final_prediction_max_absolute_error']==0
    assert all(audit['split_metadata_recomputed']['checks'].values())

def test_chart_exports_are_standalone_and_complete():
    import struct
    import xml.etree.ElementTree as ET
    here=Path(__file__).resolve().parent
    image=(here/'comparison.png').read_bytes()
    assert image[:8]==b'\x89PNG\r\n\x1a\n'
    width,height=struct.unpack('>II',image[16:24])
    assert width==2560 and height>=2500
    svg=(here/'comparison.svg').read_text(encoding='utf-8')
    tree=ET.fromstring(svg)
    assert sum('recharts-bar-rectangle' in element.attrib.get('class','').split() for element in tree.iter())==60
    assert 'TRAIN+VAL' in svg and 'prediction floor 1e-12' in svg

def test_saved_safety_closure_has_no_forbidden_mutations():
    import json
    value=json.loads(Path(__file__).with_name('safety_closure.json').read_text(encoding='utf-8'))
    for key in ('real_db_changed','application_source_changed','existing_models_changed','lightgbm_retrained','count_flags_changed','env_changed','eligibility_changed','existing_files_overwritten_deleted','git_index_changed','external_network_used','commit_created','push_performed'):
        assert value[key] is False,key
    assert all(count==0 for count in value['guard_counts'].values())
    assert value['baselines_trained'] and value['git_diff_check']=='PASS'
