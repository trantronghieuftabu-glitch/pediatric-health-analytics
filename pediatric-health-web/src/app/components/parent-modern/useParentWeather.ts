import { useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as api from '@/lib/api';
import { fuzzyMatch } from '@/lib/disease';
import { matchParentCountKnowledge, type ParentCountRequest } from '@/lib/parentCountApi';
import { useCountPrediction } from './useCountPrediction';
import { hasValidCoordinates, type LocationMode } from './parentUiContext';
import { listParentProvinceAliases, resolveParentProvince, reverseParentLocation } from './parentLocation';

export function useParentWeather() {
  const { t, i18n } = useTranslation();
  const countController = useRef<{clear:()=>void;predict:(input:ParentCountRequest)=>Promise<void>} | null>(null);
  const [provinces, setProvinces] = useState<api.AreaOption[]>([]);
  const [provinceAliases, setProvinceAliases] = useState<Awaited<ReturnType<typeof listParentProvinceAliases>>>([]);
  const [provinceListUnavailable, setProvinceListUnavailable] = useState(false);
  const [knowledge, setKnowledge] = useState<api.DiseaseKnowledgeRow[]>([]);
  const [options, setOptions] = useState<api.WeatherAIOptions | null>(null);
  const [provinceCode, setProvinceCode] = useState('');
  const [provinceSearch, setProvinceSearch] = useState('');
  const [provinceOpen, setProvinceOpen] = useState(false);
  const [locationMode, setLocationMode] = useState<LocationMode>('manual');
  const [locationFailure, setLocationFailure] = useState<string | null>(null);
  const [geocodedProvince, setGeocodedProvince] = useState<Awaited<ReturnType<typeof reverseParentLocation>>>(null);
  const [resolvingProvince, setResolvingProvince] = useState(false);
  const [ageGroup, setAgeGroup] = useState('');
  const [gender, setGender] = useState('');
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const locationRequestId = useRef(0);
  const geocodingRequest = useRef<AbortController>();
  const locationModeRef = useRef(locationMode);
  const prediction = useCountPrediction(JSON.stringify([ageGroup,gender,locationMode,provinceCode,coords?.latitude,coords?.longitude]),setLoading);
  countController.current = prediction;

  useLayoutEffect(() => { locationModeRef.current = locationMode; }, [locationMode]);

  useEffect(() => () => {
    locationRequestId.current += 1;
    geocodingRequest.current?.abort();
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
    const aliasRequest = new AbortController();
    setInitialLoading(true);
    setError(null);
    void listParentProvinceAliases(aliasRequest.signal).then(rows => {
      if (alive && Array.isArray(rows)) setProvinceAliases(rows);
    }).catch(() => { /* Province names are still usable if aliases cannot be loaded. */ });
    Promise.all([
      api.listAreaProvinces().catch(() => null),
      api.getPublicWeatherAIOptions(),
      api.getPublicDiseaseKnowledge().catch(() => [] as api.DiseaseKnowledgeRow[]),
    ])
      .then(([provinceRows, optionRows, knowledgeRows]) => {
        if (!alive) return;
        setProvinceListUnavailable(provinceRows === null);
        if (provinceRows) setProvinces(provinceRows);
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
      aliasRequest.abort();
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

  const gpsProvince = useMemo(() => geocodedProvince
    ? resolveParentProvince(geocodedProvince, provinces, provinceAliases) : null,
  [geocodedProvince, provinces, provinceAliases]);
  const locationName = locationMode === 'gps' ? gpsProvince?.name : selectedProvince?.name;

  const requestLocation = useCallback(() => {
    const requestId = ++locationRequestId.current;
    const isCurrent = () => requestId === locationRequestId.current && locationModeRef.current === 'gps';
    geocodingRequest.current?.abort();
    clearResults();
    setCoords(null);
    setGeocodedProvince(null);
    setResolvingProvince(false);
    locationModeRef.current = 'gps';
    setLocationMode('gps');
    setLocationFailure(null);
    if (!navigator.geolocation) {
      setLocating(false);
      setLocationFailure('parent.location.unavailable');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isCurrent()) return;
        setLocating(false);
        const nextCoords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        if (!hasValidCoordinates(nextCoords)) {
          setLocationFailure('parent.location.unavailable');
          return;
        }
        setCoords(nextCoords);
        setResolvingProvince(true);
        const lookup = new AbortController();
        geocodingRequest.current = lookup;
        const timeout = window.setTimeout(() => lookup.abort(), 6000);
        void reverseParentLocation(nextCoords, i18n.resolvedLanguage === 'en' ? 'en' : 'vi', lookup.signal)
          .then(place => { if (isCurrent()) setGeocodedProvince(place); })
          .catch(() => { /* Weather prediction remains available with GPS coordinates. */ })
          .finally(() => {
            window.clearTimeout(timeout);
            if (isCurrent()) setResolvingProvince(false);
          });
      },
      (failure) => {
        if (!isCurrent()) return;
        setLocationFailure(failure.code === 1 ? 'parent.location.permissionDenied' : 'parent.location.unavailable');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 600000 },
    );
  }, [clearResults, i18n]);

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
      age_group: ageGroup, gender,
      latitude: weatherLatitude, longitude: weatherLongitude, timezone: 'Asia/Ho_Chi_Minh',
    });
  }, [ageGroup, gender, coords, locationMode, locating, provinceCode, selectedProvince, t]);

  const chooseManual = () => {
    locationRequestId.current++;
    geocodingRequest.current?.abort();
    locationModeRef.current = 'manual';
    setLocationMode('manual');
    setLocating(false);
    setResolvingProvince(false);
    clearResults();
  };
  const chooseProvince = (code:string) => { locationRequestId.current++;clearResults();setProvinceCode(code);setProvinceOpen(false);setProvinceSearch(''); };
  const resultRows = (prediction.response?.results ?? []).map(result => {
    const item = matchParentCountKnowledge(result,knowledge)?.knowledge;
    const lines = (value?:string|null) => (value??'').split(/\n|;|•/).map(s=>s.trim()).filter(Boolean);
    return { ...result, knowledge: {symptoms:lines(item?.symptoms),prevention:lines(item?.prevention),warning:item?.warning_signs??'Chưa có dữ liệu dấu hiệu cần đi khám cho nhóm bệnh này.',source:item?.source??'Chưa có thông tin nguồn hướng dẫn.'} };
  });
  const locationReady = locationMode==='gps' ? !locating&&hasValidCoordinates(coords) : !!provinceCode&&hasValidCoordinates(selectedProvince);
  return {t,provinces,options,ageGroup,setAgeGroup,gender,setGender,coords,locationMode,locating,locationFailure,
    gpsProvince,locationName,resolvingProvince,provinceListUnavailable,
    provinceCode,provinceSearch,setProvinceSearch,provinceOpen,setProvinceOpen,selectedProvince,filteredProvinces,requestLocation,chooseManual,chooseProvince,
    clearResults,run,retryBootstrap:()=>setBootstrapAttempt(v=>v+1),loading,initialLoading,error:error??prediction.error,locationReady,resultRows,resultRequestId:prediction.generation,
    response:prediction.response,weatherPlaceholder:'—',aiResult:prediction.response,
    explanationContext:{ageGroup,gender,location:locationName??t('parent.location.gpsName'),anchorDate:prediction.response?.anchor_date??'',temperature:null,humidity:null}};
}
export type ParentWeatherController=ReturnType<typeof useParentWeather>;
export type CountViewRow=ParentWeatherController['resultRows'][number];
