from dataclasses import replace
import numpy as np
import pytest
import torch
from gru_bench.model import CountGRU, poisson_loss as gru_loss
from gru_bench.training import train_epoch as gru_epoch, validate_training_parts
from lstm_bench.common import config, sha, output, GRU, run_path, save_json
from lstm_bench.model import CountLSTM, seed_everything, predict, poisson_loss, load_checkpoint
from lstm_bench.training import fit_stage, save_checkpoint, train_epoch


@pytest.mark.parametrize('hidden,expected_params', [(32, 23741), (64, 39997)])
def test_native_LSTM_only_parameter_count_and_backbone_parity(processor, hidden, expected_params):
    cfg, trial = config(), {'hidden_size': hidden}
    seed_everything()
    old = CountGRU(cfg, trial, processor.state)
    seed_everything()
    new = CountLSTM(cfg, trial, processor.state)
    assert sum(p.numel() for p in new.parameters()) == expected_params
    assert sum(isinstance(m, torch.nn.LSTM) for m in new.modules()) == 1
    assert not any(isinstance(m, torch.nn.GRU) for m in new.modules())
    for key, value in old.state_dict().items():
        if not key.startswith('weather.'):
            torch.testing.assert_close(value, new.state_dict()[key], rtol=0, atol=0)
    rnn = new.weather.rnn
    assert rnn.num_layers == 1 and not rnn.bidirectional and rnn.proj_size == 0
    x = torch.randn(4, 7, 13)
    _, (h, c) = rnn(x)
    _, consumed = new.weather(x)
    torch.testing.assert_close(consumed, h, rtol=0, atol=0)
    assert not torch.equal(consumed, c)


@pytest.mark.parametrize('hidden', [32, 64])
def test_positive_221_outputs_backward_reload_and_no_overwrite(parts, processor, artifact_dir, hidden):
    seed_everything()
    model = CountLSTM(config(), {'hidden_size': hidden}, processor.state)
    part = parts[0].subset(24)
    arrays = processor.transform(part)
    p = predict(model, arrays)
    assert p.shape == (24, 221) and np.isfinite(p).all() and (p > 0).all()
    loss = poisson_loss(model(*(torch.from_numpy(a) for a in arrays)), torch.tensor(part.target, dtype=torch.float32))
    loss.backward()
    assert torch.isfinite(loss) and all(v.grad is None or torch.isfinite(v.grad).all() for v in model.parameters())
    path = artifact_dir / 'model.pt'
    save_checkpoint(path, {'state_dict': model.state_dict(), 'seed': 42, 'config': config()})
    digest = sha(path)
    replica = CountLSTM(config(), {'hidden_size': hidden}, processor.state)
    saved = load_checkpoint(path)
    replica.load_state_dict(saved['state_dict'])
    np.testing.assert_array_equal(predict(replica, arrays), p)
    assert saved['seed'] == 42 and saved['config'] == config()
    with pytest.raises(FileExistsError):
        save_checkpoint(path, {})
    assert sha(path) == digest


@pytest.mark.parametrize('invalid', ['negative', 'fraction', 'nan', 'inf', 'zero_prediction'])
def test_shared_Poisson_loss_semantics(invalid):
    assert poisson_loss is gru_loss
    p, y = torch.ones((2, 221)), torch.ones((2, 221))
    if invalid == 'negative':
        y[0, 0] = -1
    if invalid == 'fraction':
        y[0, 0] = .5
    if invalid == 'nan':
        p[0, 0] = torch.nan
    if invalid == 'inf':
        p[0, 0] = torch.inf
    if invalid == 'zero_prediction':
        p[0, 0] = 0
    with pytest.raises(ValueError):
        poisson_loss(p, y)


def test_real_stage_resume_reproduces_all_epoch_weights(parts, processor, artifact_dir, monkeypatch):
    import lstm_bench.training as training
    cfg, trial = config(), {'name': 'unit_h32', 'hidden_size': 32}
    tr, va = parts[0].subset(48), parts[1].subset(48)
    assert train_epoch is gru_epoch
    continuous = artifact_dir / 'continuous'
    resumed = artifact_dir / 'resumed'
    training.fit_stage(continuous, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    original = training.train_epoch
    def interrupted(model, optimizer, data, settings, epoch):
        if epoch == 2:
            raise RuntimeError('Controlled interruption after epoch1 checkpoint')
        return original(model, optimizer, data, settings, epoch)
    monkeypatch.setattr(training, 'train_epoch', interrupted)
    with pytest.raises(RuntimeError, match='Controlled interruption'):
        training.fit_stage(resumed, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    digest = sha(resumed / 'epoch_001.pt')
    monkeypatch.setattr(training, 'train_epoch', original)
    result = training.fit_stage(resumed, trial, processor, tr, va, cfg, 'unit_recipe', 3, 'selection')
    assert result['epochs_ran'] == 3 and sha(resumed / 'epoch_001.pt') == digest
    a, b = load_checkpoint(continuous / 'epoch_003.pt'), load_checkpoint(resumed / 'epoch_003.pt')
    for key, value in a['state_dict'].items():
        torch.testing.assert_close(value, b['state_dict'][key], rtol=0, atol=0)
    torch.testing.assert_close(a['torch_rng_state'], b['torch_rng_state'], rtol=0, atol=0)


@pytest.mark.parametrize('which', ['train_is_validation', 'train_is_test', 'validation_is_test'])
def test_Validation_Test_isolation(parts, which):
    tr, va = parts
    if which == 'train_is_validation':
        tr = replace(tr, split='validation')
    if which == 'train_is_test':
        tr = replace(tr, split='test')
    if which == 'validation_is_test':
        va = replace(va, split='test')
    with pytest.raises(ValueError):
        validate_training_parts(tr, va)


def test_no_fit_after_Test_and_no_old_write(monkeypatch, artifact_dir):
    from lstm_bench import common, runner
    prior = artifact_dir / 'artifacts/runs/prior'
    prior.mkdir(parents=True)
    (prior / 'test_access_lock.json').write_text('{}', encoding='utf-8')
    monkeypatch.setattr(common, 'EXPERIMENT', artifact_dir)
    with pytest.raises(RuntimeError, match='further scientific fitting'):
        runner.train('new')
    monkeypatch.setattr(runner, 'assert_before_test', lambda: None)
    monkeypatch.setattr(runner, 'run_path', lambda _: prior)
    with pytest.raises(FileExistsError, match='Run exists'):
        runner.train('prior')
    with pytest.raises(ValueError, match='Write outside'):
        output(GRU / 'artifacts/forbidden.pt')
    with pytest.raises(ValueError):
        run_path('../outside')


def test_resume_rejects_changed_config(artifact_dir):
    from lstm_bench.runner import validate_recipe
    save_json(artifact_dir / 'recipe.json', {'config': {}})
    with pytest.raises(ValueError, match='Configuration changed'):
        validate_recipe(artifact_dir)
