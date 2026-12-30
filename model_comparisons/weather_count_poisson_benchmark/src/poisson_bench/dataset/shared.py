from dataclasses import dataclass
from pathlib import Path
import gzip
import io
import numpy as np
import pandas as pd
from ..common import EXPERIMENT,ROOT,M2,CATEGORIES,read_json,save_json,sha

class DataError(ValueError):pass

def selected_csv(path,queries,dtypes):
    """Scan compressed bytes, but parse/retain only the authorized partition."""
    wanted=set(queries)
    with gzip.open(path,'rt',encoding='utf-8') as f:
        header=next(f)
        if not header.startswith('query_id,'):raise DataError('query_id must be first CSV field')
        lines=[header]+[line for line in f if line.split(',',1)[0].strip('"') in wanted]
    return pd.read_csv(io.StringIO(''.join(lines)),dtype=dtypes)

def validate_ids(ids,name):
    if not ids or len(ids)!=len(set(ids)) or any(not isinstance(q,str) or not q for q in ids):
        raise DataError(f'Duplicate, empty, or invalid {name}')

def validate_features(frame,order,mapping):
    if list(frame.columns)!=list(order) or len(order)!=45 or len(set(order))!=45:
        raise DataError('Missing/reordered/duplicate feature; must be exactly locked45')
    for col in CATEGORIES:
        if frame[col].isna().any() or not frame[col].isin(mapping[col]).all():raise DataError(f'Invalid categorical values: {col}')
    numeric=frame.drop(columns=list(CATEGORIES)).to_numpy(dtype=float)
    if not np.isfinite(numeric).all():raise DataError('Unexpected NaN/Inf features')

def expand_targets(targets,queries,diseases,catalog_ids,contract):
    validate_ids(queries,'query IDs');validate_ids(diseases,'disease IDs')
    if contract.get('storage')!='sparse_positive_counts' or contract.get('missing_valid_pair_means')!=0:
        raise DataError('No explicit M2 zero contract: cannot fill absent targets')
    if targets.duplicated(['query_id','disease_group_id']).any():raise DataError('Duplicate target identity')
    if not set(targets.query_id).issubset(queries) or not set(targets.disease_group_id).issubset(catalog_ids):raise DataError('Unknown target identity is not zero')
    v=pd.to_numeric(targets.case_count_h14,errors='raise').to_numpy(dtype=float)
    if not np.isfinite(v).all() or (v<=0).any() or (v!=np.floor(v)).any():raise DataError('Sparse targets must be positive finite integers; no NaN imputation')
    qi={q:i for i,q in enumerate(queries)};di={d:i for i,d in enumerate(diseases)}
    out=np.zeros((len(queries),len(diseases)),dtype=np.int64)
    selected=targets[targets.disease_group_id.isin(di)]
    out[selected.query_id.map(qi).to_numpy(),selected.disease_group_id.map(di).to_numpy()]=selected.case_count_h14.to_numpy(dtype=np.int64)
    return out

@dataclass
class Partition:
    split:str
    query_ids:tuple[str,...]
    disease_ids:tuple[str,...]
    raw:pd.DataFrame
    target:np.ndarray
    dates:pd.Series

class M2Dataset:
    """References locked original M2 files; never rebuilds weather or edits labels.

    Test labels are filtered out before CSV parsing during Train/Validation loads.
    An evaluator must present the finalized, verified lock to open Test.
    """
    def __init__(self,manifest=None):
        self.manifest=read_json(manifest or EXPERIMENT/'data/shared/manifest.json')
        self.verify()
        self.order=self.manifest['feature_order'];self.mapping=self.manifest['category_mappings_train_only']
        self.diseases=self.manifest['disease_ids'];validate_ids(self.diseases,'disease IDs')
        cfg=read_json(M2/'configs/dataset_config.json');native=read_json(M2/'models/final_221/manifest.json')
        if len(self.diseases)!=221 or self.diseases!=native['disease_ids']:raise DataError('Missing/reordered disease groups')
        if self.order!=cfg['feature_order'] or self.order!=native['feature_order']:raise DataError('Feature schema/order mismatch')
        if self.mapping!=cfg['category_mappings']:raise DataError('Category mapping mismatch')
        if self.manifest['target_contract']!=read_json(M2/'schemas/target_schema.json'):raise DataError('Target schema mismatch')
        self.access_log=[]

    def verify(self):
        for rel,h in self.manifest['source_hashes'].items():
            p=ROOT/rel
            if not p.is_file():raise FileNotFoundError(p)
            if sha(p)!=h:raise DataError(f'Source hash mismatch: {rel}')

    def load(self,split,*,test_lock=None):
        if split not in ['train','validation','test']:raise DataError('Unknown split')
        if split=='test':
            if test_lock is None:raise DataError('Test access forbidden before completed refits/selection lock')
            lock=read_json(test_lock)
            if lock.get('stage')!='FINAL_REFITS_COMPLETE' or lock.get('dataset_manifest_sha256')!=sha(EXPERIMENT/'data/shared/manifest.json'):
                raise DataError('Invalid Test lock')
        self.verify()
        queries=pd.read_csv(M2/f'data/splits/{split}_query_ids.csv',dtype=str).query_id.tolist()
        validate_ids(queries,'query IDs')
        if len(queries)!=self.manifest['split_counts'][split]:raise DataError('Split sample count mismatch')
        c=selected_csv(M2/'data/processed/contexts.csv.gz',queries,{'query_id':str})
        if c.query_id.duplicated().any():raise DataError('Duplicate context')
        c=c.set_index('query_id').loc[queries]
        frame=c[self.order].copy();validate_features(frame,self.order,self.mapping)
        # Read selected CSV rows only; no Test target parsing in training.
        targets=selected_csv(M2/'data/processed/targets_count_h14.csv.gz',queries,{'query_id':str,'disease_group_id':str})
        catalog=set(pd.read_csv(M2/'data/processed/disease_catalog.csv',dtype=str).disease_group_id)
        y=expand_targets(targets,queries,self.diseases,catalog,self.manifest['target_contract'])
        self.access_log.append({'split':split,'labels_parsed':True,'rows':len(queries),'query_ids_sha256':sha(M2/f'data/splits/{split}_query_ids.csv')})
        return Partition(split,tuple(queries),tuple(self.diseases),frame,y,pd.to_datetime(c.anchor_date))

