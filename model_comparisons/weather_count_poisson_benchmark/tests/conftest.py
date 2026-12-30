from pathlib import Path
import sys
import tempfile
import pytest
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from poisson_bench.common import EXPERIMENT,read_json

@pytest.fixture
def artifact_dir():
    root=EXPERIMENT/'artifacts/unit_tests';root.mkdir(parents=True,exist_ok=True)
    return Path(tempfile.mkdtemp(prefix='case_',dir=root))

@pytest.fixture(scope='session')
def manifest():return read_json(EXPERIMENT/'data/shared/manifest.json')
