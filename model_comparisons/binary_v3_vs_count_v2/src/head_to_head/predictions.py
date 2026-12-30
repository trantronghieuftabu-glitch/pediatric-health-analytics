import lightgbm as lgb
import numpy as np
from .common import M2, V3_BUNDLE, require


def native_replay(partition, vm, mm, mapping):
    evidence={}
    for name, manifest, base, raw, objective in [('V3',vm,V3_BUNDLE,partition['v3_raw'],'binary'),('M2',mm,M2/'models/final_221',partition['m2_raw'],'poisson')]:
        frame=raw[mm['feature_order']].copy()
        for col, encoder in mapping.items():
            frame[col]=frame[col].map(encoder).astype('int32')
        frame['month']=frame['month'].astype('int16')
        predictions=[]
        for i,record in enumerate(manifest['models']):
            text=(base/record['model_path']).read_text(encoding='utf-8-sig')
            booster=lgb.Booster(model_str=text)
            require(booster.feature_name()==mm['feature_order'],'Native feature schema mismatch')
            require(booster.dump_model()['objective'].split()[0]==objective,'Native objective mismatch')
            if name=='M2':
                require(booster.num_trees()==record['actual_tree_count'],'Native tree identity mismatch')
            predictions.append(booster.predict(frame,num_threads=4))
            if (i+1)%50==0:print(f'{name}: native replay {i+1}/221',flush=True)
        native=np.maximum(np.column_stack(predictions),0)
        archive=partition[name]
        maxerror=float(np.abs(native-archive).max())
        cast_error=float(np.abs(native.astype(archive.dtype)-archive).max())
        require(maxerror <= (1e-6 if name=='V3' else 1e-10), f'{name} original prediction parity failed')
        evidence[name]={'models':221,'objective':objective,'test_only':True,'max_abs_native64_vs_archive':maxerror,'max_abs_after_archive_dtype_cast':cast_error,'archive_dtype':str(archive.dtype),'top5_order_changed_rows':int(np.any(np.argsort(-native,axis=1,kind='stable')[:,:5]!=np.argsort(-archive,axis=1,kind='stable')[:,:5],axis=1).sum()),'training_calls':0}
    return evidence
