import numpy as np
import pandas as pd
import pytest
from poisson_bench.common import EXPERIMENT,read_json,model_config
from poisson_bench.models import ADAPTERS
from poisson_bench.models.base import valid_prediction
from poisson_bench.models.catboost import CountScaleMAE

def synthetic(manifest):
    rng=np.random.default_rng(42);order=manifest['feature_order'];mapping=manifest['category_mappings_train_only']
    frame=pd.DataFrame(rng.normal(size=(180,45)),columns=order)
    for col in mapping:frame[col]=[list(mapping[col])[i%len(mapping[col])] for i in range(len(frame))]
    frame['month']=[i%12+1 for i in range(len(frame))];frame['weather_code_current']=[0,1,3,61,63]*36
    y=rng.poisson(np.exp(.6+.15*frame.temperature_mean_current.to_numpy()))
    return frame,y

@pytest.mark.parametrize('algorithm',['lightgbm','xgboost','catboost'])
def test_train_predict_reload_refit_all_three(algorithm,manifest,artifact_dir):
    params=model_config(algorithm)['trials'][0]['params']
    raw,y=synthetic(manifest);adapter=ADAPTERS[algorithm](params,manifest['category_mappings_train_only'],manifest['feature_order'])
    X=adapter.encode(raw);n=120
    best=adapter.select(X.iloc[:n],y[:n],X.iloc[n:],y[n:],40,8)
    pred=adapter.predict(X.iloc[n:]);assert 1<=best<=40 and np.isfinite(pred).all() and (pred>=0).all()
    if algorithm=='catboost':
        raw_score=adapter.model.predict(X.iloc[n:],prediction_type='RawFormulaVal')
        np.testing.assert_allclose(pred,np.exp(raw_score),atol=1e-12)
        val=adapter.model.get_best_score()['validation']['CountScaleMAE']
        assert abs(val-np.abs(y[n:]-pred).mean())<1e-6
        assert adapter.model.get_cat_feature_indices()==[0,1,3]
    if algorithm=='xgboost':
        assert adapter.model.get_booster().feature_types[6]!='c'
        val=adapter.model.best_score
        assert abs(val-np.abs(y[n:]-pred).mean())<1e-5
    if algorithm=='lightgbm':assert set(adapter.model.params['categorical_column'])=={0,1,3}
    path=artifact_dir/('model'+adapter.extension);adapter.save(path)
    loaded=ADAPTERS[algorithm](params,manifest['category_mappings_train_only'],manifest['feature_order']);loaded.load(path)
    np.testing.assert_allclose(pred,loaded.predict(X.iloc[n:]),atol=1e-10,rtol=0)
    with pytest.raises(FileExistsError):adapter.save(path)
    final=ADAPTERS[algorithm](params,manifest['category_mappings_train_only'],manifest['feature_order']);final.refit(X,y,best)
    assert final.best_iteration==best and len(final.predict(X))==len(raw)
    # Same seed/frame/iterations, prediction stability, no byte-equality assumption.
    repeat=ADAPTERS[algorithm](params,manifest['category_mappings_train_only'],manifest['feature_order']);repeat.refit(X,y,best)
    np.testing.assert_allclose(final.predict(X),repeat.predict(X),atol=1e-10,rtol=0)

def test_CatBoost_early_stop_metric_is_expected_count_not_raw_log():
    metric=CountScaleMAE();truth=[1.,4.];logs=[[0.,np.log(2.)]]
    error,weight=metric.evaluate(logs,truth,None)
    assert abs(metric.get_final_error(error,weight)-1)<1e-12
    assert abs(metric.get_final_error(*metric.evaluate(logs,truth,[2.,1.]))-2/3)<1e-12

def test_three_encoders_preserve_same45_input_information(manifest):
    from poisson_bench.common import CATEGORIES
    raw,_=synthetic(manifest);numeric=[c for c in raw if c not in CATEGORIES]
    for algorithm,cls in ADAPTERS.items():
        adapter=cls(model_config(algorithm)['trials'][0]['params'],manifest['category_mappings_train_only'],manifest['feature_order'])
        encoded=adapter.encode(raw)
        assert encoded.columns.tolist()==manifest['feature_order']
        np.testing.assert_array_equal(encoded[numeric].to_numpy(),raw[numeric].to_numpy())
        for col in CATEGORIES:
            values=encoded[col]
            if algorithm=='lightgbm':values=values.map({v:k for k,v in manifest['category_mappings_train_only'][col].items()})
            assert values.astype(str).tolist()==raw[col].astype(str).tolist()

@pytest.mark.parametrize('pred',[[-1,2],[np.nan,1],[np.inf,1],[[1,2]]])
def test_prediction_sanity(pred):
    with pytest.raises(ValueError):valid_prediction(pred,2)
