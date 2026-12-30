"""Deterministic selection/refit, resumable immutable per-epoch checkpoints."""
import time
from pathlib import Path
import numpy as np
import torch
from torch.utils.data import DataLoader, TensorDataset
from .model import CountGRU, seed_everything, poisson_loss, predict, save_checkpoint, load_checkpoint
from .evaluation import evaluate
from .common import EXPERIMENT, config, read_json, save_json, sha


def tensor_data(arrays, labels):
    return TensorDataset(*(torch.from_numpy(a) for a in arrays), torch.tensor(labels, dtype=torch.float32))


def train_epoch(model, optimizer, dataset, cfg, epoch):
    # A fresh epoch-specific generator permits exact restart without reordering.
    generator = torch.Generator().manual_seed(cfg['seed'] + epoch)
    loader = DataLoader(dataset, batch_size=cfg['batch_size'], shuffle=True,
                        generator=generator, num_workers=0, drop_last=False)
    model.train()
    losses, total = 0.0, 0
    for weather, categories, numeric, target in loader:
        optimizer.zero_grad(set_to_none=True)
        prediction = model(weather, categories, numeric)
        loss = poisson_loss(prediction, target)
        if not torch.isfinite(loss):
            raise ValueError('Nonfinite training loss')
        loss.backward()
        norm = torch.nn.utils.clip_grad_norm_(model.parameters(), cfg['gradient_clip_norm'], error_if_nonfinite=True)
        optimizer.step()
        losses += float(loss.detach()) * len(target)
        total += len(target)
    return losses / total


def validate_training_parts(train, validation):
    if train.split != 'train' or validation.split != 'validation':
        raise ValueError('Selection accepts Train and Validation only; never Test')
    if set(train.query_ids) & set(validation.query_ids) or train.disease_ids != validation.disease_ids:
        raise ValueError('Overlapping or misaligned selection partitions')


def better(metrics, prior, tolerance):
    if metrics['NDCG@5'] is None:
        raise ValueError('Validation has no ranking relevance')
    if prior is None:
        return True
    difference = metrics['NDCG@5'] - prior['NDCG@5']
    return difference > tolerance or (abs(difference) <= tolerance and metrics['MAE'] < prior['MAE'] - 1e-8)


def fit_trial(folder, trial, state, train, validation, processor, cfg, recipe_sha, epochs):
    validate_training_parts(train, validation)
    completed = folder / 'result.json'
    if completed.exists():
        result = read_json(completed)
        if sha(EXPERIMENT / result['best_checkpoint']) != result['best_checkpoint_sha256']:
            raise ValueError('Completed selection checkpoint changed')
        return result
    seed_everything(cfg['seed'], cfg['threads'])
    model = CountGRU(cfg, trial, state)
    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
    arrays, val_arrays = processor.transform(train), processor.transform(validation)
    dataset = tensor_data(arrays, train.target)
    history, best_metrics, best_epoch, stale = [], None, 0, 0
    checkpoints = sorted(folder.glob('epoch_*.pt'))
    if checkpoints:
        saved = load_checkpoint(checkpoints[-1])
        if saved['recipe_sha256'] != recipe_sha or saved['trial'] != trial:
            raise ValueError('Resume config/recipe mismatch')
        model.load_state_dict(saved['state_dict'])
        optimizer.load_state_dict(saved['optimizer'])
        torch.set_rng_state(saved['torch_rng_state'])
        history, best_metrics, best_epoch, stale = saved['history'], saved['best_metrics'], saved['best_epoch'], saved['stale_epochs']
    for epoch in range(len(history) + 1, epochs + 1):
        if stale >= cfg['patience']:
            break
        start = time.perf_counter()
        loss = train_epoch(model, optimizer, dataset, cfg, epoch)
        prediction = predict(model, val_arrays)
        metrics, _, _ = evaluate(validation, prediction)
        val_loss = float(poisson_loss(torch.tensor(prediction), torch.tensor(validation.target)))
        if better(metrics, best_metrics, cfg['minimum_ndcg_improvement']):
            best_metrics, best_epoch, stale = metrics, epoch, 0
        else:
            stale += 1
        history.append({'epoch': epoch, 'training_Poisson_NLL_without_constant': loss,
                        'validation_Poisson_NLL_without_constant': val_loss,
                        'validation_NDCG@5': metrics['NDCG@5'], 'validation_MAE': metrics['MAE'],
                        'seconds': time.perf_counter() - start})
        save_checkpoint(folder / f'epoch_{epoch:03d}.pt', {
            'state_dict': model.state_dict(), 'optimizer': optimizer.state_dict(),
            'torch_rng_state': torch.get_rng_state(), 'recipe_sha256': recipe_sha,
            'trial': trial, 'epoch': epoch, 'best_epoch': best_epoch,
            'best_metrics': best_metrics, 'stale_epochs': stale, 'history': history,
            'seed': cfg['seed'], 'fit_split': 'train', 'validation_used_for_early_stopping': True})
        print(trial['name'], 'epoch', epoch, 'Val NDCG', round(metrics['NDCG@5'], 6),
              'MAE', round(metrics['MAE'], 6), 'best', best_epoch, flush=True)
    path = folder / f'epoch_{best_epoch:03d}.pt'
    saved = load_checkpoint(path)
    model.load_state_dict(saved['state_dict'])
    prediction = predict(model, val_arrays)
    metrics, _, _ = evaluate(validation, prediction)
    if abs(metrics['NDCG@5'] - best_metrics['NDCG@5']) > 1e-12:
        raise ValueError('Checkpoint reload metric mismatch')
    # Independent second load validates deterministic native deserialization.
    loaded = CountGRU(cfg, trial, state)
    loaded.load_state_dict(load_checkpoint(path)['state_dict'])
    error = float(np.max(np.abs(predict(loaded, val_arrays) - prediction)))
    if error > 1e-10:
        raise ValueError('GRU serialization prediction mismatch')
    result = {'trial': trial['name'], 'architecture': trial, 'metrics': metrics,
              'best_epoch': best_epoch, 'epochs_ran': len(history), 'history': history,
              'seconds': sum(h['seconds'] for h in history), 'seed': cfg['seed'],
              'best_checkpoint': str(path.relative_to(EXPERIMENT)), 'best_checkpoint_sha256': sha(path),
              'reload_max_prediction_error': error, 'parameters': sum(p.numel() for p in model.parameters()),
              'fit_splits': ['train'], 'early_stopping_split': 'validation', 'Test_used': False}
    save_json(completed, result)
    return result


