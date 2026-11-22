import {parseParentCountResponse,type ParentCountResponse} from '@/lib/parentCountApi';
import type {CountViewRow} from './useParentWeather';
export const SNAPSHOT_TTL_MS=30*60*1000;
export const SNAPSHOT_PREFIX='graduation.parent.count.explanation.v1.';
const MAX_BYTES=250000;
export interface ExplanationContext {ageGroup:string;gender:string;location:string;anchorDate:string;temperature:number|null;humidity:number|null}
export interface ExplanationSnapshot {version:1;createdAt:number;expiresAt:number;groupId:string;response:ParentCountResponse;knowledge:CountViewRow['knowledge'];context:ExplanationContext}
type Result={ok:true;snapshot:ExplanationSnapshot}|{ok:false;reason:'missing'|'expired'|'invalid'|'unavailable'};
const tokenValid=(v:string)=>/^[a-f0-9-]{36}$/i.test(v);
const text=(v:unknown):v is string=>typeof v==='string'&&v.length<=30000;
function valid(value:unknown):value is ExplanationSnapshot {
 try {const v=value as ExplanationSnapshot;
 if(!v||v.version!==1||Object.keys(v).sort().join(',')!=='context,createdAt,expiresAt,groupId,knowledge,response,version'||!Number.isFinite(v.createdAt)||v.expiresAt-v.createdAt!==SNAPSHOT_TTL_MS||!/^\d+$/.test(v.groupId))return false;
 parseParentCountResponse(v.response);
 if(!v.response.results.some(r=>r.disease_group_id===v.groupId)||!v.context||!text(v.context.location)||v.context.ageGroup!==v.response.age_group||v.context.gender!==v.response.gender||v.context.anchorDate!==v.response.anchor_date)return false;
 if(Object.keys(v.context).sort().join(',')!=='ageGroup,anchorDate,gender,humidity,location,temperature')return false;
 for(const key of ['temperature','humidity'] as const)if(v.context[key]!==null&&!Number.isFinite(v.context[key]))return false;
 if(!v.knowledge||Object.keys(v.knowledge).sort().join(',')!=='prevention,source,symptoms,warning')return false;
 return text(v.knowledge.warning)&&text(v.knowledge.source)&&['symptoms','prevention'].every(k=>Array.isArray(v.knowledge[k])&&v.knowledge[k].length<=200&&v.knowledge[k].every(text));
 }catch{return false;}
}
export function buildSnapshot(row:CountViewRow,context:ExplanationContext,response:ParentCountResponse,now=Date.now()):ExplanationSnapshot {
 return {version:1,createdAt:now,expiresAt:now+SNAPSHOT_TTL_MS,groupId:row.disease_group_id,response,knowledge:{symptoms:row.knowledge.symptoms,prevention:row.knowledge.prevention,warning:row.knowledge.warning,source:row.knowledge.source},context:{ageGroup:context.ageGroup,gender:context.gender,location:context.location,anchorDate:context.anchorDate,temperature:context.temperature,humidity:context.humidity}};
}
export function cleanupSnapshots(storage:Storage,now=Date.now()){
 const retained:Array<{key:string;createdAt:number}>=[];
 for(const key of Object.keys(storage))if(key.startsWith(SNAPSHOT_PREFIX)){try{const v=JSON.parse(storage.getItem(key)!);if(!valid(v)||v.expiresAt<=now)storage.removeItem(key);else retained.push({key,createdAt:v.createdAt});}catch{storage.removeItem(key);}}
 retained.sort((a,b)=>b.createdAt-a.createdAt).slice(19).forEach(v=>storage.removeItem(v.key));
}
export function saveSnapshot(token:string,snapshot:ExplanationSnapshot,storage=window.localStorage){if(!tokenValid(token)||!valid(snapshot)||snapshot.expiresAt<=Date.now())throw new Error('Invalid Count snapshot');cleanupSnapshots(storage);const raw=JSON.stringify(snapshot);if(new TextEncoder().encode(raw).length>MAX_BYTES)throw new Error('Snapshot too large');storage.setItem(SNAPSHOT_PREFIX+token,raw);}
export function readSnapshot(token:string,groupId:string,storage?:Storage,now=Date.now()):Result {
 if(!tokenValid(token))return {ok:false,reason:'invalid'};
 try{const raw=(storage??window.localStorage).getItem(SNAPSHOT_PREFIX+token);if(!raw)return {ok:false,reason:'missing'};if(new TextEncoder().encode(raw).length>MAX_BYTES)return {ok:false,reason:'invalid'};const v=JSON.parse(raw);if(!valid(v)||v.groupId!==groupId||v.createdAt>now)return {ok:false,reason:'invalid'};if(v.expiresAt<=now)return {ok:false,reason:'expired'};return {ok:true,snapshot:v};}catch{return {ok:false,reason:'unavailable'};}
}
export const explanationHref=(id:string,token:string)=>`/phu-huynh/giai-thich/${encodeURIComponent(id)}?snapshot=${encodeURIComponent(token)}`;
