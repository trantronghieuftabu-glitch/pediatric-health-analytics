import sys
import numpy as np
import pandas as pd
from .common import ROOT, EUREKA, M2, V3_BUNDLE, V3_TEST, V3_VAL, read_json, sha, require, verify_hash

# Reuse audited sparse-zero adapter and evaluator; do not rebuild the dataset.
sys.path.insert(0, str(ROOT / 'model_comparisons/weather_count_poisson_benchmark/src'))
from poisson_bench.dataset.shared import selected_csv, expand_targets, validate_features, validate_ids


def equal_ids(actual, expected, name):
    validate_ids(list(actual), name)
    require(list(actual) == list(expected), f'{name} identity/order mismatch')


def verify_sources():
    sources = {}
    def check(path, expected=None):
        path = path.resolve()
        if expected:
            verify_hash(path, expected)
        sources[str(path)] = sha(path)

    locked = read_json(V3_BUNDLE / 'locked_config.json')
    # Original locks include raw inputs and producer/config/metric provenance.
    for name, digest in locked['locked_files_sha256'].items():
        from pathlib import Path
        p = Path(name) if Path(name).is_absolute() else EUREKA / name
        check(p, digest)
    mlock = read_json(M2 / 'evaluation/phase2/selection_lock.json')
    for name, digest in mlock['locked_file_hashes'].items():
        check(PathOrOriginal(name), digest)
    integrity = read_json(V3_TEST / 'integrity.json')
    for name, digest in integrity['output_sha256'].items():
        check(V3_TEST / name, digest)
    vm = read_json(V3_BUNDLE / 'model_manifest.json')
    mm = read_json(M2 / 'models/final_221/manifest.json')
    equal_ids(vm['disease_order'], mm['disease_ids'], 'Model diseases')
    require(len(mm['disease_ids']) == 221 and len(mm['feature_order']) == 45, '221/45 contract')
    require(vm['feature_order'] == mm['feature_order'] == mlock['feature_order'], 'Feature order mismatch')
    require(read_json(V3_BUNDLE/'feature_schema.json')['feature_order'] == mm['feature_order'], 'V3 feature schema mismatch')
    require(read_json(M2/'schemas/feature_schema.json')['feature_order'] == mm['feature_order'], 'M2 feature schema mismatch')
    require(vm['training_data'] == 'TRAIN + VALIDATION only' and not vm['test_used_for_training'], 'V3 training identity')
    require(mm['objective'] == 'poisson' and not mm['TEST_used_in_fit'], 'M2 training identity')
    for model, base, key in [(vm, V3_BUNDLE, 'sha256'), (mm, M2 / 'models/final_221', 'model_sha256')]:
        require(len(model['models']) == 221, 'Model count mismatch')
        ids = [str(x.get('disease_id', x.get('disease_group_id'))) for x in model['models']]
        equal_ids(ids, mm['disease_ids'], 'Native model associations')
        for record in model['models']:
            p = (base / record['model_path']).resolve()
            require(p.is_relative_to(base.resolve()), 'Model path outside original bundle')
            check(p, record[key])
    for path in [V3_BUNDLE/'model_manifest.json', V3_BUNDLE/'feature_schema.json',
                 V3_BUNDLE/'category_mappings.json', V3_BUNDLE/'locked_config.json',
                 V3_VAL/'validation_scores.npz', V3_VAL/'run_metadata.json',
                 M2/'models/final_221/manifest.json', M2/'evaluation/phase2/selection_lock.json',
                 M2/'evaluation/phase2/predictions/validation_poisson.npz',
                 M2/'evaluation/phase2/predictions/test_final_predictions.npz',
                 ROOT/'model_comparisons/weather_count_poisson_benchmark/src/poisson_bench/evaluation/metrics.py']:
        check(path)
    # Independent Graduation copy supports provenance, but never substitutes Eureka scores.
    copy = ROOT/'weather_disease_ai_v3/benchmarks/lightgbm_ovr_h3_h7_h14/artifacts/h14_with_weather/validation_scores.npz'
    verify_hash(copy, sha(V3_VAL/'validation_scores.npz'))
    return vm, mm, sources


def PathOrOriginal(name):
    from pathlib import Path
    p = Path(name)
    if p.is_file():
        return p
    # Relative paths in the original V3 lock are rooted in the original V3 project.
    require(not p.is_absolute(), f'Locked source missing: {name}')
    return EUREKA / p


