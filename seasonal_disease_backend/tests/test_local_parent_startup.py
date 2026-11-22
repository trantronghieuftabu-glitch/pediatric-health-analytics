"""Default Graduation entrypoint isolation: no real DB, providers or servers."""
import importlib
import sys
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app import config
from app.routers import public


@pytest.mark.parametrize('argv,expected',[
 (['uvicorn','app.main:app','--reload','--port','8000'],True),
 (['uvicorn','app.main:app','--reload','--host','127.0.0.1'],True),
 (['uvicorn','app.main:app','--reload','--host=localhost'],True),
 (['uvicorn','app.main:app'],False),
 (['gunicorn','app.main:app'],False),
 (['gunicorn','app.main:app','--reload'],False),
 (['/env/site-packages/uvicorn/__main__.py','app.main:app','--reload'],True),
 (['uvicorn','app.main:app','--reload','--host','0.0.0.0'],False),
 (['uvicorn','app.main:app','--reload','--host=::'],False),
 (['uvicorn','other:app','--reload'],False),
 (['uvicorn','app.main:app','--reload','--uds','socket'],False),
])
def test_reload_loopback_is_explicit_development(argv,expected):
 assert config.is_local_parent_development(argv,{}) is expected


def test_explicit_production_veto():
 assert not config.is_local_parent_development(['uvicorn','app.main:app','--reload'],{'GRADUATION_ENV':'production'})


@pytest.mark.parametrize('env',[{'UVICORN_HOST':'0.0.0.0'},{'UVICORN_UDS':'socket'},{'UVICORN_FD':'3'}])
def test_uvicorn_deployment_environment_is_not_local(env):
 assert not config.is_local_parent_development(['uvicorn','app.main:app','--reload'],env)


@pytest.mark.parametrize('flag,expected',[(None,True),('false',False),('true',True)])
def test_actual_config_default_and_explicit_override(monkeypatch,flag,expected):
 # Prevent loading any local secrets while exercising the actual config module.
 import dotenv
 with monkeypatch.context() as m:
  m.setattr(dotenv,'load_dotenv',lambda **kwargs:False)
  m.setattr(sys,'argv',['uvicorn','app.main:app','--reload'])
  m.delenv('GRADUATION_ENV',raising=False)
  if flag is None:m.delenv('WEATHER_AI_COUNT_V2_PARENT_ENABLED',raising=False)
  else:m.setenv('WEATHER_AI_COUNT_V2_PARENT_ENABLED',flag)
  try:
   importlib.reload(config)
   assert config.WEATHER_AI_COUNT_V2_PARENT_ENABLED is expected
  finally:pass
 importlib.reload(config)


def test_public_legacy_route_is_retired_without_prediction():
 app=FastAPI();app.include_router(public.router)
 with TestClient(app) as c:
  response=c.post('/api/public/parent-risk',json={'age_group':'1-5 tuổi','gender':'Nam','latitude':10.8,'longitude':106.6})
 assert response.status_code==410
 assert response.json()['detail']['code']=='PARENT_V3_RETIRED'


def test_public_options_use_count_only(monkeypatch):
 monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',True)
 bundle=SimpleNamespace(load=lambda:None,category_mappings={'age_group':{'1-5 tuổi':0},'gender':{'Nam':0}},disease_order=('169',))
 monkeypatch.setattr(public,'get_preview_count_service',lambda:SimpleNamespace(bundle=bundle))
 monkeypatch.setattr(public,'load_count_policy_catalog',lambda:SimpleNamespace(diseases=[SimpleNamespace(disease_group_id='169',disease_name='Viêm phổi',report_group_code='J12-J18')]))
 app=FastAPI();app.include_router(public.router)
 with TestClient(app) as c:response=c.get('/api/public/weather-options')
 assert response.status_code==200
 assert response.json()['age_groups']==['1-5 tuổi']
 assert response.json()['disease_catalog'][0]['report_group_code']=='J12-J18'


def test_public_options_bundle_failure_is_503_not_v3(monkeypatch):
 monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',True)
 def fail():raise RuntimeError('Unavailable bundle')
 monkeypatch.setattr(public,'get_preview_count_service',fail)
 app=FastAPI();app.include_router(public.router)
 with TestClient(app) as c:response=c.get('/api/public/weather-options')
 assert response.status_code==503 and response.json()['detail']['code']=='COUNT_PARENT_UNAVAILABLE'
