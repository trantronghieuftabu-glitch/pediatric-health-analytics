import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useCountPrediction } from './useCountPrediction';
import { buildSnapshot, readSnapshot, saveSnapshot, SNAPSHOT_PREFIX, SNAPSHOT_TTL_MS } from './explanationSnapshot';
import { parentCountFixture } from '@/test/parentCountFixtures';
import { predictPublicParentCountV2 } from '@/lib/parentCountApi';
import { ParentResults } from './ParentResults';
import { ModernShapDetails } from './ModernShapDetails';
import ParentExplanationPage from './ParentExplanationPage';
import { useParentWeather } from './useParentWeather';
import { I18nProvider } from '@/lib/i18n';
import * as api from '@/lib/api';
import { getParentDiseaseReferences } from '@/lib/parentDiseaseReferences';
import { canAccessTab, getMainNavItems } from '../../navigation';
import { resolveAdminSection } from '../../useAdminSectionNavigation';
vi.mock('@/lib/parentCountApi', async original => ({...await original<typeof import('@/lib/parentCountApi')>(),predictPublicParentCountV2:vi.fn()}));
vi.mock('@/lib/parentDiseaseReferences', () => ({ getParentDiseaseReferences: vi.fn().mockResolvedValue([]) }));
vi.mock('@/lib/api',async original=>({...await original<typeof import('@/lib/api')>(),getPublicTrustedReferences:vi.fn().mockResolvedValue({items:[]}),
 listAreaProvinces:vi.fn().mockResolvedValue([{code:'HCM',name:'Fixture',latitude:10.8,longitude:106.6}]),
 getPublicWeatherAIOptions:vi.fn().mockResolvedValue({age_groups:['Dưới 1 tuổi','1-5 tuổi'],genders:['Nam','Nữ']}),getPublicDiseaseKnowledge:vi.fn().mockResolvedValue([])}));
