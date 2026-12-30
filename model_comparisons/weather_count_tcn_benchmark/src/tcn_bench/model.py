"""Two causal dilated convolutions, exact seven-day receptive field."""
import torch
from torch import nn
from torch.nn import functional as F
from gru_bench.model import CountGRU, seed_everything, poisson_loss, predict, load_checkpoint


class CausalConv(nn.Module):
    def __init__(self, inputs, outputs, kernel, dilation):
        super().__init__()
        self.left_padding = (kernel - 1) * dilation
        self.conv = nn.Conv1d(inputs, outputs, kernel_size=kernel, dilation=dilation, padding=0)

    def forward(self, channels_first):
        # No right/symmetric padding, normalization across time or future access.
        return self.conv(F.pad(channels_first, (self.left_padding, 0)))


class WeatherTCN(nn.Module):
    def __init__(self, features, channels, kernel=3, dilations=(1, 2)):
        super().__init__()
        self.features = features
        self.receptive_field = 1 + sum((kernel - 1) * d for d in dilations)
        self.layers = nn.ModuleList([CausalConv(features, channels, kernel, dilations[0]),
                                     CausalConv(channels, channels, kernel, dilations[1])])

    def feature_sequence(self, values):
        if values.ndim != 3 or values.shape[2] != self.features:
            raise ValueError('Weather sequence must be [N,T,13] in chronological order')
        if values.dtype != self.layers[0].conv.weight.dtype:
            raise ValueError('Weather dtype must match Conv1d weights')
        encoded = values.transpose(1, 2).contiguous()  # [N,T,F] -> [N,F,T]
        for layer in self.layers:
            encoded = F.relu(layer(encoded))
        return encoded.transpose(1, 2)  # retain the same old-to-new time order

    def forward(self, values):
        sequence = self.feature_sequence(values)
        last_at_D = sequence[:, -1, :]
        # Match the shared backbone's encoder interface: (sequence,[1,N,C]).
        return sequence, last_at_D.unsqueeze(0)


class CountTCN(CountGRU):
    def __init__(self, cfg, trial, state):
        # Reuse static/head/Softplus/Train-bias initialization. The temporary GRU
        # is discarded before any optimizer exists; no recurrent layer remains.
        super().__init__(cfg, {'hidden_size': trial['channels']}, state)
        self.weather = WeatherTCN(self.daily_features, trial['channels'], cfg['kernel_size'], cfg['dilations'])
        if self.weather.receptive_field != 7:
            raise ValueError('TCN receptive field must cover exactly the seven real days')
