"""Execute analysis notebooks with a local kernel and always shut it down."""
from pathlib import Path
import os
import sys
EXP=Path(__file__).resolve().parents[1]
os.environ['JUPYTER_PATH']=str(EXP/'.runtime/share/jupyter')
os.environ['JUPYTER_RUNTIME_DIR']=str(EXP/'.runtime/jupyter-runtime')
import nbformat
from nbclient import NotebookClient

def run():
    results=[]
    selected = [EXP/'notebooks'/name for name in sys.argv[1:]] if len(sys.argv)>1 else sorted((EXP/'notebooks').glob('*.ipynb'))
    for path in selected:
        if path.resolve().parent != (EXP/'notebooks').resolve() or path.suffix != '.ipynb': raise RuntimeError('Notebook path outside experiment')
        notebook=nbformat.read(path,as_version=4)
        client=NotebookClient(notebook,timeout=300,kernel_name='weather-code-experiment',resources={'metadata':{'path':str(EXP)}})
        client.execute() # nbclient's managed context shuts down each task-owned kernel
        assert all(not any(o.output_type=='error' for o in c.get('outputs',[])) for c in notebook.cells)
        nbformat.write(notebook,path)
        results.append({'notebook':path.name,'status':'PASS','executed_code_cells':sum(c.cell_type=='code' for c in notebook.cells)})
        print(path.name,'executed PASS',flush=True)
    import json
    log = EXP/'results/audit/notebook_execution.json'
    previous = json.loads(log.read_text(encoding='utf-8')) if log.exists() else []
    updated = {row['notebook']: row for row in previous}
    updated.update({row['notebook']: row for row in results})
    log.write_text(json.dumps(list(updated.values()),ensure_ascii=False,indent=2),encoding='utf-8')

if __name__=='__main__':run()
