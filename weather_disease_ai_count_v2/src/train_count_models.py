"""Isolated Count V2 research: TRAIN/VAL selection -> lock -> refit -> TEST once."""
from __future__ import annotations
import os
os.environ.setdefault("OMP_NUM_THREADS","4")
import argparse
import importlib.metadata
import json
from pathlib import Path
import socket
import time
import lightgbm as lgb
import numpy as np
import pandas as pd
from evaluate_count_models import (Protocol,digest,write_json,timestamp,read_partition,target_matrix,training_target,prediction_to_counts,mae_eval,evaluate)

W=Path(__file__).resolve().parents[1]
E=W/"evaluation/phase2"


def save_frame(path,rows):
    pd.DataFrame(rows).to_csv(path,index=False,encoding="utf-8-sig",lineterminator="\n")


def candidate_parameters(config,candidate,iterations=None):
    params={**config["shared_parameters"],"objective":candidate["objective"]}
    if "poisson_max_delta_step" in candidate:params["poisson_max_delta_step"]=candidate["poisson_max_delta_step"]
    if iterations is not None:params["n_estimators"]=int(iterations)
    return params


def train_one(X,y,Xv,yv,config,candidate,protocol):
    protocol.assert_training()
    model=lgb.LGBMRegressor(**candidate_parameters(config,candidate))
    model.fit(X,training_target(y,candidate["candidate"]),eval_set=[(Xv,training_target(yv,candidate["candidate"]))],eval_metric=mae_eval(yv,candidate["candidate"]),categorical_feature=["age_group","gender","season"],callbacks=[lgb.early_stopping(config["early_stopping"]["rounds"],first_metric_only=True,verbose=False),lgb.log_evaluation(0)])
    if int(model.best_iteration_)<1:raise RuntimeError("Missing best iteration")
    if list(model.evals_result_["valid_0"])!=["count_mae"]:raise RuntimeError("Early stopping must use original-count MAE only")
    return model


def save_booster(booster,path,iterations):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(booster.model_to_string(num_iteration=iterations),encoding="utf-8")
    loaded=lgb.Booster(model_str=path.read_text(encoding="utf-8"))
    return loaded


def choose_recipe(summaries,config):
    baselines=[s for s in summaries if s["candidate"] in config["baselines"]]
    stronger_mae=min(s["micro_MAE"] for s in baselines)
    stronger_positive=min(s["positive_only_MAE"] for s in baselines)
    threshold=config["selection_rule"]["primary_min_relative_improvement"]
    eligible=[s for s in summaries if s["candidate"] not in config["baselines"] and s["micro_MAE"]<stronger_mae and s["positive_only_MAE"]<stronger_positive and (stronger_mae-s["micro_MAE"])/stronger_mae>=threshold]
    if not eligible:return None
    return min(eligible,key=lambda s:(s["micro_MAE"],s["positive_only_MAE"],s["RMSE"],s["candidate"]))


