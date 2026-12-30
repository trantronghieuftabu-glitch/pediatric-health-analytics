import numpy as np
from sklearn.metrics import mean_poisson_deviance

def validate_matrices(y,p,queries,diseases):
    if len(queries)!=len(set(queries)) or len(diseases)!=len(set(diseases)):raise ValueError('Duplicate prediction identities')
    y=np.asarray(y);p=np.asarray(p)
    if y.shape!=p.shape or y.shape!=(len(queries),len(diseases)):raise ValueError('Actual/prediction dimension or alignment mismatch')
    if not np.isfinite(y).all() or not np.isfinite(p).all() or (y<0).any() or (p<0).any() or (y%1!=0).any():raise ValueError('Invalid actual/predicted counts')

def count_metrics(y,p):
    return {'MAE':float(np.abs(y-p).mean()),'RMSE':float(np.sqrt(np.square(y-p).mean())),
      'Mean_Poisson_Deviance':float(mean_poisson_deviance(y.reshape(-1),np.maximum(p.reshape(-1),1e-15)))}

def evaluate(y,p,queries,diseases):
    validate_matrices(y,p,queries,diseases)
    k=min(5,y.shape[1]);order=np.argsort(-p,axis=1,kind='stable')[:,:k]
    gain=np.take_along_axis(y,order,axis=1);discount=1/np.log2(np.arange(2,k+2))
    ideal=np.sort(y,axis=1)[:,::-1][:,:k]@discount;valid=ideal>0
    ndcg=np.full(len(y),np.nan);ndcg[valid]=(gain@discount)[valid]/ideal[valid]
    relevant=y>0;hits=np.take_along_axis(relevant,order,axis=1).sum(axis=1)
    summary={**count_metrics(y,p),'NDCG@5':float(ndcg[valid].mean()) if valid.any() else None,
      'Precision@5':float((hits/k).mean()),'Recall@5':float((hits[valid]/relevant.sum(axis=1)[valid]).mean()) if valid.any() else None,
      'queries':len(y),'valid_ranking_queries':int(valid.sum()),'zero_relevance_queries':int((~valid).sum()),'diseases':len(diseases),
      'gain':'linear actual H14 count','tie_break':'stable locked M2 disease order','Precision_includes_zero_queries':True,'Recall_NDCG_exclude_zero_queries':True}
    per=[{'disease_group_id':d,'positive_queries':int((y[:,i]>0).sum()),**count_metrics(y[:,i],p[:,i])} for i,d in enumerate(diseases)]
    return summary,per,ndcg

def choose_trial(rows):
    valid=[r for r in rows if r['metrics']['NDCG@5'] is not None]
    if not valid:raise ValueError('No relevance: cannot select by undefined NDCG')
    return min(valid,key=lambda r:(-r['metrics']['NDCG@5'],r['metrics']['MAE'],r['trial']))

def verify_refit(record):
    if record.get('fit_splits')!=['train','validation'] or record.get('early_stopping') is not False or record.get('iterations_source')!='validation_lock':
        raise ValueError('Refit protocol mismatch')
