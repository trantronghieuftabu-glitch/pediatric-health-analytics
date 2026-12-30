"""Offline evaluation only. No fit/train, database, server or runtime imports."""
import os
import sys
from pathlib import Path
sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
os.environ['MPLCONFIGDIR']=str(HERE/'.cache/matplotlib')
sys.path.insert(0,str(HERE/'src'))
from head_to_head.runner import main
if __name__=='__main__':main()
