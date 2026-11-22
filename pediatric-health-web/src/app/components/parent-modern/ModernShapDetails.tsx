import {useId,useRef,useState,type KeyboardEvent} from 'react';
import {ChevronDown} from 'lucide-react';
import type {ParentCountResult} from '@/lib/parentCountApi';
const TABS=[{key:'UP',label:'Làm dự đoán tăng'},{key:'DOWN',label:'Làm dự đoán giảm'},{key:'MIXED',label:'Ảnh hưởng kết hợp'}] as const;
/** Eureka tabs/disclosure; Count server retains all grouping/direction authority. */
export function ModernShapDetails({prediction}:{prediction:ParentCountResult}){
 const [open,setOpen]=useState(false),[tab,setTab]=useState<'UP'|'DOWN'|'MIXED'>('UP'),[expanded,setExpanded]=useState(false);
 const id=useId(),buttons=useRef<Array<HTMLButtonElement|null>>([]);
 const selected=prediction.explanation.factors.filter(f=>f.direction===tab),visible=expanded?selected:selected.slice(0,3);
 const select=(i:number)=>{setTab(TABS[i].key);setExpanded(false);};
 function navigate(e:KeyboardEvent<HTMLButtonElement>,i:number){const next=e.key==='ArrowRight'?(i+1)%3:e.key==='ArrowLeft'?(i+2)%3:e.key==='Home'?0:e.key==='End'?2:null;if(next!==null){e.preventDefault();select(next);buttons.current[next]?.focus();}}
 return <details className="modern-shap-disclosure" open={open}><summary aria-expanded={open} aria-controls={id} onClick={e=>{e.preventDefault();setOpen(!open);}}><span>Chi tiết yếu tố ảnh hưởng đến dự đoán</span><ChevronDown size={18} aria-hidden/></summary>
 <div id={id} hidden={!open} className="modern-shap-content">{open&&<div className="modern-shap-tabs"><p className="modern-muted">Đóng góp vào dự đoán số lượt bệnh viện trong 14 ngày, không phải xác suất cá nhân hay nguyên nhân gây bệnh.</p>
 <div role="tablist" aria-label="Chiều ảnh hưởng đến dự đoán" className="modern-segments">{TABS.map((item,i)=><button key={item.key} type="button" role="tab" id={`${id}-${item.key}`} aria-controls={`${id}-panel`} aria-selected={tab===item.key} tabIndex={tab===item.key?0:-1} ref={el=>{buttons.current[i]=el;}} onClick={()=>select(i)} onKeyDown={e=>navigate(e,i)}>{item.label} ({prediction.explanation.factors.filter(f=>f.direction===item.key).length})</button>)}</div>
 <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0} className="modern-shap-panel" data-direction={tab.toLowerCase()}>{visible.length?<ul className="space-y-3">{visible.map(f=><li key={f.factor_id}><strong>{f.display_name}</strong><p>{f.display_value}</p><p>{TABS.find(t=>t.key===f.direction)?.label}</p></li>)}</ul>:<p role="status" className="modern-muted">Chưa có yếu tố theo chiều này.</p>}</div>
 {selected.length>3&&<button type="button" className="modern-text-button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'Thu gọn':'Xem tất cả yếu tố'}</button>}</div>}</div></details>;
}
