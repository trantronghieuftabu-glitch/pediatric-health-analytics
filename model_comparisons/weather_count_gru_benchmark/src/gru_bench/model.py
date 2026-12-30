"""A shared GRU weather encoder, static encoder and 221 Poisson means."""
import random
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from .common import CAT_ORDER, output


def seed_everything(seed=42, threads=4):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.set_num_threads(threads)
    if torch.get_num_interop_threads() != 1:
        torch.set_num_interop_threads(1)
    torch.use_deterministic_algorithms(True)


class CountGRU(nn.Module):
    def __init__(self, cfg, trial, state):
        super().__init__()
        self.daily_features = len(state['daily_order'])
        self.outputs = len(state['disease_ids'])
        self.floor = cfg['prediction_floor']
        dimensions = [4, 2, 2]
        self.embeddings = nn.ModuleList([
            nn.Embedding(len(state['category_mapping'][name]), width)
            for name, width in zip(CAT_ORDER, dimensions)])
        self.weather = nn.GRU(self.daily_features, trial['hidden_size'], num_layers=1, batch_first=True)
        self.static = nn.Sequential(nn.Linear(sum(dimensions) + 3, cfg['static_hidden']), nn.ReLU())
        self.head = nn.Sequential(
            nn.Linear(trial['hidden_size'] + cfg['static_hidden'], cfg['head_hidden']),
            nn.ReLU(), nn.Dropout(cfg['dropout']), nn.Linear(cfg['head_hidden'], self.outputs))
        # The intercept uses Train targets only, then is optimized normally.
        mean = torch.tensor(state['train_target_mean_for_initial_bias'], dtype=torch.float32)
        mean = mean.clamp_min(cfg['bias_mean_floor'])
        inverse = mean + torch.log(-torch.expm1(-mean))
        with torch.no_grad():
            self.head[-1].bias.copy_(inverse)

    def forward(self, weather, categories, numeric):
        if weather.ndim != 3 or weather.shape[1:] != (7, self.daily_features):
            raise ValueError('Weather must be [N,7,audited daily features]')
        if categories.shape != (weather.shape[0], 3) or numeric.shape != (weather.shape[0], 3):
            raise ValueError('Static inputs must contain three category IDs and three numeric values')
        _, hidden = self.weather(weather)
        embedded = [layer(categories[:, i]) for i, layer in enumerate(self.embeddings)]
        static = self.static(torch.cat([*embedded, numeric], dim=1))
        return F.softplus(self.head(torch.cat([hidden[-1], static], dim=1))) + self.floor


def poisson_loss(prediction, target):
    if prediction.shape != target.shape or prediction.ndim != 2:
        raise ValueError('Poisson shape mismatch')
    if not torch.isfinite(prediction).all() or not torch.isfinite(target).all():
        raise ValueError('Nonfinite Poisson values')
    if (prediction <= 0).any() or (target < 0).any() or (target != target.floor()).any():
        raise ValueError('Invalid Poisson counts')
    # No log-factorial constant; may be negative, unlike mean Poisson deviance.
    return F.poisson_nll_loss(prediction, target, log_input=False, full=False, eps=1e-8)


@torch.inference_mode()
def predict(model, arrays, batch_size=512):
    model.eval()
    tensors = [torch.from_numpy(a) for a in arrays]
    result = np.concatenate([
        model(*(a[start:start + batch_size] for a in tensors)).cpu().numpy()
        for start in range(0, len(tensors[0]), batch_size)], axis=0)
    if result.shape != (len(tensors[0]), model.outputs) or not np.isfinite(result).all() or (result < 0).any():
        raise ValueError('Invalid GRU predictions')
    return result.astype(np.float64)


def save_checkpoint(path, payload):
    with output(path).open('xb') as handle:
        torch.save(payload, handle)


def load_checkpoint(path):
    return torch.load(path, map_location='cpu', weights_only=True)
