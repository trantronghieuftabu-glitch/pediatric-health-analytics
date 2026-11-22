"""Metric/protocol unit tests; no synthetic data used to train any model."""
import gzip
import json
from pathlib import Path
import numpy as np
import pytest
from evaluate_count_models import (Protocol,selected_gzip_csv,basic_metrics,ranking_metrics,prediction_to_counts,training_target,mae_eval,write_json)
from train_count_models import choose_recipe,candidate_parameters


W=Path(__file__).resolve().parents[1]
CONFIG=json.loads((W/"configs/phase2_candidate_configs.json").read_text(encoding="utf-8"))


def test_metrics_arithmetic_and_positive_only_do_not_hide_zeros():
    actual=np.array([[0,10],[0,2]])
    pred=np.array([[1,7],[0,4]])
    result=basic_metrics(actual,pred)
    assert result["micro_MAE"]==1.5
    assert result["positive_only_MAE"]==2.5
    assert result["zero_actual_mean_prediction"]==.5
    assert result["bias"]==0
    assert result["RMSE"]==pytest.approx(np.sqrt(3.5))


def test_zero_only_stratum_positive_error_is_undefined():
    result=basic_metrics(np.zeros(4),np.zeros(4))
    assert result["positive_only_MAE"] is None


@pytest.mark.parametrize("candidate",["raw_l2","poisson","log1p_l2"])
def test_transforms_remain_count_scale_nonnegative(candidate):
    counts=np.array([0,1,4,100])
    target=training_target(counts,candidate)
    raw,pred=prediction_to_counts(target,candidate)
    np.testing.assert_allclose(pred,counts,atol=1e-12)
    if candidate!="poisson":
        _,clipped=prediction_to_counts(np.array([-1,0,1]),candidate)
        assert clipped[0]==0


def test_log_early_stopping_metric_is_original_count_error():
    metric=mae_eval(np.array([0,10]),"log1p_l2")
    name,value,higher=metric(np.log1p([0,10]),np.log1p([0,7]))
    assert name=="count_mae" and value==pytest.approx(1.5) and higher is False


def test_ranking_uses_linear_count_gain_and_omits_all_zero_truth():
    actual=np.array([[100,2,1],[0,0,0]])
    result=ranking_metrics(actual,actual.copy())
    assert result["NDCG_at_5"]==1
    assert result["NDCG_at_10"]==1
    assert result["top5_overlap"]==1
    assert result["ranking_zero_positive_queries"]==1


def test_streaming_filter_does_not_parse_held_out_values(tmp_path):
    path=tmp_path/"rows.csv.gz"
    with gzip.open(path,"wt",encoding="utf-8") as file:
        file.write("query_id,case_count_h14\nTRAIN,4\nTEST,SHOULD_NOT_PARSE_AS_FLOAT\n")
    selected=selected_gzip_csv(path,["TRAIN"],{"query_id":str,"case_count_h14":float})
    assert selected.case_count_h14.tolist()==[4.0]


def test_test_partition_and_training_forbidden_before_and_after_boundary(tmp_path):
    p=Protocol(tmp_path)
    with pytest.raises(RuntimeError):p.authorize_partition("test")
    p.phase="test_opened";p.test_opens=1
    with pytest.raises(RuntimeError):p.assert_training()
    with pytest.raises(RuntimeError):p.assert_training(final=True)


def test_test_requires_lock_then_final_refit_and_only_one_open(tmp_path):
    p=Protocol(tmp_path)
    write_json(tmp_path/"selection_lock.json",{"TEST_NOT_USED_FOR_SELECTION":True,"locked_file_hashes":{}})
    p.set_locked()
    with pytest.raises(RuntimeError):p.authorize_partition("test")
    p.phase="refit_complete"
    p.authorize_partition("test")
    assert p.test_opens==1
    with pytest.raises(RuntimeError):p.authorize_partition("test")


def test_lock_cannot_be_rewritten_or_modified(tmp_path):
    p=Protocol(tmp_path)
    path=tmp_path/"selection_lock.json"
    write_json(path,{"TEST_NOT_USED_FOR_SELECTION":True,"locked_file_hashes":{}})
    p.set_locked()
    with pytest.raises(FileExistsError):write_json(path,{},exclusive=True)
    path.write_text("{}",encoding="utf-8")
    with pytest.raises(RuntimeError):p.verify_lock()


def test_selection_cannot_win_only_by_predicting_near_zero():
    rows=[{"candidate":"always_zero","micro_MAE":1,"positive_only_MAE":10,"RMSE":3},{"candidate":"train_mean","micro_MAE":.9,"positive_only_MAE":8,"RMSE":2},{"candidate":"raw_l2","micro_MAE":.6,"positive_only_MAE":7,"RMSE":2},{"candidate":"log1p_l2","micro_MAE":.5,"positive_only_MAE":9,"RMSE":2}]
    assert choose_recipe(rows,CONFIG)["candidate"]=="raw_l2"
    assert choose_recipe(rows[:2]+rows[3:],CONFIG) is None


def test_candidates_share_complexity_not_binary_objective():
    params=[candidate_parameters(CONFIG,c) for c in CONFIG["candidates"]]
    assert [p["objective"] for p in params]==["regression","poisson","regression"]
    for key in CONFIG["shared_parameters"]:
        assert all(p[key]==params[0][key] for p in params)
    assert all(p["deterministic"] and p["force_col_wise"] for p in params)


def test_loaded_feature_schema_and_split_hash_contract():
    schema=json.loads((W/"schemas/feature_schema.json").read_text(encoding="utf-8"))
    assert len(schema["feature_order"])==45 and len(set(schema["feature_order"]))==45
    ids={s:set(__import__('pandas').read_csv(W/f"data/splits/{s}_query_ids.csv",dtype=str).query_id) for s in ["train","validation","test"]}
    assert [len(ids[s]) for s in ["train","validation","test"]]==[12864,2748,2772]
    assert not ids["train"]&ids["validation"] and not ids["train"]&ids["test"] and not ids["validation"]&ids["test"]
