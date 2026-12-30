import os
import sys
import tempfile
from pathlib import Path
import pytest

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parents[1]
os.environ.setdefault('OMP_NUM_THREADS', '4')
os.environ.setdefault('MKL_NUM_THREADS', '4')
for path in [HERE / 'src', *[HERE.parent / name / 'src' for name in
             ['weather_count_gru_benchmark', 'weather_count_lstm_benchmark', 'weather_count_poisson_benchmark']]]:
    sys.path.append(str(path))
from tcn_bench.common import offline
from tcn_bench.model import seed_everything
offline()
seed_everything()


@pytest.fixture
def artifact_dir():
    folder = HERE / 'artifacts/unit_tests'
    folder.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix='case_', dir=folder))


@pytest.fixture(scope='session')
def dataset():
    from tcn_bench.dataset import TCNDataset
    return TCNDataset()


@pytest.fixture(scope='session')
def parts(dataset):
    return dataset.load('train'), dataset.load('validation')


@pytest.fixture(scope='session')
def processor():
    from tcn_bench.dataset import preprocessing
    return preprocessing()
