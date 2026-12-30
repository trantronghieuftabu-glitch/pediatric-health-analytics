from types import SimpleNamespace
from dataclasses import replace
import numpy as np
import pytest
import torch
from poisson_bench.evaluation.metrics import evaluate as original_evaluate
from gru_bench.common import config, sha, run_path, output
from gru_bench.dataset import TrainPreprocessor
from gru_bench.model import CountGRU, seed_everything, poisson_loss, predict, save_checkpoint, load_checkpoint
from gru_bench.training import train_epoch, tensor_data, validate_training_parts, better
from gru_bench.evaluation import evaluate


@pytest.mark.parametrize('hidden', [32, 64])
def test_GRU_221_outputs_Poisson_backward_and_serialization(partitions, state, artifact_dir, hidden):
    cfg = config()
    seed_everything()
    trial = {'name': 'unit', 'hidden_size': hidden}
    model = CountGRU(cfg, trial, state)
    part = partitions[0].subset(24)
    arrays = TrainPreprocessor(state).transform(part)
    prediction = predict(model, arrays)
    assert prediction.shape == (24, 221) and np.isfinite(prediction).all() and (prediction > 0).all()
    values = model(*(torch.from_numpy(x) for x in arrays))
    loss = poisson_loss(values, torch.tensor(part.target, dtype=torch.float32))
    loss.backward()
    assert torch.isfinite(loss) and all(p.grad is None or torch.isfinite(p.grad).all() for p in model.parameters())
    path = artifact_dir / 'checkpoint.pt'
    save_checkpoint(path, {'state_dict': model.state_dict(), 'seed': 42, 'config': cfg, 'trial': trial})
    digest = sha(path)
    loaded = load_checkpoint(path)
    replica = CountGRU(cfg, trial, state)
    replica.load_state_dict(loaded['state_dict'])
    np.testing.assert_array_equal(predict(replica, arrays), prediction)
    assert loaded['seed'] == 42 and loaded['config'] == cfg
    with pytest.raises(FileExistsError):
        save_checkpoint(path, {})
    assert sha(path) == digest


