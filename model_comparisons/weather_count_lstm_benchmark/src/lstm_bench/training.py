"""One stage engine for selection/refit; reuse GRU's optimization primitives."""
import time
import numpy as np
import torch
from gru_bench.training import train_epoch, tensor_data, validate_training_parts, better
from gru_bench.evaluation import evaluate
from .common import EXPERIMENT, output, read_json, save_json, sha
from .model import CountLSTM, seed_everything, poisson_loss, predict, load_checkpoint


def save_checkpoint(path, payload):
    with output(path).open('xb') as handle:
        torch.save(payload, handle)


def fit_stage(folder, trial, processor, train, val, cfg, recipe_hash, epochs, mode):
    """Selection uses Val for stopping; final fits fixed epochs on Train+Val.

    The shared GRU epoch loop handles Poisson loss, clipping, AdamW updates and
    epoch-seeded minibatch order. This engine owns only LSTM model construction,
    stage bookkeeping and writes inside the LSTM artifact boundary.
    """
    validate_training_parts(train, val)
    if mode not in ('selection', 'final'):
        raise ValueError('Unknown fit stage')
    result_path = folder / 'result.json'
    if result_path.exists():
        result = read_json(result_path)
        if result['recipe_sha256'] != recipe_hash or sha(EXPERIMENT / result['checkpoint']) != result['checkpoint_sha256']:
            raise ValueError('Completed stage recipe/checkpoint changed')
        return result
    seed_everything(cfg['seed'], cfg['threads'])
    model = CountLSTM(cfg, trial, processor.state)
    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
    arrays, val_arrays = processor.transform(train), processor.transform(val)
    if mode == 'final':
        arrays = tuple(np.concatenate([a, b]) for a, b in zip(arrays, val_arrays))
        target = np.concatenate([train.target, val.target])
    else:
        target = train.target
    data = tensor_data(arrays, target)
    history, best_epoch, best_metrics, stale = [], 0, None, 0
    saved_paths = sorted(folder.glob('epoch_*.pt'))
    if saved_paths:
        saved = load_checkpoint(saved_paths[-1])
        if saved['recipe_sha256'] != recipe_hash or saved['trial'] != trial or saved['mode'] != mode:
            raise ValueError('Resume recipe, trial or stage mismatch')
        model.load_state_dict(saved['state_dict'])
        optimizer.load_state_dict(saved['optimizer'])
        torch.set_rng_state(saved['torch_rng_state'])
        history, best_epoch, best_metrics, stale = saved['history'], saved['best_epoch'], saved['best_metrics'], saved['stale']
    for epoch in range(len(history) + 1, epochs + 1):
        if mode == 'selection' and stale >= cfg['patience']:
            break
        started = time.perf_counter()
        loss = train_epoch(model, optimizer, data, cfg, epoch)
        row = {'epoch': epoch, 'training_Poisson_NLL_without_constant': loss}
        if mode == 'selection':
            prediction = predict(model, val_arrays)
            metrics, _, _ = evaluate(val, prediction)
            if better(metrics, best_metrics, cfg['minimum_ndcg_improvement']):
                best_epoch, best_metrics, stale = epoch, metrics, 0
            else:
                stale += 1
            row.update(validation_NDCG=metrics['NDCG@5'], validation_MAE=metrics['MAE'],
                       validation_Poisson_NLL_without_constant=float(poisson_loss(torch.tensor(prediction), torch.tensor(val.target))))
        else:
            best_epoch = epoch
        row['seconds'] = time.perf_counter() - started
        history.append(row)
        save_checkpoint(folder / f'epoch_{epoch:03d}.pt', {
            'state_dict': model.state_dict(), 'optimizer': optimizer.state_dict(),
            'torch_rng_state': torch.get_rng_state(), 'seed': cfg['seed'], 'trial': trial,
            'mode': mode, 'recipe_sha256': recipe_hash, 'epoch': epoch, 'best_epoch': best_epoch,
            'best_metrics': best_metrics, 'stale': stale, 'history': history,
            'fit_splits': ['train'] if mode == 'selection' else ['train', 'validation'],
            'early_stopping': mode == 'selection'})
        print(trial['name'], mode, epoch, 'Val NDCG', row.get('validation_NDCG'), 'best', best_epoch, flush=True)
    checkpoint = folder / f'epoch_{best_epoch:03d}.pt'
    model.load_state_dict(load_checkpoint(checkpoint)['state_dict'])
    sample = tuple(a[:32] for a in val_arrays)
    expected = predict(model, sample)
    replica = CountLSTM(cfg, trial, processor.state)
    replica.load_state_dict(load_checkpoint(checkpoint)['state_dict'])
    error = float(np.max(np.abs(expected - predict(replica, sample))))
    if error > 1e-10:
        raise ValueError('LSTM serialization mismatch')
    if mode == 'selection':
        measured, _, _ = evaluate(val, predict(model, val_arrays))
        if measured != best_metrics:
            raise ValueError('Reloaded selection metrics changed')
    result = {'trial': trial['name'], 'architecture': trial, 'mode': mode,
              'recipe_sha256': recipe_hash, 'seed': cfg['seed'], 'best_epoch': best_epoch,
              'epochs_ran': len(history), 'history': history, 'metrics': best_metrics,
              'seconds': sum(r['seconds'] for r in history),
              'parameters': sum(p.numel() for p in model.parameters()),
              'checkpoint': str(checkpoint.relative_to(EXPERIMENT)), 'checkpoint_sha256': sha(checkpoint),
              'reload_max_error': error, 'fit_splits': ['train'] if mode == 'selection' else ['train', 'validation'],
              'early_stopping': mode == 'selection', 'preprocessor_fit_split': 'train', 'Test_used': False}
    save_json(result_path, result)
    return result
