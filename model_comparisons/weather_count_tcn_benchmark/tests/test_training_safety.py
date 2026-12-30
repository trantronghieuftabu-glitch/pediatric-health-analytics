from dataclasses import replace
import pytest
import torch
from gru_bench.model import poisson_loss as old_loss
from lstm_bench.training import train_epoch as old_epoch, validate_training_parts
from tcn_bench.common import config, sha, output, GRU, LSTM, run_path, save_json
from tcn_bench.model import poisson_loss, load_checkpoint


def test_real_resume_and_same_seed_match_uninterrupted_epoch_weights(parts, processor, artifact_dir, monkeypatch):
    import tcn_bench.training as training
    assert training.train_epoch is old_epoch and poisson_loss is old_loss
    cfg, trial = config(), {'name': 'unit_c32', 'channels': 32}
    tr, va = parts[0].subset(48), parts[1].subset(48)
    full, interrupted = artifact_dir / 'full', artifact_dir / 'interrupted'
    training.fit(full, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    original = training.train_epoch
    def stop_after_checkpoint(model, optimizer, data, settings, epoch):
        if epoch == 2:
            raise RuntimeError('Controlled interruption after checkpoint1')
        return original(model, optimizer, data, settings, epoch)
    monkeypatch.setattr(training, 'train_epoch', stop_after_checkpoint)
    with pytest.raises(RuntimeError, match='Controlled interruption'):
        training.fit(interrupted, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    first_hash = sha(interrupted / 'epoch_001.pt')
    monkeypatch.setattr(training, 'train_epoch', original)
    result = training.fit(interrupted, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    assert result['epochs_ran'] == 3 and sha(interrupted / 'epoch_001.pt') == first_hash
    a, b = load_checkpoint(full / 'epoch_003.pt'), load_checkpoint(interrupted / 'epoch_003.pt')
    for name, value in a['state_dict'].items():
        torch.testing.assert_close(value, b['state_dict'][name], rtol=0, atol=0)
    torch.testing.assert_close(a['rng'], b['rng'], rtol=0, atol=0)


@pytest.mark.parametrize('bad', ['negative_target', 'fraction_target', 'nan_prediction', 'inf_prediction', 'zero_prediction', 'wrong_shape'])
def test_shared_Poisson_loss_rejects_invalid_values(bad):
    assert poisson_loss is old_loss
    p, y = torch.ones((2, 221)), torch.ones((2, 221))
    if bad == 'negative_target':
        y[0, 0] = -1
    if bad == 'fraction_target':
        y[0, 0] = .5
    if bad == 'nan_prediction':
        p[0, 0] = torch.nan
    if bad == 'inf_prediction':
        p[0, 0] = torch.inf
    if bad == 'zero_prediction':
        p[0, 0] = 0
    if bad == 'wrong_shape':
        p = p[:, :-1]
    with pytest.raises(ValueError):
        poisson_loss(p, y)


@pytest.mark.parametrize('failure', ['train_is_validation', 'train_is_test', 'validation_is_test'])
def test_training_scope_rejects_Validation_and_Test_leakage(parts, failure):
    tr, va = parts
    if failure == 'train_is_validation':
        tr = replace(tr, split='validation')
    if failure == 'train_is_test':
        tr = replace(tr, split='test')
    if failure == 'validation_is_test':
        va = replace(va, split='test')
    with pytest.raises(ValueError):
        validate_training_parts(tr, va)


def test_no_fit_after_Test_no_run_overwrite_and_no_outside_write(monkeypatch, artifact_dir):
    from tcn_bench import common, runner
    prior = artifact_dir / 'artifacts/runs/prior'
    prior.mkdir(parents=True)
    (prior / 'test_access_lock.json').write_text('{}', encoding='utf-8')
    monkeypatch.setattr(common, 'EXPERIMENT', artifact_dir)
    with pytest.raises(RuntimeError, match='further scientific fitting'):
        runner.train('another')
    monkeypatch.setattr(runner, 'before_test', lambda: None)
    monkeypatch.setattr(runner, 'run_path', lambda _: prior)
    with pytest.raises(FileExistsError, match='Run exists'):
        runner.train('prior')
    for path in [GRU / 'artifacts/forbidden.pt', LSTM / 'artifacts/forbidden.pt']:
        with pytest.raises(ValueError, match='Write outside'):
            output(path)
    with pytest.raises(ValueError):
        run_path('../outside')


def test_resume_rejects_changed_config(artifact_dir):
    from tcn_bench.runner import verify_recipe
    save_json(artifact_dir / 'recipe.json', {'config': {}})
    with pytest.raises(ValueError, match='configuration changed'):
        verify_recipe(artifact_dir)
