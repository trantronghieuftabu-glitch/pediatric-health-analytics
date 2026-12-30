import platform
import numpy as np
import pandas as pd
import lightgbm as lgb
from .common import *
from .data import verify_sources, load_partitions
from .predictions import native_replay
from .evaluation import score_partition
from .reporting import write_report


def main():
    offline()
    require(not output('data/manifest.json').exists(), 'Completed run exists; do not overwrite research evidence')
    print('Verifying original locks and 442 model hashes',flush=True)
    vm,mm,sources=verify_sources()
    print('Source locks verified; aligning labels, contexts, selection archives',flush=True)
    partitions,checks,mapping,catalog,details=load_partitions(vm,mm)
    evidence={}; allrows=[]; bundles={}
    for split,part in partitions.items():
        rows,per,orders,overlap,comparison=score_partition(part)
        for r in rows:r['split']=split
        allrows.extend(rows);bundles[split]=(rows,per,orders,overlap,comparison)
        records=[]
        for i,q in enumerate(part['queries']):
            r={'query_id':q,'actual_total':int(part['actual'][i].sum()),'top5_overlap':overlap[i]}
            for model in ('V3','M2'):
                for goal in ('Binary','Count','captured_count'):r[f'{model}_{goal}']=per[model][goal][i]
            records.append(r)
        pd.DataFrame(records).to_csv(output(f'reports/{split}_per_query.csv'),index=False,mode='x')
        tops=[]
        for model in ('V3','M2'):
            for i,q in enumerate(part['queries']):
                for rank,j in enumerate(orders[model][i],1):
                    tops.append({'query_id':q,'model':model,'rank':rank,'disease_group_id':part['diseases'][j],'actual_count_h14':int(part['actual'][i,j]),'has_case_h14':int(part['actual'][i,j]>0)})
        pd.DataFrame(tops).to_csv(output(f'reports/{split}_top5.csv'),index=False,mode='x')
        evidence[split]=comparison
    test={r['model']:r for r in bundles['test'][0]}
    val={r['model']:r for r in bundles['validation'][0]}
    baselines=[('V3 Precision',test['V3']['Precision@5'],.7630591630591631),
               ('M2 Precision',test['M2']['Precision@5'],.7434343434343434),
               ('V3 Binary NDCG',test['V3']['Binary NDCG@5'],.920724264449551),
               ('M2 Count NDCG',test['M2']['Count NDCG@5'],.7673129564458552)]
    for name,actual,expected in baselines:require(abs(actual-expected)<1e-12,f'Baseline mismatch: {name}')
    metadata=read_json(V3_VAL/'run_metadata.json')
    benchmark=pd.read_csv(EUREKA/'benchmarks/lightgbm_ovr_h3_h7_h14/benchmark_results.csv')
    lockedrow=benchmark[benchmark.run_name=='h14_with_weather'].iloc[0]
    require(abs(val['V3']['Binary NDCG@5']-metadata['ndcg_at_5'])<1e-12,'V3 Validation metadata mismatch')
    require(abs(val['V3']['Binary NDCG@5']-lockedrow.ndcg_at_5)<1e-12,'V3 locked Validation metrics mismatch')
    require(abs(val['V3']['Precision@5']*2748/2304-metadata['precision_at_5'])<1e-12,'V3 positive-only Precision contract mismatch')
    selection=read_json(M2/'evaluation/phase2/selection_lock.json')
    require(abs(val['M2']['Count NDCG@5']-selection['validation_metric_summary']['NDCG_at_5'])<1e-12,'M2 Validation lock mismatch')
    print('Alignment and 4 Test baseline checks PASS; replay final models on Test only',flush=True)
    replay=native_replay(partitions['test'],vm,mm,mapping)
    pd.DataFrame(allrows).to_csv(output('reports/summary.csv'),index=False,mode='x')
    save_json('reports/comparison.json',evidence)
    save_json('reports/audit/identity_checks.json',{'status':'PASS','alignment':checks,'native_test_replay':replay,'baseline_checks':[{'name':n,'actual':a,'expected':e,'pass':True} for n,a,e in baselines],'validation_native_replay':'NOT AVAILABLE: original V3 TRAIN-only selection models were not persisted; no final-refit model used on Validation'})
    sources[str(output('configs/protocol.json'))]=sha(output('configs/protocol.json'))
    save_json('data/manifest.json',{'status':'PASS','source_hashes':sources,'disease_ids':mm['disease_ids'],'feature_order':mm['feature_order'],'category_mappings':mapping,'alignment':checks,'native_replay':replay,'versions':{'python':platform.python_version(),'numpy':np.__version__,'pandas':pd.__version__,'lightgbm':lgb.__version__},'primary_predictions':'original archived scores, not newly trained models','training_calls':0,'eligibility_filter':False})
    write_report(partitions,bundles,catalog,replay,checks)
    print(pd.DataFrame(allrows).to_string(index=False),flush=True)
    print('COMPLETE: reports/HEAD_TO_HEAD_REPORT.md',flush=True)
