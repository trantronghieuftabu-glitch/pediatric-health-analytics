"""Independent LSTM entry point, with read-only imports of existing interfaces."""
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
os.environ.setdefault('OMP_NUM_THREADS', '4')
os.environ.setdefault('MKL_NUM_THREADS', '4')
os.environ.setdefault('MPLCONFIGDIR', str(HERE / '.cache/matplotlib'))
for path in [HERE / 'src', HERE.parent / 'weather_count_gru_benchmark/src',
             HERE.parent / 'weather_count_poisson_benchmark/src']:
    sys.path.append(str(path))

from lstm_bench.runner import main

if __name__ == '__main__':
    main()