const request={age_group:'Dưới 1 tuổi',gender:'Nam',top_k:5,latitude:10.8,longitude:106.6};
const busy=vi.fn();
const context={ageGroup:request.age_group,gender:request.gender,location:'Khu vực thử nghiệm',anchorDate:'2026-10-15',temperature:null,humidity:null};
const knowledge={symptoms:['Triệu chứng từ fixture'],prevention:['Hướng dẫn từ fixture'],warning:'Cảnh báo từ fixture',source:'Fixture cô lập'};
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();});
function pending<T>(){let resolve!:(v:T)=>void,reject!:(e:Error)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
it('uses the Count boundary, rejects stale resolution/rejection/finally after context changes',async()=>{
 const a=pending<ReturnType<typeof parentCountFixture>>();vi.mocked(predictPublicParentCountV2).mockReturnValue(a.promise);
 const {result,rerender}=renderHook(({key})=>useCountPrediction(key,busy),{initialProps:{key:'age-A'}});
 let task!:Promise<void>;act(()=>{task=result.current.predict(request);});rerender({key:'age-B'});
 await act(async()=>{a.resolve(parentCountFixture());await task;});expect(result.current.response).toBeNull();expect(result.current.error).toBeNull();
 expect(vi.mocked(predictPublicParentCountV2)).toHaveBeenCalledWith(request,expect.any(AbortSignal));
});
it('keeps B when A resolves late and clears old results on an active retry failure',async()=>{
 const a=pending<ReturnType<typeof parentCountFixture>>(),b=pending<ReturnType<typeof parentCountFixture>>();
 vi.mocked(predictPublicParentCountV2).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
 const {result}=renderHook(()=>useCountPrediction('context',busy));let ta!:Promise<void>,tb!:Promise<void>;
 act(()=>{ta=result.current.predict(request);});act(()=>{tb=result.current.predict(request);});
 await act(async()=>{b.resolve(parentCountFixture());await tb;});const chosen=result.current.response;
 await act(async()=>{a.reject(new Error('late error'));await ta;});expect(result.current.response).toBe(chosen);expect(result.current.error).toBeNull();
 vi.mocked(predictPublicParentCountV2).mockRejectedValueOnce(new Error('network'));
 await act(()=>result.current.predict(request));expect(result.current.response).toBeNull();expect(result.current.error).toBeTruthy();
});
it('rejects malformed success payloads without keeping a previous prediction',async()=>{
 vi.mocked(predictPublicParentCountV2).mockResolvedValue({results:[]} as never);
 const {result}=renderHook(()=>useCountPrediction('context',busy));await act(()=>result.current.predict(request));
 expect(result.current.response).toBeNull();expect(result.current.error).toBeTruthy();
});
it('round-trips a Count-only snapshot; rejects group mismatch, raw tokens, expiry and V3',()=>{
 const response=parentCountFixture(),row={...response.results[0],knowledge},token=crypto.randomUUID();
 const snapshot=buildSnapshot(row,context,response);saveSnapshot(token,snapshot);expect(readSnapshot(token,'169').ok).toBe(true);
 expect(readSnapshot(token,'170').ok).toBe(false);expect(readSnapshot(token,'169',localStorage,snapshot.createdAt+SNAPSHOT_TTL_MS+1)).toEqual({ok:false,reason:'expired'});
 localStorage.setItem(SNAPSHOT_PREFIX+token,JSON.stringify({...snapshot,response:{...response,model_family:'v3'}}));expect(readSnapshot(token,'169').ok).toBe(false);
 expect(()=>saveSnapshot(token,{...snapshot,token:'secret'} as never)).toThrow();
});
it('keeps SHAP display directions and values from the server and keyboard-operable tabs',()=>{
 const result=parentCountFixture().results[0];const original=JSON.stringify(result);render(<ModernShapDetails prediction={result}/>);
 fireEvent.click(screen.getByText('Chi tiết yếu tố ảnh hưởng đến dự đoán'));
 fireEvent.click(screen.getByRole('tab',{name:/Ảnh hưởng kết hợp/}));expect(screen.getByRole('tabpanel')).toHaveTextContent(result.explanation.factors.find(f=>f.direction==='MIXED')!.display_value);
 fireEvent.keyDown(screen.getByRole('tab',{name:/Ảnh hưởng kết hợp/}),{key:'Home'});expect(screen.getByRole('tab',{name:/Làm dự đoán tăng/})).toHaveAttribute('aria-selected','true');expect(JSON.stringify(result)).toBe(original);
});
it('keeps all five group identities, guidance and snapshot links together while navigating',async()=>{
 const response=parentCountFixture();response.eligible_count=5;response.returned_count=5;
 response.results=Array.from({length:5},(_,i)=>{const r=structuredClone(response.results[0]),id=String(169+i),name=`Nhóm kiểm thử ${i+1}`;return {...r,rank:i+1,disease_group_id:id,disease_name:name,knowledge_identity:{disease_group_id:id,disease_name:name},explanation:{...r.explanation,disease_group_id:id,disease_name:name},reference_selectors:r.reference_selectors.map(s=>({...s,disease_group_id:id}))};});
 const rows=response.results.map((r,i)=>({...r,knowledge:{...knowledge,symptoms:[`Triệu chứng fixture ${i+1}`]}}));
 const state={resultRows:rows,resultRequestId:1,response,explanationContext:context,t:(k:string)=>k,loading:false,initialLoading:false,aiResult:{}};
 render(<ParentResults state={state as never}/>);
 fireEvent.click(screen.getByRole('tab',{name:'Hạng 3: Nhóm kiểm thử 3'}));const panel=screen.getByRole('tabpanel');
 expect(panel).toHaveTextContent('Triệu chứng fixture 3');expect(panel).not.toHaveTextContent('Triệu chứng fixture 1');
 const link=within(panel).getByRole('link',{name:/Tìm hiểu thêm/});expect(link.getAttribute('href')).toContain('/giai-thich/171?');
 fireEvent.click(link);await waitFor(()=>expect(Object.keys(localStorage).filter(k=>k.startsWith(SNAPSHOT_PREFIX))).toHaveLength(1));
});
it('preserves Graduation permission boundaries and legacy deep-link aliases',()=>{
 const staff={id:2,username:'fixture',full_name:null,is_active:true,role:'staff',permissions:['feature.weather_risk']};
 expect(canAccessTab(staff,'medical-knowledge')).toBe(false);expect(canAccessTab(staff,'parent-disease-visibility')).toBe(false);expect(canAccessTab(staff,'permissions')).toBe(false);
 expect(canAccessTab(staff,'weather-count-preview')).toBe(true);
 const admin={...staff,role:'admin',permissions:[]};expect(resolveAdminSection('?section=settings&settingsTab=users',admin)).toBe('permissions');
 expect(resolveAdminSection('?section=weather-parent-diseases',admin)).toBe('parent-disease-visibility');
 expect(canAccessTab({...admin,permissions:['feature.weather_risk']},'parent-disease-visibility')).toBe(false);
});
it('ignores GPS callbacks after switching back to manual location and keeps retry inputs',async()=>{
 let ok!:PositionCallback,fail!:PositionErrorCallback;
 Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:vi.fn((a,b)=>{ok=a;fail=b;})}});
 const {result}=renderHook(()=>useParentWeather(),{wrapper:I18nProvider});await waitFor(()=>expect(result.current.initialLoading).toBe(false));
 act(()=>result.current.chooseProvince('HCM'));act(()=>result.current.requestLocation());act(()=>result.current.chooseManual());
 act(()=>{ok({coords:{latitude:20,longitude:105}} as GeolocationPosition);fail({code:1} as GeolocationPositionError);});
 expect(result.current.locationMode).toBe('manual');expect(result.current.coords).toBeNull();expect(result.current.locating).toBe(false);
 expect(result.current.provinceCode).toBe('HCM');
});
it('sends age, gender and coordinates without a client-controlled limit',async()=>{
 const response=parentCountFixture();response.age_group='1-5 tuổi';response.gender='Nữ';response.top_k_requested=10;
 response.results[0].reference_selectors=[];vi.mocked(predictPublicParentCountV2).mockResolvedValue(response);
 const {result}=renderHook(()=>useParentWeather(),{wrapper:I18nProvider});await waitFor(()=>expect(result.current.initialLoading).toBe(false));
 act(()=>{result.current.chooseProvince('HCM');result.current.setAgeGroup('1-5 tuổi');result.current.setGender('Nữ');});
 await act(()=>result.current.run());expect(predictPublicParentCountV2).toHaveBeenCalledWith({age_group:'1-5 tuổi',gender:'Nữ',latitude:10.8,longitude:106.6,timezone:'Asia/Ho_Chi_Minh'},expect.any(AbortSignal));
 expect(result.current.ageGroup).toBe('1-5 tuổi');expect(result.current.gender).toBe('Nữ');
});
it('can retry startup options after an unavailable backend without enabling a V3 fallback',async()=>{
 vi.mocked(api.getPublicWeatherAIOptions).mockRejectedValueOnce(new Error('unavailable'));
 const {result}=renderHook(()=>useParentWeather(),{wrapper:I18nProvider});
 await waitFor(()=>expect(result.current.initialLoading).toBe(false));expect(result.current.options).toBeNull();expect(result.current.error).toBeTruthy();
 act(()=>result.current.retryBootstrap());await waitFor(()=>expect(result.current.options?.age_groups.length).toBeGreaterThan(0));
 expect(result.current.error).toBeNull();expect(result.current.response).toBeNull();expect(predictPublicParentCountV2).not.toHaveBeenCalled();
});
it('opens the Count explanation with separate, group-scoped general links without a new prediction', async ()=>{
 const response=parentCountFixture(),row={...response.results[0],knowledge},token=crypto.randomUUID();
 saveSnapshot(token,buildSnapshot(row,context,response));window.history.replaceState({},'',`/phu-huynh/giai-thich/169?snapshot=${token}`);
 vi.mocked(getParentDiseaseReferences).mockResolvedValueOnce([
   {id:1,disease_group_id:'169',title:'Nguồn chung',organization:'Đơn vị thử nghiệm',description:'Mô tả',url:'https://example.org/guide'},
   {id:2,disease_group_id:'170',title:'Sai nhóm',organization:'Đơn vị thử nghiệm',description:null,url:'https://example.org/other'},
   {id:3,disease_group_id:'169',title:'URL không an toàn',organization:'Đơn vị thử nghiệm',description:null,url:'javascript:alert(1)'},
 ]);
 const view=render(<ParentExplanationPage groupId="169"/>);
 expect(screen.getByRole('heading',{name:'Các bệnh viêm phổi'})).toBeVisible();
 expect(screen.getByText('Cảnh báo từ fixture')).toBeVisible();
 fireEvent.click(screen.getByText('Chi tiết yếu tố ảnh hưởng đến dự đoán'));
 expect(screen.getByRole('tablist')).toBeVisible();expect(predictPublicParentCountV2).not.toHaveBeenCalled();
 expect(await screen.findByRole('link',{name:'Nguồn chung'})).toHaveAttribute('href','https://example.org/guide');
 expect(screen.getByRole('heading',{name:'Tài liệu liên quan đến yếu tố giải thích'})).toBeVisible();
 expect(screen.getByRole('heading',{name:'Tài liệu tham khảo chung về nhóm bệnh'})).toBeVisible();
 expect(screen.queryByText('Sai nhóm')).not.toBeInTheDocument();
 expect(screen.queryByText('URL không an toàn')).not.toBeInTheDocument();
 expect(document.querySelector('.modern-explanation-details .modern-shap-disclosure')).not.toBeNull();
 view.unmount();window.history.replaceState({},'','/');
});
it('resolves every copied Eureka main navigation section for an authorized Graduation Admin',()=>{
 const admin={id:1,username:'fixture',full_name:null,is_active:true,role:'admin',permissions:[]};
 const items=getMainNavItems(k=>k);expect(items.length).toBeGreaterThanOrEqual(14);
 for(const item of items)expect(resolveAdminSection(`?section=${item.id}`,admin)).toBe(item.id);
});
