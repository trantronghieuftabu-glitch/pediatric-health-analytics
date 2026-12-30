"""Verify moved artifact paths, without retraining or rewriting old results."""
from research import *
import os
import nbformat
from nbclient import NotebookClient

def run():
    baseline=read(EXP/'results/audit/weather_move_before.json')
    after_move=read(EXP/'results/audit/weather_move_after.json')
    assert baseline==after_move
    changes=read(EXP/'results/audit/weather_path_changes.json')
    allowed={str(Path(x['path'])) for x in changes}
    now={str(p.relative_to(WEATHER)):sha(p) for p in WEATHER.rglob('*') if p.is_file()}
    # Python may refresh bytecode after source path fixes. It is not scientific output.
    changed=[p for p,h in baseline.items() if now.get(p)!=h and '__pycache__' not in p]
    assert set(changed)==allowed, set(changed)^allowed
    assert all(now.get(p)==h for p,h in baseline.items() if p.startswith(('models\\','results\\')))
    for p in (WEATHER/'notebooks').glob('*.ipynb'):
        old=read(EXP/'results/audit/weather_path_backups'/p.relative_to(WEATHER));new=read(p)
        assert len(old['cells'])==len(new['cells'])
        for a,b in zip(old['cells'],new['cells']):
            assert a.get('outputs')==b.get('outputs')
            if a['cell_type']=='markdown':assert a['source']==b['source']
    os.environ['JUPYTER_PATH']=str(WEATHER/'.runtime/share/jupyter')
    os.environ['JUPYTER_RUNTIME_DIR']=str(WEATHER/'.runtime/jupyter-runtime')
    execution=[]
    for p in sorted((WEATHER/'notebooks').glob('*.ipynb')):
        notebook=nbformat.read(p,as_version=4)
        NotebookClient(notebook,timeout=300,kernel_name='weather-code-experiment',resources={'metadata':{'path':str(ROOT)}}).execute()
        assert not any(o.output_type=='error' for c in notebook.cells for o in c.get('outputs',[]))
        execution.append({'notebook':p.name,'status':'PASS','execution_in_memory_only':True})
        print('Moved notebook PASS',p.name,flush=True)
    save(EXP/'results/audit/relocation_verification.json',{'files_moved_hash_equal':len(baseline),'path_only_changes':changes,
      'all_preexisting_models_metrics_figures_reports_byte_identical':True,'notebook_scientific_markdown_and_outputs_preserved':True,
      'python_runtime':'PASS','notebooks':execution,'weather_retrained':False,
      'console_launchers':'Windows .exe wrappers may embed old paths. Use moved python.exe -m module. No binary launcher rewritten.',
      'old_conclusion':'PASS_WITH_FINDINGS unchanged'})

if __name__=='__main__':run()
