"""Read-only audit of local weather sources. Writes evidence only in this folder.

Does not open patient workbooks/databases, import app.main, train, or fetch weather.
"""
from pathlib import Path
import sys
sys.dont_write_bytecode = True
import json
import hashlib
import importlib.util
import math
import re
import socket
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any
import numpy as np
import pandas as pd

A=Path(__file__).resolve().parent
R=A.parents[1]
C=R/'weather_disease_ai_count_v2'
V=R/'weather_disease_ai_v3'
E=Path(r'D:\OS_C\Bài học trên trường\Thực tập\Fullstack_2\ThucTap-main')

def read(p): return json.loads(p.read_text(encoding='utf-8-sig'))
def save(name,obj):
    p=(A/name).resolve();assert p.is_relative_to(A)
    p.write_text(json.dumps(obj,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf-8')
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1048576),b''):h.update(b)
    return h.hexdigest()
def module(name,p):
    spec=importlib.util.spec_from_file_location(name,p);m=importlib.util.module_from_spec(spec)
    sys.modules[name]=m;spec.loader.exec_module(m);return m

def run():
    attempts=[]
    def forbidden(*args,**kwargs):
        attempts.append('blocked');raise RuntimeError('Audit forbids outbound weather/app calls')
    socket.socket.connect=socket.socket.connect_ex=forbidden
    cp=module('audit_count_weather',C/'src/prepare_weather_data.py')
    cf=module('audit_count_features',C/'src/build_features.py')
    vf=module('audit_v3_pipeline',V/'src/data_pipeline.py')
    sys.path.insert(0,str(R/'seasonal_disease_backend'))
    from app.services.weather_ai_features import WeatherFeatureBuilder
    from app.services.weather_ai_count_service import WeatherAICountService
    config=read(C/'configs/dataset_config.json');order=config['feature_order'];mapping=config['category_mappings']
    manifest=read(V/'deployment/lightgbm_h14_weather/model_manifest.json')
    assert len(order)==45 and order==manifest['feature_order']
    inventory=[]
    rawpaths=[E/'seasonal_disease_backend/Tool/weather/open-meteo-10.79N106.63E6m.csv',
      E/'weather_disease_ai_v2/data/raw/weather_hcm_history.csv',E/'weather_disease_ai_v3/data/raw/weather_hcm_history.csv',
      V/'data/raw/weather_hcm_history.csv',C/'data/raw/weather/weather_hcm_history.csv']
    for p in rawpaths:
        if p.is_file():
            inventory.append({'path':str(p),'sha256':sha(p),'bytes':p.stat().st_size,
              'filesystem_mtime_utc':datetime.fromtimestamp(p.stat().st_mtime,timezone.utc).isoformat(),
              'filesystem_ctime_utc':datetime.fromtimestamp(p.stat().st_ctime,timezone.utc).isoformat(),
              'mtime_is_not_verified_download_time':True,'metadata_lines':p.read_text(encoding='utf-8-sig').splitlines()[:4]})
    expected=config['raw_and_split_provenance'][1]['source_sha256']
    assert len(inventory)==5 and {x['sha256'] for x in inventory}=={expected}
    meta=pd.read_csv(rawpaths[-1],nrows=1).iloc[0].to_dict()
    raw=pd.read_csv(rawpaths[-1],skiprows=3)
    times=pd.to_datetime(raw.time,errors='coerce')
    assert not times.isna().any()
    canonical=raw.rename(columns={col:col.split(' (')[0] for col in raw.columns}).copy();canonical.time=times
    hourly,parse_meta=cp.read_weather_hourly(rawpaths[-1]);v_hourly,_=vf.read_weather_hourly(rawpaths[-2])
    pd.testing.assert_frame_equal(hourly,v_hourly)
    expected_hours=pd.date_range(times.min(),times.max(),freq='h')
    days=canonical.assign(date=times.dt.normalize()).groupby('date').size()
    quality=[];wmo={0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99}
    for col in canonical.columns.drop('time'):
        values=pd.to_numeric(canonical[col],errors='coerce')
        bad=(values<0) if col not in ['temperature_2m','weather_code'] else pd.Series(False,index=values.index)
        if col=='temperature_2m':bad=(values<-50)|(values>60)
        if col=='relative_humidity_2m':bad|=values>100
        if col=='weather_code':bad=~values.isin(wmo)
        quality.append({'variable':col,'missing':int(values.isna().sum()),'nonfinite':int((~np.isfinite(values)).sum()),'min':float(values.min()),'max':float(values.max()),
          'mean':float(values.mean()),'zeros':int((values==0).sum()),'broad_range_flags':int(bad.sum()),'range_test_is_not_station_validation':True})
    pd.DataFrame(quality).to_csv(A/'quality_by_variable.csv',index=False)
    assert all(q['missing']==0 and q['nonfinite']==0 and q['broad_range_flags']==0 for q in quality)
    assert times.is_monotonic_increasing and not times.duplicated().any() and pd.DatetimeIndex(times).equals(expected_hours)
    assert days.eq(24).all()
    daily=cp.build_daily_weather(hourly);v_daily=vf.build_daily_weather(v_hourly)
    pd.testing.assert_frame_equal(daily,v_daily)
    stored_daily=pd.read_csv(C/'data/interim/daily_weather.csv.gz',parse_dates=['date'])
    assert daily.date.equals(stored_daily.date)
    daily_errors={col:float(np.max(np.abs(daily[col]-stored_daily[col]))) for col in daily.columns if col!='date'}
    assert max(daily_errors.values())<1e-10
    # Independent explicit slices: do not rely only on duplicated training/runtime code.
    group=canonical.assign(date=times.dt.normalize()).groupby('date',sort=True)
    agg={
      'temperature_mean':group.temperature_2m.mean(),'temperature_max':group.temperature_2m.max(),'temperature_min':group.temperature_2m.min(),
      'humidity_mean':group.relative_humidity_2m.mean(),'humidity_max':group.relative_humidity_2m.max(),'humidity_min':group.relative_humidity_2m.min(),
      'wind_speed_mean':group.wind_speed_10m.mean(),'wind_speed_max':group.wind_speed_10m.max(),
      'precipitation_sum':group.precipitation.sum(),'rain_sum':group.rain.sum(),'wind_gust_max':group.wind_gusts_10m.max(),
      'weather_code':group.weather_code.agg(lambda x:float(x.mode().min()))}
    independent=pd.DataFrame(index=pd.DatetimeIndex(daily.date));independent.index.name='anchor_date'
    for key,val in agg.items():independent['weather_code_current' if key=='weather_code' else key+'_current']=val
    independent['rain_day_current']=(agg['rain_sum']>0).astype(int)
    for w in [3,7]:
        for key in ['temperature_mean','temperature_max','temperature_min','humidity_mean','humidity_max','humidity_min','wind_speed_mean','wind_speed_max','precipitation_sum','rain_sum','wind_gust_max']:
            series=agg[key];operation=key.split('_')[-1]
            values=[]
            for i in range(len(series)):
                if i<w-1:values.append(float('nan'));continue
                a=series.iloc[i-w+1:i+1].to_numpy();values.append(float(getattr(np,operation)(a)))
            independent[f'{key}_{w}d']=values
        independent[f'rain_days_{w}d']=[float('nan') if i<w-1 else int((agg['rain_sum'].iloc[i-w+1:i+1]>0).sum()) for i in range(len(daily))]
        independent[f'rain_max_daily_{w}d']=[float('nan') if i<w-1 else float(agg['rain_sum'].iloc[i-w+1:i+1].max()) for i in range(len(daily))]
    independent=independent.round(6)
    train_features,provenance,weather_names=cf.build_weather_features(daily)
    v_features,v_provenance,v_weather_names=vf.build_weather_features(v_daily)
    pd.testing.assert_frame_equal(train_features,v_features)
    runtime_features=WeatherFeatureBuilder._weather_feature_frame(daily)
    assert weather_names==v_weather_names==order[6:]
    feature_checks=[]
    for col in weather_names:
        a=train_features[col].to_numpy();b=runtime_features[col].to_numpy();d=independent[col].to_numpy()
        assert np.array_equal(np.isnan(a),np.isnan(d)) and np.array_equal(np.isnan(a),np.isnan(b))
        good=np.isfinite(a)
        errs={'train_vs_runtime':float(np.max(np.abs(a[good]-b[good]))),'train_vs_independent_slices':float(np.max(np.abs(a[good]-d[good])))}
        assert max(errs.values())<1e-12
        feature_checks.append({'feature':col,'days_checked':int(good.sum()),**errs})
    contexts=pd.read_csv(C/'data/processed/contexts.csv.gz',parse_dates=['anchor_date']);vc=pd.read_csv(V/'data/processed/contexts.csv.gz',parse_dates=['anchor_date'])
    assert contexts.query_id.tolist()==vc.query_id.tolist()
    for col in order:
        if col in mapping:assert contexts[col].equals(vc[col])
        else:assert np.max(np.abs(contexts[col]-vc[col]))<1e-12
    aligned=train_features.set_index('anchor_date').loc[contexts.anchor_date]
    context_weather_max=float(np.max(np.abs(contexts[weather_names].to_numpy()-aligned[weather_names].to_numpy())))
    assert context_weather_max<1e-12
    builder=WeatherFeatureBuilder(order,mapping);service=WeatherAICountService(SimpleNamespace(feature_order=order,category_mappings=mapping))
    selected_days=['2021-01-07','2021-07-15','2023-01-15','2023-07-15','2024-02-29','2025-01-15','2025-04-13'];examples=[];runtime_max=0.
    for D in selected_days:
        D=pd.Timestamp(D);s=daily[daily.date.between(D-pd.Timedelta(days=6),D)];rows=s.assign(date=s.date.dt.strftime('%Y-%m-%d')).to_dict('records')
        h=hourly[hourly.time.between(D-pd.Timedelta(days=6),D+pd.Timedelta(hours=23))].assign(time=lambda x:x.time.dt.strftime('%Y-%m-%dT%H:%M')).to_dict('list')
        selected=contexts[contexts.anchor_date==D]
        for _,row in selected.iterrows():
            prepared=builder.prepare(row.age_group,row.gender,{'daily':rows},None,None,'Asia/Ho_Chi_Minh',D.date())
            count=service.prepare_hourly(row.age_group,row.gender,h,anchor_date=D.date(),weather_context_source='observed_historical',current_day_complete=True)
            target=np.array([mapping[col][row[col]] if col in mapping else row[col] for col in order],dtype=float)
            err=float(np.max(np.abs(prepared.encoded.to_numpy(dtype=float)[0]-target)));err2=float(np.max(np.abs(count.features.encoded.to_numpy(dtype=float)[0]-target)))
            runtime_max=max(runtime_max,err,err2);assert runtime_max<1e-12
        # Future weather D+1..D+13 cannot alter D features.
        changed=daily.copy();future=changed.date.between(D+pd.Timedelta(days=1),D+pd.Timedelta(days=13))
        changed.loc[future,changed.columns!='date']=99999
        newer=cf.build_weather_features(changed)[0].set_index('anchor_date').loc[D,weather_names].to_numpy(dtype=float)
        expected_row=train_features.set_index('anchor_date').loc[D,weather_names].to_numpy(dtype=float)
        assert np.array_equal(newer,expected_row)
        examples.append({'D':str(D.date()),'hours':len(h['time']),'current_start':str(D.date()),'current_end':str(D.date()),'3d_start':str((D-pd.Timedelta(days=2)).date()),'7d_start':str((D-pd.Timedelta(days=6)).date()),'target_end':str((D+pd.Timedelta(days=13)).date()),'runtime_contexts':len(selected),'future_weather_perturbation':'PASS'})
    daily_cases=pd.read_csv(C/'data/processed/daily_cases.csv.gz',usecols=['date'],parse_dates=['date'])
    hospital_dates=pd.date_range(daily_cases.date.min(),daily_cases.date.max())
    weather_days=pd.DatetimeIndex(daily.date)
    assert hospital_dates.isin(weather_days).all()
    utc=times.dt.tz_localize('Asia/Ho_Chi_Minh').dt.tz_convert('UTC')
    bangkok=times.dt.tz_localize('Asia/Bangkok').dt.tz_convert('UTC')
    assert utc.equals(bangkok)
    # Read model headers/parameter lines, no training or prediction.
    native=[]
    for family,path,idkey in [('v3',V/'deployment/lightgbm_h14_weather/model_manifest.json','disease_id'),('count',C/'models/final_221/manifest.json','disease_group_id')]:
        m=read(path)
        for row in m['models']:
            p=path.parent/row['model_path'];text=p.read_text(encoding='utf-8')
            feature_line=next(line for line in text.splitlines() if line.startswith('feature_names='))
            cat=re.search(r'\[categorical_feature: ([^\]]*)\]',text)
            cats=[int(x) for x in cat.group(1).split(',') if x.strip()]
            assert feature_line.split('=',1)[1].split()==order and cats==[0,1,3]
            native.append({'family':family,'disease_id':str(row[idkey]),'feature_count':45,'categorical_indices':cats,'weather_code_index':6,'weather_code_numerical':True})
    save('source_inventory.json',{'files':inventory,'raw_metadata':meta,'exact_original_request_URL':'UNKNOWN','requested_coordinates':'UNKNOWN','endpoint_or_model_selection':'UNKNOWN','verified_download_time':'UNKNOWN'})
    pd.DataFrame(feature_checks).to_csv(A/'feature_formula_checks.csv',index=False)
    pd.DataFrame(examples).to_csv(A/'representative_days.csv',index=False)
    save('model_feature_contract.json',native)
    save('provider_comparison.json',{'status':'NOT_RUN_SOURCE_UNKNOWN','weather_data_requests':0,'reason':'Original URL/model/request coordinates not recoverable; no random archive-vs-forecast comparison permitted','representative_local_checks_years':[2021,2023,2025]})
    results={'status':'PASS_WITH_FINDINGS','date':'2026-11-06','raw_sha256':expected,'raw_rows':len(raw),'raw_start':str(times.min()),'raw_end':str(times.max()),
      'days':len(days),'missing_hours':len(expected_hours.difference(times)),'duplicate_hours':int(times.duplicated().sum()),'invalid_timestamps':int(times.isna().sum()),'ordered':bool(times.is_monotonic_increasing),
      'days_with_other_than24_hours':int((days!=24).sum()),'metadata':meta,'weather_code_values':sorted(canonical.weather_code.unique().tolist()),'variables':quality,
      'rain_differs_from_precipitation_hours':int((canonical.rain!=canonical.precipitation).sum()),'wind_gust_lower_than_speed_hours':int((canonical.wind_gusts_10m<canonical.wind_speed_10m).sum()),
      'raw_to_saved_daily_max_errors':daily_errors,'weather_features_checked':len(feature_checks),'all_daily_formula_checks':'PASS','context_weather_max_error':context_weather_max,
      'count_v3_context_parity':'PASS','contexts_checked':len(contexts),'anchors_checked':int(contexts.anchor_date.nunique()),'context_start':str(contexts.anchor_date.min().date()),'context_end':str(contexts.anchor_date.max().date()),
      'target_max_end':str((contexts.anchor_date.max()+pd.Timedelta(days=13)).date()),'hospital_aggregate_date_min':str(daily_cases.date.min().date()),'hospital_aggregate_date_max':str(daily_cases.date.max().date()),
      'hospital_date_range_fully_covered_by_weather':True,'hospital_days_without_global_encounter_rows':len(hospital_dates.difference(daily_cases.date)),
      'runtime_45_feature_context_checks':sum(x['runtime_contexts'] for x in examples),'runtime_45_feature_max_error':runtime_max,'future_weather_leakage_checks':len(examples),'future_weather_leakage':'NONE_FOUND',
      'native_models_checked':len(native),'timezone_Bangkok_vs_HCM_UTC_instants_equal':True,'timestamps_with_UTC_calendar_date_different':int((utc.dt.date!=times.dt.date).sum()),
      'train_day_D_uses_all24_hours':True,'day_D_information_available_before_D':'NOT_ESTABLISHED: whole-day aggregates overlap target first day',
      'source_kind':'UNKNOWN','original_request_coordinates':'UNKNOWN','weather_provider_data_calls':0,'unexpected_network_attempts':attempts,
      'patient_workbook_or_database_opened':False,'app_main_imported':'app.main' in sys.modules,'training_performed':False}
    assert not attempts and not results['app_main_imported']
    save('measurements.json',results)
    print(json.dumps({k:results[k] for k in ['raw_sha256','raw_rows','raw_start','raw_end','days','missing_hours','duplicate_hours','weather_code_values','contexts_checked','runtime_45_feature_context_checks','runtime_45_feature_max_error','source_kind']},ensure_ascii=False,indent=2),flush=True)

if __name__=='__main__':run()
