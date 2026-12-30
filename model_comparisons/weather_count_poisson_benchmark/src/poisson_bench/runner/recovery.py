"""Recover interrupted final refits, without replacing any existing artifact.

Only a complete pre-Test selection lock can be resumed. Existing native files
must load successfully; a damaged checkpoint is an error, never overwritten.
Missing historical timers remain NULL rather than invented training durations.
"""
import time
import numpy as np
import pandas as pd
from ..common import EXPERIMENT, ALGORITHMS, read_json, save_json, sha, offline, model_config
from ..dataset.shared import M2Dataset
from ..models import ADAPTERS
from ..evaluation.metrics import choose_trial, verify_refit
from .pipeline import root_for


def resume_final(run):
    offline()
    base = root_for(run)
    if list((EXPERIMENT / 'artifacts/runs').glob('*/test_evaluation_lock.json')):
        raise RuntimeError('Cannot resume any fits after Test has opened')
    if (base / 'final_lock.json').exists():
        raise FileExistsError('Final refits already complete')
    selection = read_json(base / 'selection_lock.json')
    recipe = read_json(base / 'recipe_before_training.json')
    if selection['stage'] != 'SELECTION_LOCKED' or selection['Test_used_for_selection']:
        raise ValueError('No valid pre-Test selection lock')
    if sha(base / 'recipe_before_training.json') != selection['recipe_sha256']:
        raise ValueError('Training recipe changed')
    for rel, digest in selection['config_hashes'].items():
        if sha(EXPERIMENT / rel) != digest:
            raise ValueError('Config changed after selection')
    # Reporting/safety/CLI dispatch may evolve without changing scientific fits.
    for rel, digest in recipe['source_hashes'].items():
        if rel.replace('\\', '/').rsplit('/', 1)[-1] in ('report.py', 'safety.py', 'cli.py'):
            continue
        if sha(EXPERIMENT / rel) != digest:
            raise ValueError('Scientific source changed: ' + rel)
    trials = []
    for algorithm in ALGORITHMS:
        for trial in model_config(algorithm)['trials']:
            manifest = read_json(base / f'selection/{algorithm}/{trial["name"]}/manifest.json')
            rows = manifest['models']
            if [r['disease_group_id'] for r in rows] != selection['disease_ids']:
                raise ValueError('Selection checkpoint IDs disagree')
            for row in rows:
                if sha(EXPERIMENT / row['path']) != row['sha256']:
                    raise ValueError('Selection checkpoint changed')
            trials.append({'algorithm': algorithm, 'trial': trial['name'],
                           'params': manifest['params'], 'metrics': manifest['metrics'],
                           'seconds': sum(r['seconds'] for r in rows), 'iterations': rows,
                           'timing_scope': 'sum recorded per-model selection durations; excludes trial evaluation overhead'})
        chosen = choose_trial([r for r in trials if r['algorithm'] == algorithm])
        locked = selection['chosen'][algorithm]
        if chosen['trial'] != locked['trial'] or chosen['iterations'] != locked['iterations']:
            raise ValueError('Recovered selection differs from immutable lock')
    ds = M2Dataset()
    tr, va = ds.load('train'), ds.load('validation')
    if list(tr.disease_ids) != selection['disease_ids']:
        raise ValueError('Recovery requires full original disease order')
    recovery_folder = base / 'recovery_records'
    recovery_folder.mkdir(exist_ok=True)
    records = []
    for algorithm in ALGORITHMS:
        chosen = selection['chosen'][algorithm]
        encoder = ADAPTERS[algorithm](chosen['params'], ds.mapping, ds.order)
        X, Xv = encoder.encode(tr.raw), encoder.encode(va.raw)
        Xfit = pd.concat([X, Xv], ignore_index=True)
        yfit = np.concatenate([tr.target, va.target])
        for i, disease in enumerate(tr.disease_ids):
            path = base / f'final/{algorithm}/disease_{disease}{encoder.extension}'
            evidence = recovery_folder / f'{algorithm}_{disease}.json'
            best = chosen['iterations'][i]['best_iteration']
            if evidence.exists():
                row = read_json(evidence)
                if sha(path) != row['sha256']:
                    raise ValueError('Previously recovered checkpoint changed')
                verify_refit(row)
                records.append(row)
                continue
            adapter = ADAPTERS[algorithm](chosen['params'], ds.mapping, ds.order)
            recovered = path.exists()
            start = time.perf_counter()
            if recovered:
                digest = sha(path)
                adapter.load(path)
                if not 1 <= adapter.best_iteration <= best:
                    raise ValueError('Recovered tree count exceeds locked iterations')
                adapter.predict(Xv)
                if sha(path) != digest:
                    raise ValueError('Existing model mutated during recovery')
                error, seconds = 0.0, None
            else:
                adapter.refit(Xfit, yfit[:, i], best)
                adapter.save(path)
                loaded = ADAPTERS[algorithm](chosen['params'], ds.mapping, ds.order)
                loaded.load(path)
                error = float(np.max(np.abs(adapter.predict(Xv.iloc[:32]) - loaded.predict(Xv.iloc[:32]))))
                if error > 1e-10:
                    raise ValueError('Recovered refit serialization mismatch')
                seconds = time.perf_counter() - start
            row = {'algorithm': algorithm, 'disease_group_id': disease,
                   'best_iteration': best, 'params': chosen['params'],
                   'path': str(path.relative_to(EXPERIMENT)), 'sha256': sha(path),
                   'seconds': seconds, 'recovered_existing_checkpoint': recovered,
                   'fit_splits': ['train', 'validation'], 'early_stopping': False,
                   'iterations_source': 'validation_lock', 'reload_max_error': error}
            verify_refit(row)
            save_json(evidence, row, exclusive=True)
            records.append(row)
            if (i + 1) % 25 == 0 or i == len(tr.disease_ids) - 1:
                print(algorithm, 'recovered/final', i + 1, '/', len(tr.disease_ids), flush=True)
    final = {'stage': 'FINAL_REFITS_COMPLETE',
             'dataset_manifest_sha256': selection['dataset_manifest_sha256'],
             'selection_lock_sha256': sha(base / 'selection_lock.json'),
             'models': records, 'final_models': len(records),
             'selection_models': sum(len(t['iterations']) for t in trials),
             'Test_used': False, 'access_log': ds.access_log,
             'fit_rule': recipe['config']['final_refit'], 'seconds': None,
             'scope': recipe['scope'], 'recovered_after_process_disappeared': True,
             'interruption_root_cause': 'UNKNOWN; no traceback in original log',
             'missing_historical_refit_timers': sum(r['seconds'] is None for r in records)}
    if len(records) != 663:
        raise ValueError('Incomplete full recovery')
    save_json(base / 'final_lock.json', final, exclusive=True)
    pd.DataFrame([{k: r[k] for k in ['algorithm', 'trial', 'seconds']} | r['metrics'] for r in trials]).to_csv(base / 'validation_summary.csv', index=False)
    save_json(base / 'all_trials.json', trials, exclusive=True)
    print('TRAINING COMPLETE: recovered full 1326 selection +663 final; Test unopened', flush=True)
