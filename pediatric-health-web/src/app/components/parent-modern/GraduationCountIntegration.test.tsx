import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCountPrediction } from './useCountPrediction';
import { buildSnapshot, readSnapshot, saveSnapshot, SNAPSHOT_PREFIX, SNAPSHOT_TTL_MS } from './explanationSnapshot';
import { parentCountFixture } from '@/test/parentCountFixtures';
import { predictPublicParentCountV2 } from '@/lib/parentCountApi';
import { ParentResults } from './ParentResults';
import { ModernShapDetails } from './ModernShapDetails';
import ParentExplanationPage from './ParentExplanationPage';
import { useParentWeather } from './useParentWeather';
import { resolveParentProvince } from './parentLocation';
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
const originalGeolocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
afterEach(() => {
  if (originalGeolocation) Object.defineProperty(navigator, 'geolocation', originalGeolocation);
  else Reflect.deleteProperty(navigator, 'geolocation');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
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
 expect(screen.getByRole('button',{name:'Dạng thẻ'})).toHaveAttribute('aria-pressed','true');
 expect(screen.getByRole('link',{name:'Tạo kết quả mới'})).toHaveAttribute('href','/phu-huynh/du-bao#thong-tin');
 fireEvent.click(screen.getByRole('button',{name:'Biểu đồ'}));
 expect(screen.queryByRole('list',{name:/Đóng góp SHAP/})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Dạng thẻ'}));
 fireEvent.click(screen.getByRole('tab',{name:/Ảnh hưởng kết hợp/}));expect(screen.getByRole('tabpanel')).toHaveTextContent(result.explanation.factors.find(f=>f.direction==='MIXED')!.display_value);
 fireEvent.keyDown(screen.getByRole('tab',{name:/Ảnh hưởng kết hợp/}),{key:'Home'});expect(screen.getByRole('tab',{name:/Làm dự đoán tăng/})).toHaveAttribute('aria-selected','true');expect(JSON.stringify(result)).toBe(original);
});
it('shows signed, zero and mixed contributions without inventing a bar or refetching', () => {
 const result = parentCountFixture().results[0];
 const [up, down, zero, mixed] = result.explanation.factors;
 Object.assign(up, { direction: 'UP', contribution_log_expected_count: 0.5 });
 Object.assign(down, { direction: 'DOWN', contribution_log_expected_count: -1.25 });
 Object.assign(zero, { direction: 'NEUTRAL', contribution_log_expected_count: 0 });
 Object.assign(mixed, { direction: 'MIXED', contribution_log_expected_count: null });
 const fetcher = vi.fn();
 vi.stubGlobal('fetch', fetcher);
 render(<ModernShapDetails prediction={result} />);
 fireEvent.click(screen.getByText('Chi tiết yếu tố ảnh hưởng đến dự đoán'));
 const picker = screen.getByRole('group', { name: 'Cách hiển thị yếu tố' });
 expect(within(picker).getAllByRole('button').map(button => button.textContent)).toEqual(['Dạng thẻ', 'Biểu đồ']);
 expect(screen.queryByRole('button', { name: /Xuất giải thích|Export explanation/i })).toBeNull();
 expect(screen.getByRole('button', { name: 'Biểu đồ' })).toHaveAttribute('aria-pressed', 'true');
 const chart = screen.getByRole('list', { name: /Đóng góp SHAP/ });
 const point = (factor: typeof up) => within(chart).getByRole('button', { name: new RegExp(factor.display_name) });
 expect(within(chart).getAllByRole('button')).toEqual([point(down), point(up), point(zero)]);
 expect(point(zero)).toHaveAttribute('data-direction', 'neutral');
 expect(point(down)).toHaveTextContent('-1,25');
 expect(point(down).querySelector('.modern-contribution-value')).toHaveStyle({ left: '0%' });
 expect(point(up).querySelector('.modern-contribution-value')).toHaveStyle({ left: '70%' });
 expect(point(zero).querySelector('.modern-contribution-value')).toHaveStyle({ left: '50%' });
 fireEvent.focus(point(down));
 expect(screen.getByRole('tooltip')).toHaveTextContent(down.display_value);
 expect(screen.getByRole('tooltip')).toHaveTextContent('log số lượt khám kỳ vọng');
 fireEvent.keyDown(point(down), { key: 'Escape' });
 expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
 expect(screen.getByText(mixed.display_name)).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Dạng thẻ' }));
 expect(screen.queryByText(/Mức đóng góp mô tả cách mô hình dự đoán/)).toBeNull();
 expect(screen.queryByText(/Kết quả chỉ mang tính tham khảo, không phải chẩn đoán cá nhân/)).toBeNull();
 fireEvent.click(screen.getByRole('button', { name: 'Biểu đồ' }));
 expect(screen.getByRole('list', { name: /Đóng góp SHAP/ })).toBeVisible();
 expect(screen.queryByText(/Mức đóng góp mô tả cách mô hình dự đoán/)).toBeNull();
 expect(screen.queryByText(/Kết quả chỉ mang tính tham khảo, không phải chẩn đoán cá nhân/)).toBeNull();
 expect(document.querySelector('.modern-shap-note')).toBeNull();
 expect(fetcher).not.toHaveBeenCalled();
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
const gpsPoint = { latitude: 10.346, longitude: 107.0843 };
const gpsResponse = {
  lookupSource: 'coordinates', countryCode: 'VN', principalSubdivision: 'Thành phố Hồ Chí Minh',
  localityInfo: { informative: [{ name: 'Ba Ria - Vung Tau Province', isoCode: 'VN-43' }] },
};
const locations = [
  { code: '79', name: 'Hồ Chí Minh', latitude: 10.8, longitude: 106.6, is_active: true },
  { code: '77', name: 'Bà Rịa - Vũng Tàu', latitude: 10.5, longitude: 107.2, is_active: true },
  { code: '46', name: 'Huế', is_active: true },
];
const aliases = [{ province_code: '46', province_name: 'Huế', aliases: ['Thừa Thiên Huế', 'TT Hue'] }];

it('resolves English, Vietnamese and historic aliases without assigning a retained merger name to the old province', () => {
  expect(resolveParentProvince({ currentNames: ['Thua Thien-Hue'], historicalNames: [] }, locations, aliases).historicalProvince?.code).toBe('46');
  expect(resolveParentProvince({ currentNames: ['Thành phố Hồ Chí Minh'], historicalNames: [] }, locations, aliases).historicalProvince).toBeNull();
  expect(resolveParentProvince({ currentNames: ['Ho Chi Minh City'], historicalNames: ['Ba Ria - Vung Tau Province', 'Bà Rịa - Vũng Tàu'] }, locations, aliases).historicalProvince?.code).toBe('77');
});

function mockGeolocation(code?: number) {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: vi.fn((success, failure) => code
        ? failure({ code })
        : success({ coords: gpsPoint })),
    },
  });
}

