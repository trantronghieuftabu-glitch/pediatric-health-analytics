"""Existing feature-only checks; block networking, disable bytecode/cache writes."""
from pathlib import Path
import os
import sys
import socket
import json

A=Path(__file__).resolve().parent
R=A.parents[1]
sys.dont_write_bytecode=True
os.environ['PYTHONDONTWRITEBYTECODE']='1'
os.environ['PYTEST_DISABLE_PLUGIN_AUTOLOAD']='1'
sys.path.insert(0,str(R/'seasonal_disease_backend'))
network=[]
def forbidden(*args,**kwargs):
    network.append('blocked');raise RuntimeError('Network forbidden in weather audit checks')
socket.socket.connect=socket.socket.connect_ex=forbidden

if __name__=='__main__':
    import pytest
    names=' or '.join(['T5B01_exact45_daily_runtime_feature_parity','T5B02_daily_continuity_finite_failures',
      'T5B03_observed_and_forecast_provenance','T5B01_hourly_mode_units_rain_rounding_parity','T5B02_hourly_coverage_and_nonfinite_rejected'])
    result=pytest.main([str(R/'seasonal_disease_backend/tests/test_weather_ai_count_runtime.py'),'-k',names,
      '-q','--noconftest','-p','no:cacheprovider'])
    evidence={'exit_code':int(result),'network_attempts':network,'app_main_imported':'app.main' in sys.modules,
      'scope':'Existing daily/hourly feature, missing/future input and provenance checks only; readonly model bundle fixture',
      'training':False,'database_opened':False,'server_started':False}
    (A/'targeted_checks.json').write_text(json.dumps(evidence,indent=2)+'\n',encoding='utf-8')
    assert not network and not evidence['app_main_imported']
    raise SystemExit(result)
