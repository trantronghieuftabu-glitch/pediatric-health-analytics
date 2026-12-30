"""Audit immutable local inputs before training; never opens patient workbook or DB."""
from common import *

def run():
    block_network()
    features = feature_order(); assert len(features)==45 and [x for x in features if 'weather_code' in x]==[WC]
    config = read_json(COUNT/'configs/dataset_config.json')
    assert config['feature_order']==features
    c = load_contexts('count'); v = load_contexts('v3')
    assert c.query_id.tolist()==v.query_id.tolist()
    numeric = [x for x in features if x not in BASE_CATS]
    difference = float(np.max(np.abs(c[numeric].to_numpy()-v[numeric].to_numpy())))
    assert difference<1e-12
    assert all(c[col].equals(v[col]) for col in BASE_CATS)
    splits = {s:ids(s) for s in ['train','validation','test']}
    dates = {s:pd.to_datetime(c.loc[q,'anchor_date']) for s,q in splits.items()}
    for a,b in [('train','validation'),('validation','test')]:
        assert not set(splits[a]) & set(splits[b])
        assert dates[a].max()+pd.Timedelta(days=13)<dates[b].min()
    original_lock = read_json(V3/'deployment/lightgbm_h14_weather/locked_config.json')
    hashes = {}
    for s in splits:
        path=COUNT/f'data/splits/{s}_query_ids.csv'; hashes[str(path.relative_to(ROOT))]=sha(path)
        assert sha(path)==original_lock['locked_files_sha256'][f'data/splits/{s}_query_ids.csv']
    source_paths=[COUNT/'data/processed/contexts.csv.gz',COUNT/'data/processed/targets_count_h14.csv.gz',COUNT/'data/processed/daily_cases.csv.gz',V3/'data/processed/contexts.csv.gz',COUNT/'configs/phase2_selected_config.json']
    hashes.update({str(p.relative_to(ROOT)):sha(p) for p in source_paths})
    assert sha(V3/'data/processed/contexts.csv.gz')==original_lock['locked_files_sha256']['data/processed/contexts.csv.gz']
    # Verify immutable Count source hashes against the actual final fit's selection lock.
    count_lock=read_json(COUNT/'evaluation/phase2/selection_lock.json')
    locked=count_lock['locked_file_hashes']
    for p in source_paths[:3]:
        candidates=[h for old,h in locked.items() if old.replace('\\','/').endswith('weather_disease_ai_count_v2/'+p.relative_to(COUNT).as_posix())]
        assert len(candidates)==1 and sha(p)==candidates[0],str(p)
    weather={}
    known=set(c.loc[splits['train'],WC].dropna().astype(int))
    allowed={0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99}
    for s,q in splits.items():
        x=c.loc[q,WC]; codes=sorted(x.dropna().unique().tolist())
        assert all(z==int(z) and z in allowed for z in codes)
        weather[s]={'rows':len(x),'missing':int(x.isna().sum()),'values':codes,'counts':{str(int(k)):int(n) for k,n in x.value_counts().sort_index().items()},'unseen_from_train':sorted(set(map(int,codes))-known),'anchor_from':str(dates[s].min().date()),'anchor_to':str(dates[s].max().date())}
    sys.path.insert(0,str(COUNT/'src'))
    from prepare_weather_data import read_weather_hourly,build_daily_weather
    hourly,_=read_weather_hourly(COUNT/'data/raw/weather/weather_hcm_history.csv')
    daily=build_daily_weather(hourly)
    saved=pd.read_csv(COUNT/'data/interim/daily_weather.csv.gz')
    assert np.allclose(daily.weather_code_daily,saved.weather_code_daily,equal_nan=True)
    lookup=dict(zip(pd.to_datetime(daily.date).dt.strftime('%Y-%m-%d'),daily.weather_code_daily))
    assert (c[WC].to_numpy()==c.anchor_date.str[:10].map(lookup).to_numpy()).all()
    originals={}
    for family in ['v3','count']:
        _,m=manifest(family); records=[]
        for d in disease_ids():
            p,row=original_model(family,d); expected=row['sha256' if family=='v3' else 'model_sha256']
            assert sha(p)==expected
            model=lgb.Booster(model_str=p.read_text(encoding='utf-8'))
            assert model.feature_name()==features
            cats=list(model.params.get('categorical_feature',[]))
            if features.index(WC) in cats: raise RuntimeError(f'{family} already categorical; stop duplicate retraining')
            assert cats==[0,1,3]
            records.append({'disease_group_id':d,'path':str(p.relative_to(ROOT)),'sha256':expected,'trees':model.num_trees(),'categorical_indices':cats})
        originals[family]=records
    # TRAIN+VAL binary presence derived from the proven local count target, checked against
    # every original V3 final fit's recorded positive support. TEST is not needed for this check.
    ds=disease_ids(); trainval=splits['train']+splits['validation']; counts=load_counts(trainval,ds)
    v3rows=manifest('v3')[1]['models']
    assert all(int((counts[:,i]>0).sum())==row['positive_fit_queries'] for i,row in enumerate(v3rows))
    # Full reconstruction of train/validation H14 counts from local daily aggregates.
    raw_daily=pd.read_csv(COUNT/'data/processed/daily_cases.csv.gz',dtype={'disease_group_id':str})
    raw_daily['date']=pd.to_datetime(raw_daily.date)
    ctv=c.loc[trainval]; checks=0
    for (age,gender),group in ctv.groupby(['age_group','gender'],sort=False):
        subset=raw_daily[(raw_daily.age_group==age)&(raw_daily.gender==gender)&raw_daily.disease_group_id.isin(ds)]
        full_dates=pd.date_range(ctv.anchor_date.min(),pd.to_datetime(ctv.anchor_date.max())+pd.Timedelta(days=13))
        pivot=subset.pivot_table(index='date',columns='disease_group_id',values='case_count_day',aggfunc='sum').reindex(index=full_dates,columns=ds).fillna(0).to_numpy(dtype=np.int64)
        cum=np.vstack([np.zeros((1,len(ds)),dtype=np.int64),pivot.cumsum(axis=0)])
        offsets=(pd.to_datetime(group.anchor_date)-full_dates[0]).dt.days.to_numpy()
        actual=cum[offsets+14]-cum[offsets]
        index=pd.Index(trainval).get_indexer(group.query_id)
        assert np.array_equal(actual,counts[index]);checks+=actual.size
    report={'status':'PASS_WITH_FINDINGS','weather_code_features':[WC],'feature_order':features,'feature_count':45,
      'existing_models_weather_code':'NUMERICAL both families, 221 each','weather_by_split':weather,
      'hourly_weather_codes':sorted(hourly.weather_code.dropna().unique().tolist()),'hourly_missing':int(hourly.weather_code.isna().sum()),
      'daily_codes':sorted(daily.weather_code_daily.dropna().unique().tolist()),'aggregation':'hourly nonmissing mode; ties choose smallest sorted mode; current=D; no weather-code history feature',
      'contexts_parity_max_abs':difference,'source_hashes':hashes,'originals':originals,
      'purge_h14_pass':True,'trainval_target_pairs_recomputed':checks,'v3_final_positive_support_221_match':True,
      'V3_target_limitation':'original targets.csv.gz absent locally; binary target=(local proven count H14>0), supported by prior parity audit, full trainval daily reconstruction and all221 original positive support counts; not claiming original target-file hash verification',
      'test_limit':'historical test previously inspected; reused, not a new untouched holdout',
      'preprocessing':'age/gender/season mappings fit on TRAIN only, frozen for VAL/TEST/final refit; weather raw integer IDs; categorical unseen/invalid/missing => -1; numerical unchanged',
      'selection':'same original hyperparameters; independently early-stop numerical and categorical on VAL, lock iterations, refit TRAIN+VAL; no TEST-driven changes; threshold binary .5 fixed',
      'versions':{'python':sys.version,'lightgbm':lgb.__version__},
      'scientific_limit':'D-day weather includes whole day, H14 overlapping queries, one seed, no independent inferential significance',
      'technical_reference':'https://lightgbm.readthedocs.io/en/latest/Advanced-Topics.html#categorical-feature-support'}
    write_json(EXP/'results/audit/weather_code_audit.json',report)
    print('AUDIT PASS: 442 original models verified, 45 features, one weather-code column, trainval target reconstruction',checks,flush=True)

if __name__=='__main__':run()
