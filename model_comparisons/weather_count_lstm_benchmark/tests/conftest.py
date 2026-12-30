import os
import sys
import tempfile
from pathlib import Path
import pytest

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parents[1]
os.environ.setdefault('OMP_NUM_THREADS', '4')
os.environ.setdefault('MKL_NUM_THREADS', '4')
for p in [HERE / 'src', HERE.parent / 'weather_count_gru_benchmark/src',
          HERE.parent / 'weather_count_poisson_benchmark/src']:
    sys.path.append(str(p))
from lstm_bench.common import offline
offline()


@pytest.fixture
def artifact_dir():
    folder = HERE / 'artifacts/unit_tests'
    folder.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix='case_', dir=folder))


@pytest.fixture(scope='session')
def dataset():
    from lstm_bench.dataset import LSTMDataset
    return LSTMDataset()


@pytest.fixture(scope='session')
def parts(dataset):
    return dataset.load('train'), dataset.load('validation')


@pytest.fixture(scope='session')
def processor():
    from lstm_bench.dataset import preprocessing
    return preprocessing()