it.each(['resolved', 'offline', 'timeout', 'foreign'] as const)('keeps actual GPS weather coordinates when reverse lookup is %s', async scenario => {
  mockGeolocation();
  vi.mocked(api.listAreaProvinces).mockResolvedValueOnce(locations);
  vi.mocked(predictPublicParentCountV2).mockResolvedValue(parentCountFixture());
  const fetcher = vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (url === '/api/areas/province-regions') return Response.json(aliases);
    const requestUrl = new URL(url);
    expect(requestUrl.searchParams.get('latitude')).toBe(String(gpsPoint.latitude));
    expect(requestUrl.searchParams.get('longitude')).toBe(String(gpsPoint.longitude));
    if (scenario === 'offline') throw new TypeError('Failed to fetch');
    if (scenario === 'timeout') return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    return Response.json(scenario === 'foreign' ? { ...gpsResponse, countryCode: 'KH' } : gpsResponse);
  });
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(useParentWeather, { wrapper: I18nProvider });
  await waitFor(() => expect(result.current.initialLoading).toBe(false));
  if (scenario === 'timeout') vi.useFakeTimers();
  act(() => result.current.requestLocation());
  expect(result.current.locationReady).toBe(true);
  if (scenario === 'timeout') {
    expect(result.current.resolvingProvince).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
    vi.useRealTimers();
  }
  await waitFor(() => expect(result.current.resolvingProvince).toBe(false));
  if (scenario === 'resolved') {
    expect(result.current.locationName).toBe('Thành phố Hồ Chí Minh');
    expect(result.current.gpsProvince?.historicalProvince?.code).toBe('77');
  } else expect(result.current.gpsProvince).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
  await act(() => result.current.run());
  expect(predictPublicParentCountV2).toHaveBeenCalledWith(expect.objectContaining(gpsPoint), expect.any(AbortSignal));
});

it('allows manual selection after GPS permission is denied', async () => {
  mockGeolocation(1);
  const { result } = renderHook(useParentWeather, { wrapper: I18nProvider });
  await waitFor(() => expect(result.current.initialLoading).toBe(false));
  act(() => result.current.requestLocation());
  expect(result.current.locationFailure).toBe('parent.location.permissionDenied');
  expect(result.current.locationReady).toBe(false);
  act(() => { result.current.chooseManual(); result.current.chooseProvince('HCM'); });
  expect(result.current.locationReady).toBe(true);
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
 fireEvent.click(screen.getByRole('button',{name:'Dạng thẻ'}));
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
