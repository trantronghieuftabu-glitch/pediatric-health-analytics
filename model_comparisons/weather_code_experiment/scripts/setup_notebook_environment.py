"""Expose the existing scientific packages read-only to the isolated notebook venv."""
from pathlib import Path
EXP=Path(__file__).resolve().parents[1]
base=EXP.parents[1]/'seasonal_disease_backend/.venv/Lib/site-packages'
destination=EXP/'.runtime/Lib/site-packages/graduation_research_base.pth'
if not base.is_dir() or not destination.parent.is_dir():
    raise RuntimeError('Existing training environment and isolated notebook venv required')
destination.write_text('import sys; sys.path.insert(0, '+repr(str(base.resolve()))+')\n',encoding='utf-8')
print('Notebook environment references training packages read-only; production site-packages unchanged.')
