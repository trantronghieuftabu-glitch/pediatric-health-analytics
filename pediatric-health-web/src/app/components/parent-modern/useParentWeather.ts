import { useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '@/lib/api';
import { fuzzyMatch } from '@/lib/disease';
import { matchParentCountKnowledge, type ParentCountRequest } from '@/lib/parentCountApi';
import { useCountPrediction } from './useCountPrediction';
import { hasValidCoordinates, type LocationMode } from './parentUiContext';
export function useParentWeather() {
  const { t } = useTranslation();
  const countController = useRef<{clear:()=>void;predict:(input:ParentCountRequest)=>Promise<void>} | null>(null);
  const [provinces, setProvinces] = useState<api.AreaOption[]>([]);
  const [knowledge, setKnowledge] = useState<api.DiseaseKnowledgeRow[]>([]);
  const [options, setOptions] = useState<api.WeatherAIOptions | null>(null);
  const [provinceCode, setProvinceCode] = useState('');
  const [provinceSearch, setProvinceSearch] = useState('');
  const [provinceOpen, setProvinceOpen] = useState(false);
  const [locationMode, setLocationMode] = useState<LocationMode>('manual');
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [ageGroup, setAgeGroup] = useState('');
  const [gender, setGender] = useState('');
  const [topK, setTopK] = useState(5);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const locationRequestId = useRef(0);
  const locationModeRef = useRef(locationMode);
  const prediction = useCountPrediction(JSON.stringify([ageGroup,gender,topK,locationMode,provinceCode,coords?.latitude,coords?.longitude]),setLoading);
  countController.current = prediction;

  useLayoutEffect(() => { locationModeRef.current = locationMode; }, [locationMode]);

  useEffect(() => () => {
    locationRequestId.current += 1;
  }, []);

  const clearResults = useCallback(() => {
    countController.current?.clear();
    setLoading(false);
    setError(null);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previousTheme = root.dataset.theme;
    const hadDarkClass = root.classList.contains('dark');

    root.classList.remove('dark');
    root.dataset.theme = 'parent';

    return () => {
      if (hadDarkClass) root.classList.add('dark');
      else root.classList.remove('dark');

      if (previousTheme) root.dataset.theme = previousTheme;
      else delete root.dataset.theme;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setInitialLoading(true);
    setError(null);
    Promise.all([
      api.listAreaProvinces(),
      api.getPublicWeatherAIOptions(),
      api.getPublicDiseaseKnowledge().catch(() => [] as api.DiseaseKnowledgeRow[]),
    ])
      .then(([provinceRows, optionRows, knowledgeRows]) => {
        if (!alive) return;
        setProvinces(provinceRows);
        setOptions(optionRows);
        setKnowledge(knowledgeRows);
        setAgeGroup(optionRows.age_groups?.[0] ?? '');
        setGender(optionRows.genders?.includes('Nam') ? 'Nam' : optionRows.genders?.[0] ?? '');
      })
      .catch((e) => { if (alive) setError(api.weatherAIErrorMessage(e)); })
      .finally(() => {
        if (alive) setInitialLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [bootstrapAttempt]);

  const activeProvinceCode = locationMode === 'manual' ? provinceCode : '';

  const selectedProvince = useMemo(
    () => provinces.find((item) => item.code === activeProvinceCode) ?? null,
    [provinces, activeProvinceCode],
  );

  const filteredProvinces = useMemo(() => {
    const q = provinceSearch.trim();
    if (!q) return provinces;
    return provinces.filter((item) => fuzzyMatch(item.name, q));
  }, [provinces, provinceSearch]);

  const requestLocation = useCallback(() => {
    const requestId = ++locationRequestId.current;
    clearResults();
    setCoords(null);
    locationModeRef.current = 'gps';
    setLocationMode('gps');
    setLocationMessage(null);
    if (!navigator.geolocation) {
      setLocating(false);
      setError(t('parent.error.geolocationUnsupported'));
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (requestId !== locationRequestId.current || locationModeRef.current !== 'gps') return;
        clearResults();
        const nextCoords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        setCoords(nextCoords);
        setLocationMessage(
          t('parent.location.coordsOnly', {
              latitude: nextCoords.latitude.toFixed(4),
              longitude: nextCoords.longitude.toFixed(4),
          }),
        );
        setLocating(false);
      },
      () => {
        if (requestId !== locationRequestId.current || locationModeRef.current !== 'gps') return;
        clearResults();
        setCoords(null);
        setLocationMessage(t('parent.location.deniedMessage'));
        setError(t('parent.error.locationDenied'));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 600000 },
    );
  }, [clearResults, t]);

  const run = useCallback(async () => {
    if (locationMode === 'gps' && locating) return;
    if (!ageGroup || !gender) {
      setError(t('parent.error.missingChildInfo'));
      return;
    }

    if (locationMode === 'manual' && !provinceCode) {
      setError(t('parent.error.missingProvince'));
      return;
    }
    if (locationMode === 'gps' && !coords) {
      setError(t('parent.error.missingGps'));
      return;
    }

    countController.current?.clear();
    setError(null);
    const weatherLatitude =
      locationMode === 'gps'
        ? coords?.latitude
        : typeof selectedProvince?.latitude === 'number'
          ? selectedProvince.latitude
          : undefined;
    const weatherLongitude =
      locationMode === 'gps'
        ? coords?.longitude
        : typeof selectedProvince?.longitude === 'number'
          ? selectedProvince.longitude
          : undefined;

    if (weatherLatitude === undefined || weatherLongitude === undefined) {
      setLoading(false);
      setError(
        locationMode === 'manual'
          ? t('parent.error.provinceNoCoords')
          : t('parent.error.noRealtimeCoords'),
      );
      return;
    }

    return countController.current?.predict({
      age_group: ageGroup, gender, top_k: topK,
      latitude: weatherLatitude, longitude: weatherLongitude, timezone: 'Asia/Ho_Chi_Minh',
    });
  }, [ageGroup, gender, topK, coords, locationMode, locating, provinceCode, selectedProvince, t]);

  const chooseManual = () => { locationRequestId.current++; locationModeRef.current='manual';setLocationMode('manual');setLocating(false);clearResults(); };
  const chooseProvince = (code:string) => { locationRequestId.current++;clearResults();setProvinceCode(code);setProvinceOpen(false);setProvinceSearch(''); };
  const resultRows = (prediction.response?.results ?? []).map(result => {
    const item = matchParentCountKnowledge(result,knowledge)?.knowledge;
    const lines = (value?:string|null) => (value??'').split(/\n|;|•/).map(s=>s.trim()).filter(Boolean);
    return { ...result, knowledge: {symptoms:lines(item?.symptoms),prevention:lines(item?.prevention),warning:item?.warning_signs??'Chưa có dữ liệu dấu hiệu cần đi khám cho nhóm bệnh này.',source:item?.source??'Chưa có thông tin nguồn hướng dẫn.'} };
  });
  const locationReady = locationMode==='gps' ? !locating&&hasValidCoordinates(coords) : !!provinceCode&&hasValidCoordinates(selectedProvince);
  return {t,provinces,options,ageGroup,setAgeGroup,gender,setGender,topK,setTopK,coords,locationMode,locating,locationMessage,
    provinceCode,provinceSearch,setProvinceSearch,provinceOpen,setProvinceOpen,selectedProvince,filteredProvinces,requestLocation,chooseManual,chooseProvince,
    clearResults,run,retryBootstrap:()=>setBootstrapAttempt(v=>v+1),loading,initialLoading,error:error??prediction.error,locationReady,resultRows,resultRequestId:prediction.generation,
    response:prediction.response,weatherPlaceholder:'—',aiResult:prediction.response,
    explanationContext:{ageGroup,gender,location:selectedProvince?.name??'Vị trí định vị',anchorDate:prediction.response?.anchor_date??'',temperature:null,humidity:null}};
}
export type ParentWeatherController=ReturnType<typeof useParentWeather>;
export type CountViewRow=ParentWeatherController['resultRows'][number];
