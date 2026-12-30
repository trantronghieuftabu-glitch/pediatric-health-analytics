import os
import sys
from pathlib import Path
import tempfile
import pytest

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parents[1]
os.environ.setdefault('OMP_NUM_THREADS', '4')
os.environ.setdefault('MKL_NUM_THREADS', '4')
sys.path.insert(0, str(HERE / 'src'))
sys.path.insert(1, str(HERE.parent / 'weather_count_poisson_benchmark/src'))
from gru_bench.common import offline
offline()


@pytest.fixture
def artifact_dir():
    folder = HERE / 'artifacts/unit_tests'
    folder.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix='case_', dir=folder))


@pytest.fixture(scope='session')
def dataset():
    from gru_bench.dataset import SequenceDataset
    return SequenceDataset()


@pytest.fixture(scope='session')
def partitions(dataset):
    return dataset.load('train'), dataset.load('validation')


@pytest.fixture(scope='session')
def state():
    from gru_bench.common import read_json
    return read_json(HERE / 'data/shared/preprocessor.json')
