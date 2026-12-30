"""Count-scale evaluation, streaming partition reads and TEST boundary guards."""
from __future__ import annotations
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
from pathlib import Path
import numpy as np
import pandas as pd


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def digest(path):
    h=hashlib.sha256()
    with Path(path).open("rb") as f:
        for block in iter(lambda:f.read(1048576),b""):h.update(block)
    return h.hexdigest()


def write_json(path, value, exclusive=False):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open("x" if exclusive else "w",encoding="utf-8") as f:
        json.dump(value,f,ensure_ascii=False,indent=2,allow_nan=False)
        f.write("\n")


class Protocol:
    """No TEST partition parsed until an immutable lock and final refit exist."""
    def __init__(self, directory):
        self.directory=Path(directory)
        self.phase="selection"
        self.lock_hash=None
        self.test_opens=0

    def event(self,name,**details):
        self.directory.mkdir(parents=True,exist_ok=True)
        with (self.directory/"protocol_events.jsonl").open("a",encoding="utf-8") as file:
            file.write(json.dumps({"event":name,"timestamp_utc":timestamp(),"stage":self.phase,**details},ensure_ascii=False)+"\n")

    def assert_training(self,final=False):
        if self.test_opens or self.phase=="test_opened":raise RuntimeError("Training forbidden after TEST opened")
        if final:
            self.verify_lock()
            if self.phase!="locked":raise RuntimeError("Final refit requires locked recipe")
        elif self.phase!="selection":raise RuntimeError("Candidate training only allowed before selection lock")

    def set_locked(self):
        if self.phase!="selection" or self.test_opens:raise RuntimeError("Invalid lock transition")
        path=self.directory/"selection_lock.json"
        if not path.is_file():raise RuntimeError("selection_lock.json must exist")
        self.lock_hash=digest(path)
        self.phase="locked"
        self.event("selection_locked",selection_lock_sha256=self.lock_hash)

    def verify_lock(self):
        path=self.directory/"selection_lock.json"
        if not self.lock_hash or not path.is_file() or digest(path)!=self.lock_hash:raise RuntimeError("Selection lock missing or changed")
        lock=json.loads(path.read_text(encoding="utf-8"))
        if lock.get("TEST_NOT_USED_FOR_SELECTION") is not True:raise RuntimeError("Invalid selection protocol")
        for path,h in lock["locked_file_hashes"].items():
            if digest(Path(path))!=h:raise RuntimeError("Locked code/config/input changed: "+path)
        return lock

    def refit_complete(self,manifest_path):
        self.verify_lock()
        if self.phase!="locked":raise RuntimeError("Invalid refit transition")
        manifest=json.loads(Path(manifest_path).read_text(encoding="utf-8"))
        if manifest["model_count"]!=221 or len(manifest["models"])!=221:raise RuntimeError("Final refit needs 221 models")
        for row in manifest["models"]:
            if digest(Path(manifest_path).parent/row["model_path"])!=row["model_sha256"]:raise RuntimeError("Final model hash mismatch")
        self.phase="refit_complete"
        self.event("final_refit_complete",model_count=221,manifest_sha256=digest(manifest_path))

    def authorize_partition(self,partition):
        if partition=="test":
            self.verify_lock()
            if self.phase!="refit_complete" or self.test_opens:raise RuntimeError("TEST requires final refit and can be opened only once")
            self.phase="test_opened";self.test_opens+=1
            self.event("test_partition_opened",test_open_number=self.test_opens)
        elif partition not in {"train","validation"} or self.phase!="selection":
            raise RuntimeError("Unexpected partition read: "+partition)


def selected_gzip_csv(path,query_ids,dtypes):
    """Filter lines on query ID BEFORE pandas parses features or target counts.

    Hashing/decompression scans bytes including other partitions, but their rows
    are never parsed/retained as candidate input. No access to TEST metrics/data.
    """
    retained=[]
    selected=set(query_ids)
    with gzip.open(path,"rt",encoding="utf-8",newline="") as file:
        header=file.readline()
        if not header.startswith("query_id,"):raise ValueError("query_id must be the first field")
        retained.append(header)
        for line in file:
            key=line.split(",",1)[0].strip('"')
            if key in selected:retained.append(line)
    frame=pd.read_csv(io.StringIO("".join(retained)),dtype=dtypes)
    if not set(frame.query_id).issubset(selected):raise ValueError("Partition row leak")
    return frame


def read_partition(workspace,partition,config,protocol,disease_ids=None):
    protocol.authorize_partition(partition)
    ids=pd.read_csv(workspace/f"data/splits/{partition}_query_ids.csv",dtype=str).query_id.tolist()
    if len(ids)!=len(set(ids)):raise ValueError("Duplicate split IDs")
    c=selected_gzip_csv(workspace/"data/processed/contexts.csv.gz",ids,{"query_id":str})
    if c.query_id.duplicated().any() or set(c.query_id)!=set(ids):raise ValueError("Context identity mismatch")
    c=c.set_index("query_id",drop=False).loc[ids].reset_index(drop=True)
    X=c[config["feature_order"]].copy()
    for column,mapping in config["category_mappings"].items():X[column]=X[column].map(mapping)
    if list(X.columns)!=config["feature_order"] or len(X.columns)!=45 or not np.isfinite(X.to_numpy(dtype=float)).all():raise ValueError("Feature contract mismatch")
    targets=selected_gzip_csv(workspace/"data/processed/targets_count_h14.csv.gz",ids,{"query_id":str,"disease_group_id":str})
    if targets.duplicated(["query_id","disease_group_id"]).any():raise ValueError("Duplicate target identity")
    if not pd.api.types.is_integer_dtype(targets.case_count_h14) or (targets.case_count_h14<0).any():raise ValueError("Count target contract mismatch")
    protocol.event("partition_loaded",partition=partition,queries=len(ids),feature_count=45,parsed_target_rows=len(targets),retained_query_ids_hash=hashlib.sha256(("\n".join(ids)+"\n").encode()).hexdigest())
    if disease_ids is None:return c,X,targets,ids
    y=target_matrix(targets,ids,disease_ids)
    return c,X,y,ids


