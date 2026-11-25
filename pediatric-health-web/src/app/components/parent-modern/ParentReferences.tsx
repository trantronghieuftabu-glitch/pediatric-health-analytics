import {useEffect,useState} from 'react';
import {getPublicTrustedReferences,type TrustedReferenceItem} from '@/lib/api';
import type {ParentCountResult} from '@/lib/parentCountApi';
import {matchTrustedReferenceItems} from '../weather-ai/trustedReferences';
import {TrustedReferenceSection} from '../parent/TrustedReferenceSection';
export function ParentReferences({result}:{result:ParentCountResult}){
 const [items,setItems]=useState<TrustedReferenceItem[]>([]),[status,setStatus]=useState('loading');
 useEffect(()=>{let alive=true;setItems([]);const selectors=result.reference_selectors;if(!selectors.length){setStatus('empty');return;}setStatus('loading');void getPublicTrustedReferences(selectors).then(r=>{if(alive){setItems(matchTrustedReferenceItems(r.items,selectors));setStatus('ready');}}).catch(()=>{if(alive)setStatus('error');});return()=>{alive=false;};},[result]);
 return <section className="modern-explanation-source"><h3>Tài liệu liên quan đến yếu tố giải thích</h3>{items.some(i=>i.references.length)?<TrustedReferenceSection items={items}/>:<p role="status">{status==='loading'?'Đang tải tài liệu theo yếu tố…':status==='error'?'Chưa tải được tài liệu theo yếu tố.':'Chưa có tài liệu phù hợp với các yếu tố giải thích.'}</p>}</section>;
}