def fit_final(folder, selected, state, train, validation, processor, cfg, recipe_sha):
    validate_training_parts(train, validation)
    seed_everything(cfg['seed'], cfg['threads'])
    trial = selected['architecture']
    model = CountGRU(cfg, trial, state)
    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
    a, b = processor.transform(train), processor.transform(validation)
    fit_arrays = tuple(np.concatenate([x, y]) for x, y in zip(a, b))
    dataset = tensor_data(fit_arrays, np.concatenate([train.target, validation.target]))
    history = []
    checkpoints = sorted(folder.glob('epoch_*.pt'))
    if checkpoints:
        saved = load_checkpoint(checkpoints[-1])
        if saved['recipe_sha256'] != recipe_sha or saved['trial'] != trial:
            raise ValueError('Final refit resume mismatch')
        model.load_state_dict(saved['state_dict'])
        optimizer.load_state_dict(saved['optimizer'])
        torch.set_rng_state(saved['torch_rng_state'])
        history = saved['history']
    for epoch in range(len(history) + 1, selected['best_epoch'] + 1):
        start = time.perf_counter()
        loss = train_epoch(model, optimizer, dataset, cfg, epoch)
        history.append({'epoch': epoch, 'training_Poisson_NLL_without_constant': loss,
                        'seconds': time.perf_counter() - start})
        save_checkpoint(folder / f'epoch_{epoch:03d}.pt', {
            'state_dict': model.state_dict(), 'optimizer': optimizer.state_dict(),
            'torch_rng_state': torch.get_rng_state(), 'recipe_sha256': recipe_sha,
            'trial': trial, 'epoch': epoch, 'history': history, 'seed': cfg['seed'],
            'fit_splits': ['train', 'validation'], 'early_stopping': False,
            'epochs_source': 'immutable Validation selection lock'})
        print('FINAL', trial['name'], epoch, '/', selected['best_epoch'], flush=True)
    final = folder / f'epoch_{selected["best_epoch"]:03d}.pt'
    loaded = CountGRU(cfg, trial, state)
    loaded.load_state_dict(load_checkpoint(final)['state_dict'])
    error = float(np.max(np.abs(predict(model, tuple(x[:32] for x in b)) - predict(loaded, tuple(x[:32] for x in b)))))
    if error > 1e-10:
        raise ValueError('Final checkpoint reload mismatch')
    return {'checkpoint': str(final.relative_to(EXPERIMENT)), 'checkpoint_sha256': sha(final),
            'epochs': selected['best_epoch'], 'epoch_history': history,
            'seconds': sum(h['seconds'] for h in history), 'reload_max_prediction_error': error,
            'fit_splits': ['train', 'validation'], 'early_stopping': False,
            'preprocessor_fit_split': 'train', 'epochs_source': 'validation_lock'}