def run():
    E.mkdir(parents=True,exist_ok=True)
    if (E/"selection_lock.json").exists() or (W/"models/final_221/manifest.json").exists():
        raise RuntimeError("Existing locked/final run: refusing training or TEST reopening")
    network=[]
    def forbidden(*args,**kwargs):
        network.append("blocked");raise RuntimeError("Phase2 research forbids network")
    socket.socket.connect=socket.socket.connect_ex=forbidden
    protocol=Protocol(E)
    config_path=W/"configs/phase2_candidate_configs.json"
    config=json.loads(config_path.read_text(encoding="utf-8"))
    dataset_path=W/"configs/dataset_config.json"
    dataset=json.loads(dataset_path.read_text(encoding="utf-8"))
    np.random.seed(config["seed"])
    protocol.event("candidate_selection_started",lightgbm_version=lgb.__version__,TEST_not_parsed=True)
    _,X,t,train_ids=read_partition(W,"train",dataset,protocol)
    supported=set(t.loc[t.case_count_h14>0,"disease_group_id"])
    manifest_path=W.parent/"weather_disease_ai_v3/deployment/lightgbm_h14_weather/model_manifest.json"
    deployed=json.loads(manifest_path.read_text(encoding="utf-8"))
    diseases=[str(d) for d in deployed["disease_order"]]
    if len(supported)!=221 or supported!=set(diseases):raise RuntimeError("TRAIN-supported disease universe mismatch")
    if dataset["feature_order"]!=deployed["feature_order"] or list(X.columns)!=deployed["feature_order"]:raise RuntimeError("45-feature order mismatch")
    columns=["disease_group_id","disease_group_name","train_nonzero_count","train_zero_rate","train_total_encounters_anchor_range","train_total_encounters_label_coverage","train_active_encounter_days_anchor_range","train_active_encounter_days_label_coverage","descriptive_support_group"]
    audit=pd.read_csv(W/"validation/pre_phase2_audit/disease_count_support_221.csv",usecols=columns,dtype={"disease_group_id":str}).set_index("disease_group_id")
    catalog=pd.read_csv(W/"data/processed/disease_catalog.csv",usecols=["disease_group_id","disease_group_name"],dtype={"disease_group_id":str}).set_index("disease_group_id")
    v3catalog=pd.read_csv(W.parent/"weather_disease_ai_v3/data/processed/disease_catalog.csv",usecols=["disease_group_id","disease_group_name"],dtype={"disease_group_id":str}).set_index("disease_group_id")
    if set(audit.index)!=supported:raise RuntimeError("Pre-audit universe differs")
    support={}
    for d in diseases:
        row=audit.loc[d]
        if row.disease_group_name!=catalog.loc[d,"disease_group_name"] or row.disease_group_name!=v3catalog.loc[d,"disease_group_name"]:raise RuntimeError("Disease name mismatch")
        support[d]={"disease_group_name":row.disease_group_name,"train_nonzero_windows":int(row.train_nonzero_count),"train_zero_rate":float(row.train_zero_rate),"train_encounter_count":int(row.train_total_encounters_label_coverage),"train_encounter_count_anchor_range":int(row.train_total_encounters_anchor_range),"train_active_encounter_days":int(row.train_active_encounter_days_label_coverage),"support_group":row.descriptive_support_group,"low_support_warning":row.descriptive_support_group in {"low_support","very_low_support"}}
    y=target_matrix(t,train_ids,diseases)
    del t
    for i,d in enumerate(diseases):
        if int((y[:,i]>0).sum())!=support[d]["train_nonzero_windows"]:raise RuntimeError("TRAIN support count mismatch")
    _,Xv,yv,val_ids=read_partition(W,"validation",dataset,protocol,diseases)
    if set(train_ids)&set(val_ids):raise RuntimeError("TRAIN/VAL overlap")
    locked_paths=[config_path,dataset_path,W/"schemas/feature_schema.json",W/"schemas/target_schema.json",W/"data/processed/contexts.csv.gz",W/"data/processed/targets_count_h14.csv.gz",W/"data/processed/daily_cases.csv.gz",W/"data/processed/disease_catalog.csv",W/"validation/pre_phase2_audit/disease_count_support_221.csv",Path(__file__),Path(__file__).with_name("evaluate_count_models.py"),*[W/f"data/splits/{s}_query_ids.csv" for s in ["train","validation","test"]]]
    hashes={str(p.resolve()):digest(p) for p in locked_paths}
    summaries=[];per_disease=[];group_metrics=[];candidate_details={}
    train_mean=y.mean(axis=0)
    for baseline,pred in [("always_zero",np.zeros(yv.shape)),("train_mean",np.tile(train_mean,(len(Xv),1)))]:
        s,rows,groups=evaluate(yv,pred,baseline,diseases,support)
        summaries.append(s);per_disease+=rows;group_metrics += [{"partition":"validation",**g} for g in groups]
    print("Universes verified: 221 diseases, 45 features; TEST partition not loaded. Baselines ready.",flush=True)
    for candidate in config["candidates"]:
        name=candidate["candidate"];directory=W/"models/phase2_candidates"/name
        directory.mkdir(parents=True,exist_ok=True)
        (directory/"README.md").write_text("NOT PRODUCTION. NOT FINAL. TRAIN-only candidate selected by VALIDATION.\n",encoding="utf-8")
        pred=np.empty(yv.shape);raw_count=np.empty(yv.shape);raw_model=np.empty(yv.shape);details=[];started=time.perf_counter()
        protocol.event("candidate_started",candidate=name)
        for i,d in enumerate(diseases):
            model=train_one(X,y[:,i],Xv,yv[:,i],config,candidate,protocol)
            best=int(model.best_iteration_)
            booster=save_booster(model.booster_,directory/f"disease_{int(d):03d}.txt",best)
            if booster.feature_name()!=dataset["feature_order"]:raise RuntimeError("Candidate feature association mismatch")
            raw_model[:,i]=booster.predict(Xv,num_threads=4)
            raw_count[:,i],pred[:,i]=prediction_to_counts(raw_model[:,i],name)
            details.append({"disease_group_id":d,**support[d],"best_iteration":best,"actual_tree_count":booster.num_trees(),"reached_iteration_cap":best==config["shared_parameters"]["n_estimators"],"raw_negative_count_predictions":int((raw_count[:,i]<0).sum()),"raw_count_prediction_min":float(raw_count[:,i].min()),"raw_count_prediction_max":float(raw_count[:,i].max()),"model_sha256":digest(directory/f"disease_{int(d):03d}.txt")})
            if (i+1)%25==0 or i==220:print(f"{name}: {i+1}/221; elapsed {time.perf_counter()-started:.1f}s",flush=True)
        s,rows,groups=evaluate(yv,pred,name,diseases,support)
        s.update(raw_negative_predictions=int((raw_count<0).sum()),raw_negative_fraction=float((raw_count<0).mean()),training_seconds=time.perf_counter()-started)
        for row,detail in zip(rows,details):row.update({k:v for k,v in detail.items() if k not in row})
        summaries.append(s);per_disease+=rows;group_metrics += [{"partition":"validation",**g} for g in groups]
        candidate_details[name]=details
        (E/"predictions").mkdir(exist_ok=True)
        np.savez_compressed(E/f"predictions/validation_{name}.npz",prediction=pred,raw_count_prediction=raw_count,raw_model_prediction=raw_model,actual=yv,disease_ids=np.asarray(diseases),query_ids=np.asarray(val_ids))
        write_json(directory/"manifest.json",{"candidate":name,"status":"NOT_PRODUCTION_NOT_FINAL","objective":candidate["objective"],"model_count":221,"fit_partition":"TRAIN only","models":details,"shared_parameters":candidate_parameters(config,candidate)})
        protocol.event("candidate_complete",candidate=name,validation_summary=s)
        save_frame(E/"validation_candidate_summary.csv",summaries)
        save_frame(E/"validation_per_disease_metrics.csv",per_disease)
        save_frame(E/"support_group_metrics.csv",group_metrics)
    selected=choose_recipe(summaries,config)
    if selected is None:
        write_json(E/"research_status.json",{"status":"NEEDS_RESEARCH","reason":"No candidate cleared predeclared baseline/positive-only gates","TEST_loaded":False,"final_model_count":0,"validation_summaries":summaries})
        protocol.event("no_eligible_recipe_TEST_not_opened")
        print("NEEDS_RESEARCH: no final refit or TEST evaluation.",flush=True)
        return
    chosen=next(c for c in config["candidates"] if c["candidate"]==selected["candidate"])
    name=chosen["candidate"];details=candidate_details[name]
    iterations={row["disease_group_id"]:row["best_iteration"] for row in details}
    # Representative same-seed TRAIN re-fits BEFORE lock/TEST, using real data only.
    support_values=np.array([support[d]["train_nonzero_windows"] for d in diseases])
    representatives=list(dict.fromkeys([diseases[int(support_values.argmax())],diseases[int(np.abs(support_values-np.median(support_values)).argmin())],diseases[int(support_values.argmin())]]))
    reproducibility=[]
    for d in representatives:
        protocol.assert_training();i=diseases.index(d);predictions=[]
        for repeat in range(2):
            model=lgb.LGBMRegressor(**candidate_parameters(config,chosen,iterations[d]))
            model.fit(X,training_target(y[:,i],name),categorical_feature=["age_group","gender","season"])
            predictions.append(model.predict(Xv))
        original=lgb.Booster(model_str=(W/f"models/phase2_candidates/{name}/disease_{int(d):03d}.txt").read_text(encoding="utf-8")).predict(Xv,num_threads=4)
        error=max(float(np.max(np.abs(predictions[0]-predictions[1]))),float(np.max(np.abs(predictions[0]-original))))
        if error>1e-12:raise RuntimeError("Same-seed reproducibility failed")
        reproducibility.append({"disease_group_id":d,"max_abs_error":error,"real_TRAIN_data_only":True})
    write_json(E/"reproducibility_checks.json",{"status":"PASS","representatives":reproducibility,"performed_before_TEST":True})
    protocol.event("reproducibility_complete",diseases=representatives)
    selected_path=W/"configs/phase2_selected_config.json"
    write_json(selected_path,{"candidate":chosen,"shared_parameters":candidate_parameters(config,chosen),"best_iteration":iterations,"selection_criteria":config["selection_rule"],"TEST_NOT_USED_FOR_SELECTION":True},exclusive=True)
    hashes[str(selected_path.resolve())]=digest(selected_path)
    lock={"chosen_candidate":name,"chosen_objective":chosen["objective"],"feature_schema_hash":digest(W/"schemas/feature_schema.json"),"target_schema_hash":digest(W/"schemas/target_schema.json"),"feature_order":dataset["feature_order"],"disease_ids":diseases,"TRAIN_IDs_hash":digest(W/"data/splits/train_query_ids.csv"),"VALIDATION_IDs_hash":digest(W/"data/splits/validation_query_ids.csv"),"TEST_IDs_hash":digest(W/"data/splits/test_query_ids.csv"),"shared_hyperparameters":candidate_parameters(config,chosen),"best_iteration":iterations,"validation_metric_summary":selected,"all_validation_candidates":summaries,"timestamp_utc":timestamp(),"client_task_date":config["client_task_date"],"reason_for_selection":"Minimum validation micro MAE among candidates clearing BOTH baselines on primary MAE and positive-only MAE and >=1% primary gain; support strata retained and reported, not filtered.","TEST_NOT_USED_FOR_SELECTION":True,"TEST_prior_history":"This historical benchmark was audited previously; no TEST partition or TEST metrics used during this Phase2 recipe selection; not a new untouched holdout.","locked_file_hashes":hashes,"versions":{p:importlib.metadata.version(p) for p in ["lightgbm","numpy","pandas"]}}
    for path,h in hashes.items():
        if digest(Path(path))!=h:raise RuntimeError("Input/code changed during selection")
    write_json(E/"selection_lock.json",lock,exclusive=True)
    protocol.set_locked()
    print(f"LOCKED {name}: validation MAE={selected['micro_MAE']:.6f}; TEST not loaded. Final refit...",flush=True)
    Xfit=pd.concat([X,Xv],ignore_index=True);yfit=np.concatenate([y,yv],axis=0)
    final_dir=W/"models/final_221";final_dir.mkdir(parents=True,exist_ok=True);models=[]
    feature_hash=digest(W/"schemas/feature_schema.json")
    for i,d in enumerate(diseases):
        protocol.assert_training(final=True)
        model=lgb.LGBMRegressor(**candidate_parameters(config,chosen,iterations[d]))
        model.fit(Xfit,training_target(yfit[:,i],name),categorical_feature=["age_group","gender","season"])
        filename=f"disease_{int(d):03d}.txt"
        booster=save_booster(model.booster_,final_dir/filename,iterations[d])
        if booster.feature_name()!=dataset["feature_order"]:raise RuntimeError("Final feature order mismatch")
        models.append({"disease_group_id":d,"model_path":filename,"objective":chosen["objective"],"feature_names":dataset["feature_order"],"feature_schema_sha256":feature_hash,"target":"case_count_h14","horizon":"D..D+13","best_iteration":iterations[d],"actual_tree_count":booster.num_trees(),"train_queries":len(train_ids),"validation_queries_used_during_selection":len(val_ids),"final_fit_queries":len(Xfit),**support[d],"model_sha256":digest(final_dir/filename)})
        if (i+1)%25==0 or i==220:print(f"Final {name}: {i+1}/221",flush=True)
    final_manifest={"model_count":221,"research_only":True,"production_integration":False,"selected_candidate":name,"objective":chosen["objective"],"target":"case_count_h14","horizon":"D..D+13","output_semantics":"estimated hospital encounter count for same age_group + gender in D..D+13; not personal probability, unique children, incidence, severity or medical priority","inverse_transform":chosen["inverse_transform"],"no_rounding":True,"training_protocol":"TRAIN-only candidates; VALIDATION-only early stopping and selection; locked iterations; final TRAIN+VALIDATION refit without early stopping","final_fit_partitions":["train","validation"],"TEST_used_in_fit":False,"TEST_used_in_selection":False,"disease_ids":diseases,"feature_order":dataset["feature_order"],"feature_count":45,"selection_lock_sha256":protocol.lock_hash,"code_config_hashes":hashes,"train_encounter_count_definition":"SUM daily encounters in TRAIN target-label coverage Jan7 2021..Dec27 2023; separate anchor-range count included; not unique patients","created_at_utc":timestamp(),"models":models}
    write_json(final_dir/"manifest.json",final_manifest,exclusive=True)
    protocol.refit_complete(final_dir/"manifest.json")
    _,Xt,yt,test_ids=read_partition(W,"test",dataset,protocol,diseases)
    if set(test_ids)&(set(train_ids)|set(val_ids)):raise RuntimeError("TEST ID overlap")
    final_pred=np.empty(yt.shape);raw_count=np.empty(yt.shape);raw_model=np.empty(yt.shape)
    for i,row in enumerate(models):
        if row["disease_group_id"]!=diseases[i]:raise RuntimeError("Model disease identity mismatch")
        model=lgb.Booster(model_str=(final_dir/row["model_path"]).read_text(encoding="utf-8"))
        raw_model[:,i]=model.predict(Xt,num_threads=4)
        raw_count[:,i],final_pred[:,i]=prediction_to_counts(raw_model[:,i],name)
    test_summary,test_rows,test_groups=evaluate(yt,final_pred,name,diseases,support)
    test_summary.update(raw_negative_predictions=int((raw_count<0).sum()),raw_negative_fraction=float((raw_count<0).mean()),objective=chosen["objective"],model_count=221,TEST_used_for_selection=False,selection_lock_sha256=protocol.lock_hash)
    for i,row in enumerate(test_rows):row.update(raw_negative_count_predictions=int((raw_count[:,i]<0).sum()),raw_count_prediction_min=float(raw_count[:,i].min()),raw_count_prediction_max=float(raw_count[:,i].max()))
    save_frame(E/"test_per_disease_metrics.csv",test_rows)
    group_metrics += [{"partition":"test",**g} for g in test_groups]
    save_frame(E/"support_group_metrics.csv",group_metrics)
    np.savez_compressed(E/"predictions/test_final_predictions.npz",prediction=final_pred,raw_count_prediction=raw_count,raw_model_prediction=raw_model,actual=yt,disease_ids=np.asarray(diseases),query_ids=np.asarray(test_ids))
    write_json(E/"test_final_summary.json",test_summary)
    very_low=[r for r in test_rows if r["support_group"]=="very_low_support"]
    save_frame(E/"very_low_support_test_metrics.csv",very_low)
    protocol.verify_lock()
    if network:raise RuntimeError("Unexpected network attempt")
    protocol.event("final_test_evaluated",candidate=name,test_summary=test_summary,network_calls=len(network),no_post_test_training=True)
    write_json(E/"research_status.json",{"status":"PASS_WITH_FINDINGS","candidate_models_trained":663,"final_model_count":221,"chosen_candidate":name,"TEST_used_for_selection":False,"TEST_opens_this_run":protocol.test_opens,"network_calls":len(network),"very_low_support_models":len(very_low),"model_reliability_for_very_low_support":"NOT_ESTABLISHED","no_production_integration":True})
    print("FINAL TEST:",json.dumps(test_summary,ensure_ascii=False,indent=2),flush=True)


if __name__=="__main__":run()
