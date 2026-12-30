"""Reuse the GRU static/head backbone; exchange only its temporal encoder."""
from torch import nn
from gru_bench.model import CountGRU, seed_everything, poisson_loss, predict, load_checkpoint


class LastHiddenLSTM(nn.Module):
    """Expose (sequence,h_n), the encoder interface used by the existing backbone.

    PyTorch LSTM also returns c_n. The prediction head consumes h_n, never c_n.
    """
    def __init__(self, features, hidden):
        super().__init__()
        self.rnn = nn.LSTM(features, hidden, num_layers=1, batch_first=True,
                           bidirectional=False, dropout=0.0, proj_size=0)

    def forward(self, values):
        sequence, (hidden, _cell) = self.rnn(values)
        return sequence, hidden


class CountLSTM(CountGRU):
    def __init__(self, cfg, trial, state):
        # Reuse validated embeddings/static/head/Softplus/Train-bias initialization.
        # The temporary GRU created by this initializer is replaced before any
        # optimizer or fit exists; no GRU remains in the trained network.
        # With the same seed/hidden size, static and head initial weights match GRU.
        super().__init__(cfg, trial, state)
        self.weather = LastHiddenLSTM(self.daily_features, trial['hidden_size'])
