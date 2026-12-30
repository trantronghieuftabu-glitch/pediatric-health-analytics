import numpy as np
from .data import equal_ids
from poisson_bench.evaluation.metrics import evaluate, validate_matrices

FIELDS=['NDCG@5','Precision@5','Recall@5','queries','valid_ranking_queries','zero_relevance_queries']


def score_partition(part):
    y=part['actual']; q=part['queries']; d=part['diseases']
    valid=y.sum(1)>0; rows=[]; per={}; orders={}
    for name in ('V3','M2'):
        p=part[name];validate_matrices(y,p,q,d)
        if name=='V3' and (p>1).any():raise ValueError('Binary probability scores outside [0,1]')
        row={'model':name}; per[name]={}
        for relevance,actual in [('Binary',(y>0).astype(int)),('Count',y)]:
            summary,_,vector=evaluate(actual,p,q,d)
            row[f'{relevance} NDCG@5']=summary['NDCG@5']
            row.update({k:summary[k] for k in FIELDS if k!='NDCG@5'})
            per[name][relevance]=vector
        order=np.argsort(-p,axis=1,kind='stable')[:,:5]; orders[name]=order
        capture=np.take_along_axis(y,order,axis=1).sum(1)
        per[name]['captured_count']=capture
        row['mean_captured_count_all_queries']=float(capture.mean())
        row['mean_captured_count_valid_queries']=float(capture[valid].mean())
        row['micro_count_capture_share']=float(capture.sum()/y.sum())
        row['macro_count_capture_share_valid']=float((capture[valid]/y.sum(1)[valid]).mean())
        rows.append(row)
    overlap=np.array([len(set(a)&set(b))/5 for a,b in zip(orders['V3'],orders['M2'])])
    wins={}
    for relevance in ('Binary','Count'):
        delta=(per['V3'][relevance]-per['M2'][relevance])[valid]
        counts={'V3':int((delta>1e-12).sum()),'M2':int((delta < -1e-12).sum()),'tie':int((np.abs(delta)<=1e-12).sum())}
        wins[relevance]={'counts':counts,'rates':{k:v/int(valid.sum()) for k,v in counts.items()},'valid_queries':int(valid.sum()),'tolerance':1e-12}
    comparison={'wins':wins,'mean_top5_set_overlap_all':float(overlap.mean()),'mean_top5_set_overlap_valid':float(overlap[valid].mean()),'equal_top5_set_rate_all':float((overlap==1).mean()),'zero_queries_excluded_from_wins':int((~valid).sum())}
    return rows,per,orders,overlap,comparison