def target_matrix(targets,ids,diseases):
    q={v:i for i,v in enumerate(ids)};d={v:i for i,v in enumerate(diseases)}
    selected=targets.loc[targets.disease_group_id.isin(d)]
    out=np.zeros((len(ids),len(diseases)),dtype=np.int64)
    out[selected.query_id.map(q).to_numpy(dtype=int),selected.disease_group_id.map(d).to_numpy(dtype=int)]=selected.case_count_h14.to_numpy()
    return out


def training_target(counts,candidate):
    if not np.isfinite(counts).all() or (counts<0).any() or not np.equal(counts,np.floor(counts)).all():raise ValueError("Expected nonnegative count targets")
    return np.log1p(counts) if candidate=="log1p_l2" else counts


def prediction_to_counts(raw,candidate):
    raw=np.asarray(raw,dtype=float)
    with np.errstate(over="raise",invalid="raise"):
        count=np.expm1(raw) if candidate=="log1p_l2" else raw.copy()
    if not np.isfinite(count).all():raise ValueError("Nonfinite count prediction")
    return count,np.maximum(count,0.0)


def mae_eval(actual_counts,candidate):
    actual=np.asarray(actual_counts)
    def evaluate(unused_target,raw):
        _,pred=prediction_to_counts(raw,candidate)
        if len(pred)!=len(actual):raise ValueError("Eval partition size mismatch")
        return "count_mae",float(np.abs(pred-actual).mean()),False
    return evaluate


def basic_metrics(actual,pred):
    actual=np.asarray(actual);pred=np.asarray(pred)
    if actual.shape!=pred.shape or not np.isfinite(pred).all() or (pred<0).any():raise ValueError("Invalid count prediction array")
    error=pred-actual;positive=actual>0;zero=~positive
    return {"pairs":int(actual.size),"micro_MAE":float(np.abs(error).mean()),"RMSE":float(np.sqrt(np.square(error).mean())),"positive_only_MAE":float(np.abs(error[positive]).mean()) if positive.any() else None,"bias":float(error.mean()),"zero_actual_mean_prediction":float(pred[zero].mean()) if zero.any() else None,"positive_pairs":int(positive.sum()),"zero_pairs":int(zero.sum()),"prediction_min":float(pred.min()),"prediction_max":float(pred.max()),"actual_mean":float(actual.mean()),"prediction_mean":float(pred.mean())}


def ranking_metrics(actual,pred):
    order=np.argsort(-pred,axis=1,kind="stable")
    ideal_order=np.argsort(-actual,axis=1,kind="stable")
    valid=actual.sum(axis=1)>0
    result={"ranking_valid_queries":int(valid.sum()),"ranking_zero_positive_queries":int((~valid).sum())}
    for k in [5,10]:
        width=min(k,actual.shape[1]);discount=1/np.log2(np.arange(2,width+2))
        dcg=(np.take_along_axis(actual,order[:,:width],axis=1)*discount).sum(axis=1)
        ideal=(np.take_along_axis(actual,ideal_order[:,:width],axis=1)*discount).sum(axis=1)
        result[f"NDCG_at_{k}"]=float((dcg[valid]/ideal[valid]).mean()) if valid.any() else None
    width=min(5,actual.shape[1])
    overlap=(order[:,:width,None]==ideal_order[:,None,:width]).any(axis=2).sum(axis=1)/width
    result["top5_overlap"]=float(overlap[valid].mean()) if valid.any() else None
    return result


def evaluate(actual,pred,candidate,diseases,support):
    summary=basic_metrics(actual,pred)
    rows=[]
    for i,disease in enumerate(diseases):
        row={"candidate":candidate,"disease_group_id":disease,**support[disease],**basic_metrics(actual[:,i],pred[:,i])}
        row["MAE"]=row["micro_MAE"]
        rows.append(row)
    summary["macro_MAE"]=float(np.mean([row["MAE"] for row in rows]))
    summary.update(ranking_metrics(actual,pred))
    summary["candidate"]=candidate
    groups=[]
    for group in ["very_high_support","high_support","medium_support","low_support","very_low_support"]:
        indices=[i for i,d in enumerate(diseases) if support[d]["support_group"]==group]
        if indices:
            s=basic_metrics(actual[:,indices],pred[:,indices]);s["macro_MAE"]=float(np.mean([rows[i]["MAE"] for i in indices]))
            groups.append({"candidate":candidate,"support_group":group,"disease_count":len(indices),**s})
    return summary,rows,groups