def test_seed_repeat_one_epoch_is_exact(partitions, state):
    cfg = config()
    part = partitions[0].subset(48)
    arrays = TrainPreprocessor(state).transform(part)
    results = []
    for _ in range(2):
        seed_everything(42, 4)
        model = CountGRU(cfg, {'hidden_size': 32}, state)
        optimizer = torch.optim.AdamW(model.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
        train_epoch(model, optimizer, tensor_data(arrays, part.target), cfg, epoch=1)
        results.append(predict(model, arrays))
    np.testing.assert_array_equal(*results)


@pytest.mark.parametrize('failure', ['negative_target', 'fraction_target', 'nan_prediction', 'inf_prediction', 'negative_prediction', 'shape'])
def test_invalid_Poisson_values(failure):
    p, y = torch.ones((4, 221)), torch.ones((4, 221))
    if failure == 'negative_target':
        y[0, 0] = -1
    if failure == 'fraction_target':
        y[0, 0] = .5
    if failure == 'nan_prediction':
        p[0, 0] = torch.nan
    if failure == 'inf_prediction':
        p[0, 0] = torch.inf
    if failure == 'negative_prediction':
        p[0, 0] = -1
    if failure == 'shape':
        p = p[:, :-1]
    with pytest.raises(ValueError):
        poisson_loss(p, y)


def test_loss_has_correct_expected_count_semantics():
    p = torch.tensor([[.1, 1., 10., 1000.]], dtype=torch.float64)
    y = torch.tensor([[0., 2., 8., 1200.]], dtype=torch.float64)
    expected = (p - y * torch.log(p + 1e-8)).mean()
    torch.testing.assert_close(poisson_loss(p, y), expected)


def test_metrics_are_exactly_borrowed_and_IDs_cannot_shift(partitions):
    part = partitions[1].subset(12)
    p = np.ones_like(part.target, dtype=float)
    ours = evaluate(part, p)[0]
    reference = original_evaluate(part.target, p, part.query_ids, part.disease_ids)[0]
    assert ours == reference
    with pytest.raises(ValueError, match='disease order'):
        evaluate(part, p, disease_ids=part.disease_ids[::-1])
    with pytest.raises(ValueError, match='query order'):
        evaluate(part, p, query_ids=part.query_ids[::-1])
    empty = replace(part, target=np.zeros_like(part.target))
    metrics = evaluate(empty, p)[0]
    assert metrics['NDCG@5'] is None and metrics['zero_relevance_queries'] == 12
    assert metrics['Recall@5'] is None


@pytest.mark.parametrize('split', ['validation', 'test'])
def test_no_Validation_or_Test_as_training_split(partitions, split):
    tr, va = partitions
    with pytest.raises(ValueError, match='Train and Validation only'):
        validate_training_parts(replace(tr, split=split), va)
    with pytest.raises(ValueError):
        validate_training_parts(tr, replace(va, split='test'))


def test_no_fit_after_Test_and_no_run_overwrite(monkeypatch, artifact_dir):
    from gru_bench import common, runner
    original_config = config()
    prior = artifact_dir / 'artifacts/runs/previous'
    prior.mkdir(parents=True)
    (prior / 'test_access_lock.json').write_text('{}', encoding='utf-8')
    monkeypatch.setattr(common, 'EXPERIMENT', artifact_dir)
    with pytest.raises(RuntimeError, match='further scientific fitting'):
        runner.train('another')
    monkeypatch.setattr(runner, 'assert_before_test', lambda: None)
    monkeypatch.setattr(runner, 'config', lambda: original_config)
    monkeypatch.setattr(runner, 'run_path', lambda _: prior)
    with pytest.raises(FileExistsError, match='Run exists'):
        runner.train('previous')


def test_safe_paths(artifact_dir):
    with pytest.raises(ValueError):
        run_path('../outside')
    with pytest.raises(ValueError):
        output(artifact_dir.parents[4] / 'not_allowed.pt')


def test_selection_uses_Validation_NDCG_not_just_loss():
    previous = {'NDCG@5': .7, 'MAE': .6}
    assert better({'NDCG@5': .71, 'MAE': .65}, previous, 1e-6)
    assert not better({'NDCG@5': .69, 'MAE': .5}, previous, 1e-6)
    assert better({'NDCG@5': .7, 'MAE': .59}, previous, 1e-6)


def test_epoch_restart_preserves_optimizer_shuffle_and_dropout(partitions, state, artifact_dir):
    cfg = config()
    part = partitions[0].subset(48)
    arrays = TrainPreprocessor(state).transform(part)
    data = tensor_data(arrays, part.target)
    trial = {'hidden_size': 32}
    seed_everything()
    continuous = CountGRU(cfg, trial, state)
    optimizer = torch.optim.AdamW(continuous.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
    train_epoch(continuous, optimizer, data, cfg, 1)
    path = artifact_dir / 'epoch_1.pt'
    save_checkpoint(path, {'state_dict': continuous.state_dict(), 'optimizer': optimizer.state_dict(), 'rng': torch.get_rng_state()})
    train_epoch(continuous, optimizer, data, cfg, 2)
    expected = predict(continuous, arrays)
    restarted = CountGRU(cfg, trial, state)
    resumed_optimizer = torch.optim.AdamW(restarted.parameters(), lr=cfg['learning_rate'], weight_decay=cfg['weight_decay'])
    loaded = load_checkpoint(path)
    restarted.load_state_dict(loaded['state_dict'])
    resumed_optimizer.load_state_dict(loaded['optimizer'])
    torch.set_rng_state(loaded['rng'])
    train_epoch(restarted, resumed_optimizer, data, cfg, 2)
    np.testing.assert_array_equal(predict(restarted, arrays), expected)


@pytest.mark.parametrize('shape', [(4, 6, 13), (4, 7, 12), (4, 45)])
def test_GRU_does_not_accept_fake_45_feature_sequence(state, shape):
    model = CountGRU(config(), {'hidden_size': 32}, state)
    with pytest.raises(ValueError, match='Weather must'):
        model(torch.zeros(shape), torch.zeros((4, 3), dtype=torch.int64), torch.zeros((4, 3)))
