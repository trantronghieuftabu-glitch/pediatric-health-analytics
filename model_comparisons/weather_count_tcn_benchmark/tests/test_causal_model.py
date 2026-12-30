import numpy as np
import pytest
import torch
from gru_bench.model import CountGRU
from tcn_bench.common import config, sha
from tcn_bench.model import WeatherTCN, CountTCN, seed_everything, poisson_loss, predict, load_checkpoint
from tcn_bench.training import save_checkpoint


def positive_encoder():
    encoder = WeatherTCN(13, 32)
    with torch.no_grad():
        for layer in encoder.layers:
            layer.conv.weight.fill_(.05)
            layer.conv.bias.fill_(.1)
    return encoder


def test_real_axis_conversion_dtype_and_left_only_padding():
    encoder = WeatherTCN(13, 32)
    values = torch.arange(2 * 7 * 13, dtype=torch.float32).reshape(2, 7, 13)
    captured = []
    handle = encoder.layers[0].conv.register_forward_pre_hook(lambda module, args: captured.append(args[0].detach().clone()))
    sequence = encoder.feature_sequence(values)
    handle.remove()
    assert sequence.shape == (2, 7, 32) and sequence.dtype == torch.float32
    np.testing.assert_array_equal(captured[0][:, :, 2:].numpy(), values.transpose(1, 2).numpy())
    assert torch.count_nonzero(captured[0][:, :, :2]) == 0
    assert captured[0][1, 12, 8] == values[1, 6, 12]
    assert [layer.left_padding for layer in encoder.layers] == [2, 4]
    assert [layer.conv.padding for layer in encoder.layers] == [(0,), (0,)]
    assert [layer.conv.dilation for layer in encoder.layers] == [(1,), (2,)]


@pytest.mark.parametrize('training', [False, True])
@pytest.mark.parametrize('cutoff', [0, 2, 5])
def test_future_timesteps_cannot_change_any_earlier_convolution_output(training, cutoff):
    encoder = positive_encoder()
    encoder.train(training)
    values = torch.ones((2, 7, 13))
    changed = values.clone()
    changed[:, cutoff + 1:] += 1000
    before, after = encoder.feature_sequence(values), encoder.feature_sequence(changed)
    assert (before > 0).all()  # avoid a vacuous all-zero ReLU comparison
    torch.testing.assert_close(before[:, :cutoff + 1], after[:, :cutoff + 1], rtol=0, atol=0)
    assert not torch.equal(before[:, cutoff + 1:], after[:, cutoff + 1:])


def test_receptive_field_is_exactly_seven_by_gradient_support():
    encoder = positive_encoder()
    assert encoder.receptive_field == 7
    values = torch.ones((1, 13, 13), requires_grad=True)
    encoder.feature_sequence(values)[:, 9].sum().backward()
    by_time = values.grad.abs().sum(dim=(0, 2))
    assert torch.count_nonzero(by_time[:3]) == 0
    assert (by_time[3:10] > 0).all()
    assert torch.count_nonzero(by_time[10:]) == 0
    seven = torch.ones((1, 7, 13), requires_grad=True)
    encoder(seven)[1].sum().backward()
    assert (seven.grad.abs().sum(dim=(0, 2)) > 0).all()  # D-6 and all later days reach D


def test_readout_is_D_not_a_temporal_pool():
    encoder = positive_encoder()
    values = torch.arange(7 * 13, dtype=torch.float32).reshape(1, 7, 13)
    sequence, hidden = encoder(values)
    torch.testing.assert_close(hidden[0], sequence[:, -1], rtol=0, atol=0)
    assert not torch.equal(hidden[0], sequence.mean(dim=1))


@pytest.mark.parametrize('bad', ['wrong_rank', 'wrong_channels', 'float64', 'integer'])
def test_encoder_rejects_wrong_shape_and_dtype(bad):
    encoder = WeatherTCN(13, 32)
    x = torch.zeros((2, 7, 13))
    if bad == 'wrong_rank':
        x = x.reshape(2, -1)
    if bad == 'wrong_channels':
        x = x.transpose(1, 2)
    if bad == 'float64':
        x = x.double()
    if bad == 'integer':
        x = x.long()
    with pytest.raises(ValueError):
        encoder(x)


@pytest.mark.parametrize('channels,parameters', [(32, 22109), (64, 34685)])
def test_parameter_count_backbone_parity_and_no_recurrent_layer(processor, channels, parameters):
    cfg = config()
    seed_everything()
    reference = CountGRU(cfg, {'hidden_size': channels}, processor.state)
    seed_everything()
    model = CountTCN(cfg, {'name': 'unit', 'channels': channels}, processor.state)
    assert sum(p.numel() for p in model.parameters()) == parameters
    assert sum(isinstance(m, torch.nn.Conv1d) for m in model.modules()) == 2
    assert not any(isinstance(m, (torch.nn.GRU, torch.nn.LSTM, torch.nn.BatchNorm1d)) for m in model.modules())
    for name, value in reference.state_dict().items():
        if not name.startswith('weather.'):
            torch.testing.assert_close(value, model.state_dict()[name], rtol=0, atol=0)


@pytest.mark.parametrize('channels', [32, 64])
def test_finite_positive_221_outputs_backward_and_native_reload(parts, processor, artifact_dir, channels):
    seed_everything()
    trial, cfg = {'name': 'unit', 'channels': channels}, config()
    model = CountTCN(cfg, trial, processor.state)
    part = parts[0].subset(24)
    arrays = processor.transform(part)
    prediction = predict(model, arrays)
    assert prediction.shape == (24, 221) and np.isfinite(prediction).all() and (prediction > 0).all()
    loss = poisson_loss(model(*(torch.from_numpy(a) for a in arrays)), torch.tensor(part.target, dtype=torch.float32))
    loss.backward()
    assert torch.isfinite(loss) and all(p.grad is None or torch.isfinite(p.grad).all() for p in model.parameters())
    path = artifact_dir / 'checkpoint.pt'
    save_checkpoint(path, {'state_dict': model.state_dict(), 'seed': 42, 'trial': trial, 'config': cfg})
    digest = sha(path)
    restored = load_checkpoint(path)
    replica = CountTCN(cfg, trial, processor.state)
    replica.load_state_dict(restored['state_dict'])
    np.testing.assert_array_equal(predict(replica, arrays), prediction)
    assert restored['seed'] == 42 and restored['config'] == cfg
    with pytest.raises(FileExistsError):
        save_checkpoint(path, {})
    assert sha(path) == digest
