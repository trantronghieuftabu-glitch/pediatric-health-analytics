"""Execute analysis only using relocated isolated runtime; managed kernels close."""
from research import EXP,WEATHER,save
import os
os.environ['JUPYTER_PATH']=str(WEATHER/'.runtime/share/jupyter')
os.environ['JUPYTER_RUNTIME_DIR']=str(WEATHER/'.runtime/jupyter-runtime')
import nbformat
from nbclient import NotebookClient

if __name__=='__main__':
    rows=[]
    for p in sorted((EXP/'notebooks').glob('*.ipynb')):
        n=nbformat.read(p,as_version=4)
        NotebookClient(n,timeout=300,kernel_name='weather-code-experiment',resources={'metadata':{'path':str(EXP)}}).execute()
        assert not any(o.output_type=='error' for c in n.cells for o in c.get('outputs',[]))
        nbformat.write(n,p)
        rows.append({'notebook':p.name,'status':'PASS','code_cells':sum(c.cell_type=='code' for c in n.cells)})
        print('PASS',p.name,flush=True)
    save(EXP/'results/audit/notebook_execution.json',rows)
