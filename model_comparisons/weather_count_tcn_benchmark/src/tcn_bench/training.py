"""TCN-owned session state, using the unmodified shared optimizer epoch loop."""
import time
import numpy as np
import torch
from lstm_bench.training import train_epoch, tensor_data, validate_training_parts, better
from gru_bench.evaluation import evaluate
from .common import EXPERIMENT, output, read_json, save_json, sha
from .model import CountTCN, seed_everything, poisson_loss, predict, load_checkpoint


def save_checkpoint(path, payload):
    with output(path).open('xb') as handle:
        torch.save(payload, handle)


class TrainingSession:
    def __init__(self, folder, trial, processor, train, validation, cfg, recipe_hash, phase):
        validate_training_parts(train, validation)
        if phase not in ('selection', 'final'):
            raise ValueError('Unknown training phase')
        self.folder, self.trial, self.processor = folder, trial, processor
        self.cfg, self.recipe_hash, self.phase = cfg, recipe_hash, phase
        seed_everything(cfg['seed'], cfg['threads'])
        self.model = CountTCN(cfg, trial, processor.state)
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
        arrays = processor.transform(train)
        self.validation, self.validation_arrays = validation, processor.transform(validation)
        labels = train.target
        if phase == 'final':
            arrays = tuple(np.concatenate([a, b]) for a, b in zip(arrays, self.validation_arrays))
            labels = np.concatenate([labels, validation.target])
        self.data = tensor_data(arrays, labels)
        self.history, self.best_epoch, self.best_metrics, self.stale = [], 0, None, 0
        checkpoints = sorted(folder.glob('epoch_*.pt'))
        if checkpoints:
            saved = load_checkpoint(checkpoints[-1])
            if (saved['recipe_hash'], saved['trial'], saved['phase']) != (recipe_hash, trial, phase):
                raise ValueError('Checkpoint recipe/trial/phase mismatch')
            self.model.load_state_dict(saved['state_dict'])
            self.optimizer.load_state_dict(saved['optimizer'])
            torch.set_rng_state(saved['rng'])
            self.history, self.best_epoch, self.best_metrics, self.stale = (
                saved['history'], saved['best_epoch'], saved['best_metrics'], saved['stale'])

    def epoch(self, number):
        start = time.perf_counter()
        loss = train_epoch(self.model, self.optimizer, self.data, self.cfg, number)
        row = {'epoch': number, 'Train_Poisson_NLL_without_constant': loss}
        if self.phase == 'selection':
            prediction = predict(self.model, self.validation_arrays)
            metrics, _, _ = evaluate(self.validation, prediction)
            if better(metrics, self.best_metrics, self.cfg['minimum_ndcg_improvement']):
                self.best_epoch, self.best_metrics, self.stale = number, metrics, 0
            else:
                self.stale += 1
            row.update(Validation_NDCG=metrics['NDCG@5'], Validation_MAE=metrics['MAE'],
                       Validation_Poisson_NLL_without_constant=float(poisson_loss(torch.tensor(prediction), torch.tensor(self.validation.target))))
        else:
            self.best_epoch = number
        row['seconds'] = time.perf_counter() - start
        self.history.append(row)
        save_checkpoint(self.folder / f'epoch_{number:03d}.pt', {
            'state_dict': self.model.state_dict(), 'optimizer': self.optimizer.state_dict(),
            'rng': torch.get_rng_state(), 'recipe_hash': self.recipe_hash, 'trial': self.trial,
            'phase': self.phase, 'history': self.history, 'best_epoch': self.best_epoch,
            'best_metrics': self.best_metrics, 'stale': self.stale, 'seed': self.cfg['seed']})
        print(self.trial['name'], self.phase, number, 'Val NDCG', row.get('Validation_NDCG'),
              'best', self.best_epoch, flush=True)

    def finish(self):
        checkpoint = self.folder / f'epoch_{self.best_epoch:03d}.pt'
        self.model.load_state_dict(load_checkpoint(checkpoint)['state_dict'])
        replica = CountTCN(self.cfg, self.trial, self.processor.state)
        replica.load_state_dict(load_checkpoint(checkpoint)['state_dict'])
        sample = tuple(a[:32] for a in self.validation_arrays)
        error = float(np.max(np.abs(predict(self.model, sample) - predict(replica, sample))))
        if error > 1e-10:
            raise ValueError('TCN checkpoint reload prediction mismatch')
        if self.phase == 'selection' and evaluate(self.validation, predict(self.model, self.validation_arrays))[0] != self.best_metrics:
            raise ValueError('Reloaded validation metrics changed')
        result = {'trial': self.trial['name'], 'architecture': self.trial, 'phase': self.phase,
                  'recipe_hash': self.recipe_hash, 'seed': self.cfg['seed'], 'history': self.history,
                  'best_epoch': self.best_epoch, 'epochs_ran': len(self.history), 'metrics': self.best_metrics,
                  'seconds': sum(r['seconds'] for r in self.history),
                  'parameters': sum(p.numel() for p in self.model.parameters()),
                  'receptive_field': self.model.weather.receptive_field,
                  'checkpoint': str(checkpoint.relative_to(EXPERIMENT)), 'checkpoint_sha256': sha(checkpoint),
                  'reload_max_error': error, 'fit_splits': ['train'] if self.phase == 'selection' else ['train', 'validation'],
                  'early_stopping': self.phase == 'selection', 'preprocessor_fit_split': 'train', 'Test_used': False}
        save_json(self.folder / 'result.json', result)
        return result


def fit(folder, trial, processor, train, validation, cfg, recipe_hash, epochs, phase):
    validate_training_parts(train, validation)
    completed = folder / 'result.json'
    if completed.exists():
        result = read_json(completed)
        if result['recipe_hash'] != recipe_hash or sha(EXPERIMENT / result['checkpoint']) != result['checkpoint_sha256']:
            raise ValueError('Completed TCN stage changed')
        return result
    session = TrainingSession(folder, trial, processor, train, validation, cfg, recipe_hash, phase)
    for number in range(len(session.history) + 1, epochs + 1):
        if phase == 'selection' and session.stale >= cfg['patience']:
            break
        session.epoch(number)
    return session.finish()
