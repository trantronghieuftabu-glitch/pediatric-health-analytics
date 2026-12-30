"""Isolated TCN entry point; dependencies are imported read-only."""
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
os.environ.setdefault('OMP_NUM_THREADS', '4')
os.environ.setdefault('MKL_NUM_THREADS', '4')
os.environ.setdefault('MPLCONFIGDIR', str(HERE / '.cache/matplotlib'))
for path in [HERE / 'src', *[HERE.parent / name / 'src' for name in
             ['weather_count_gru_benchmark', 'weather_count_lstm_benchmark', 'weather_count_poisson_benchmark']]]:
    sys.path.append(str(path))

from tcn_bench.runner import main

if __name__ == '__main__':
    main()