def prepare():
    destination=EXPERIMENT/'data/shared/manifest.json'
    if destination.exists():raise FileExistsError('Dataset manifest already exists; verify instead of overwrite')
    selected=read_json(M2/'evaluation/phase2/selection_lock.json');model=read_json(M2/'models/final_221/manifest.json')
    cfg=read_json(M2/'configs/dataset_config.json');target=read_json(M2/'schemas/target_schema.json')
    sources={}
    for name,h in selected['locked_file_hashes'].items():
        p=Path(name)
        if not p.is_file() or sha(p)!=h:raise DataError(f'M2 training artifact incompatibility: {p.name}')
        if not p.resolve().is_relative_to(ROOT):raise DataError('Source outside Graduation')
        sources[str(p.relative_to(ROOT))]=h
    for p in [M2/'data/raw/weather/weather_hcm_history.csv',M2/'models/final_221/manifest.json',M2/'evaluation/phase2/selection_lock.json',
      M2/'evaluation/phase3/ranking_rule_lock.json']:
        sources[str(p.relative_to(ROOT))]=sha(p)
    ids=model['disease_ids'];validate_ids(ids,'disease IDs')
    if ids!=selected['disease_ids'] or len(ids)!=221 or len(model['models'])!=221:raise DataError('M2 disease association mismatch')
    order=cfg['feature_order']
    if order!=model['feature_order'] or order!=selected['feature_order'] or len(order)!=45:raise DataError('M2 feature schema mismatch')
    # Do not open held-out labels here. Schema/feature/split audits may inspect X IDs.
    c=pd.read_csv(M2/'data/processed/contexts.csv.gz',dtype={'query_id':str});validate_ids(c.query_id.tolist(),'context IDs')
    partitions={s:pd.read_csv(M2/f'data/splits/{s}_query_ids.csv',dtype=str).query_id.tolist() for s in ['train','validation','test']}
    for qi in partitions.values():validate_ids(qi,'split IDs')
    if any(set(partitions[a])&set(partitions[b]) for a,b in [('train','validation'),('train','test'),('validation','test')]):raise DataError('Overlapping splits')
    by_id=c.set_index('query_id');boundaries=[]
    for first,second in [('train','validation'),('validation','test')]:
        end=pd.to_datetime(by_id.loc[partitions[first],'anchor_date']).max();start=pd.to_datetime(by_id.loc[partitions[second],'anchor_date']).min()
        if (start-end).days!=14:raise DataError('Locked13-day purge mismatch')
        boundaries.append({'previous':first,'next':second,'last_anchor':str(end.date()),'next_anchor':str(start.date()),'purge_days':13})
    train=by_id.loc[partitions['train']]
    mapping={col:{v:i for i,v in enumerate(sorted(train[col].unique()))} for col in CATEGORIES}
    if mapping!=cfg['category_mappings']:raise DataError('Original category mappings differ from Train-only encoder')
    validate_features(c[order],order,mapping)
    hospital=pd.read_csv(M2/'data/processed/daily_cases.csv.gz',usecols=['date'],parse_dates=['date']).date
    missing=pd.date_range(hospital.min(),hospital.max()).difference(hospital)
    if len(missing)!=40:raise DataError('M2 locked coverage assumption changed')
    manifest={'research_only':True,'version':1,'source_hashes':sources,'feature_order':order,'feature_count':45,'disease_ids':ids,'disease_count':221,
      'category_mappings_train_only':mapping,'split_counts':{s:len(q) for s,q in partitions.items()},'split_id_paths':{s:f'weather_disease_ai_count_v2/data/splits/{s}_query_ids.csv' for s in partitions},
      'purge':boundaries,'target_contract':target,'no_added_history_feature':True,'weather_code':'Numerical','snapshot_type':'Reference adapter, no duplicate patient/weather pipeline or raw workbook copies',
      'hospital_unobserved_global_dates':missing.strftime('%Y-%m-%d').tolist(),'coverage_policy':'Preserve original M2 sparse-zero contract and ALL original contexts, including40 dates with uncertain hospital coverage; no new imputation or exclusion',
      'test_labels_opened':False}
    save_json(destination,manifest,exclusive=True)
    ds=M2Dataset();tr=ds.load('train');va=ds.load('validation')
    if ((tr.target>0).sum(axis=0)==0).any():raise DataError('221 Train-supported disease contract violated')
    support=pd.DataFrame({'disease_group_id':ids,'train_nonzero_queries':(tr.target>0).sum(axis=0),'train_mean':tr.target.mean(axis=0)})
    support.to_csv(EXPERIMENT/'data/shared/train_support.csv',index=False)
    save_json(EXPERIMENT/'reports/audit/dataset_checks.json',{'status':'PASS','access_log':ds.access_log,'split_counts':manifest['split_counts'],
      'weather_feature_count':39,'demographic_calendar_features':6,'no_Test_targets_parsed':True,'unknown_coverage_days_preserved':40})
    print('SHARED DATASET PASS',manifest['split_counts'],'221 diseases;45 features;Test targets NOT parsed',flush=True)