def load_partitions(vm, mm):
    ids = mm['disease_ids']; order = mm['feature_order']
    cfg = read_json(M2/'configs/dataset_config.json')
    mapping = cfg['category_mappings']
    require(mapping == read_json(V3_BUNDLE/'category_mappings.json'), 'Category mappings mismatch')
    contract = read_json(M2/'schemas/target_schema.json')
    catalogs = [pd.read_csv(root/'data/processed/disease_catalog.csv', dtype={'disease_group_id':str}) for root in (EUREKA, M2)]
    require(set(catalogs[0].disease_group_id) == set(catalogs[1].disease_group_id), 'Catalog universe mismatch')
    catalog_ids = set(catalogs[0].disease_group_id)
    allids = {}; contexts = {}
    for root in (EUREKA, M2):
        c = pd.read_csv(root/'data/processed/contexts.csv.gz', dtype={'query_id':str})
        validate_ids(c.query_id.tolist(), 'Context IDs')
        contexts[root] = c.set_index('query_id')
    for split, count in [('train',12864), ('validation',2748), ('test',2772)]:
        q = pd.read_csv(M2/f'data/splits/{split}_query_ids.csv',dtype=str).query_id.tolist()
        equal_ids(pd.read_csv(EUREKA/f'data/splits/{split}_query_ids.csv',dtype=str).query_id.tolist(),q,split)
        require(len(q)==count, 'Split count mismatch'); allids[split]=q
    require(not any(set(allids[a]) & set(allids[b]) for a,b in [('train','validation'),('train','test'),('validation','test')]), 'Overlapping splits')
    train = contexts[EUREKA].loc[allids['train']]
    require({k:{v:i for i,v in enumerate(sorted(train[k].unique()))} for k in mapping}==mapping,'Train-only mapping mismatch')
    partitions={}; checks={}
    for split in ('validation','test'):
        q=allids[split]; frames=[]
        for root in (EUREKA,M2):
            c=contexts[root].loc[q]
            validate_features(c[order],order,mapping)
            frames.append(c)
        require(frames[0][['anchor_date','age_group','gender','season']].equals(frames[1][['anchor_date','age_group','gender','season']]),'Context semantics mismatch')
        numeric=[x for x in order if x not in mapping]
        delta=float(np.abs(frames[0][numeric].to_numpy(float)-frames[1][numeric].to_numpy(float)).max())
        require(delta<=1e-10,'Weather/calendar features mismatch')
        targets=[]
        for root,filename in [(EUREKA,'targets.csv.gz'),(M2,'targets_count_h14.csv.gz')]:
            t=selected_csv(root/'data/processed'/filename,q,{'query_id':str,'disease_group_id':str})
            if root==EUREKA:
                require(np.array_equal(t.has_case_h14.to_numpy(),(t.case_count_h14.to_numpy()>0).astype(int)),'Binary/count label mismatch')
            targets.append(expand_targets(t,q,ids,catalog_ids,contract))
        require(np.array_equal(*targets),'Original V3 and M2 H14 label mismatch')
        ap=M2/f'evaluation/phase2/predictions/{"validation_poisson" if split=="validation" else "test_final_predictions"}.npz'
        with np.load(ap,allow_pickle=False) as archive:
            equal_ids(archive['query_ids'].tolist(),q,'M2 archive queries')
            equal_ids(archive['disease_ids'].tolist(),ids,'M2 archive diseases')
            require(np.array_equal(archive['actual'],targets[0]), 'M2 archive actual labels mismatch')
            mp=archive['prediction'].copy()
        if split=='test':
            scorecontract=read_json(V3_TEST/'model_metadata/score_contract.json')
            equal_ids(scorecontract['query_ids'],q,'V3 score queries')
            equal_ids(scorecontract['disease_ids'],ids,'V3 score diseases')
            vp=np.load(V3_TEST/'scores/h14_with_weather.npy',allow_pickle=False)
        else:
            with np.load(V3_VAL/'validation_scores.npz',allow_pickle=False) as archive:
                equal_ids(archive['disease_ids'].tolist(),ids,'V3 Validation archive diseases')
                vp=archive['scores'].copy()
        partitions[split]={'queries':q,'diseases':ids,'actual':targets[0],'V3':vp,'M2':mp,'v3_raw':frames[0], 'm2_raw':frames[1]}
        checks[split]={'queries':len(q),'diseases':len(ids),'features':len(order),'labels_identical':True,'binary_equals_count_positive':True,'max_numeric_context_difference':delta,'zero_relevance_queries':int((targets[0].sum(1)==0).sum()),'date_min':frames[0].anchor_date.min(),'date_max':frames[0].anchor_date.max()}
    # Audit archived TRAIN-only V3 selection support without refitting any model.
    details=pd.read_csv(V3_VAL/'label_training_details.csv',dtype={'disease_group_id':str})
    equal_ids(details.disease_group_id.tolist(),ids,'V3 selection support diseases')
    tt=selected_csv(EUREKA/'data/processed/targets.csv.gz',allids['train'],{'query_id':str,'disease_group_id':str})
    ty=expand_targets(tt,allids['train'],ids,catalog_ids,contract)
    require(np.array_equal(details.train_positive.to_numpy(),(ty>0).sum(0)), 'V3 selection Train support mismatch')
    require(np.array_equal(details.validation_positive.to_numpy(),(partitions['validation']['actual']>0).sum(0)), 'V3 selection Validation support mismatch')
    checks['validation']['archive_provenance']='TRAIN-only selection archive; row order recovered from hashlocked producer and Validation IDs; metrics/support crosschecked; native selection models unavailable'
    return partitions, checks, mapping, catalogs[0], details
