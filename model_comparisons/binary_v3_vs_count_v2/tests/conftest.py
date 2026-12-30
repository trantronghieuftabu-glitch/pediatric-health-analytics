import os
import sys
from pathlib import Path
sys.dont_write_bytecode=True
STUDY=Path(__file__).resolve().parents[1]
os.environ['MPLCONFIGDIR']=str(STUDY/'.cache/matplotlib')
sys.path.insert(0,str(STUDY/'src'))
