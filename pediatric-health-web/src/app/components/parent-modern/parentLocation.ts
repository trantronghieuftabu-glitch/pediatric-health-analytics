import { request, type AreaOption } from '@/lib/api';

type Coordinates = { latitude: number; longitude: number };
type ProvinceAlias = { province_code: string; province_name: string; aliases: string[] };
type GeocoderPlace = { name?: string; isoName?: string; isoCode?: string; adminLevel?: number };
type GeocodedProvince = { currentNames: string[]; historicalNames: string[] };

// Resolution 202/2025/QH15. A merged province's retained name does not prove
// that the point was inside the province of the same name in the 63-province catalogue.
const mergedProvinceNames = new Set([
  'tuyen quang', 'lao cai', 'thai nguyen', 'phu tho', 'bac ninh', 'hung yen',
  'hai phong', 'ninh binh', 'quang tri', 'da nang', 'quang ngai', 'gia lai',
  'khanh hoa', 'lam dong', 'dak lak', 'ho chi minh', 'dong nai', 'tay ninh',
  'can tho', 'vinh long', 'dong thap', 'ca mau', 'an giang',
]);

function provinceKey(label: string) {
  return label.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd')
    .replace(/\(former\)\s*$/, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(?:thanh pho|thu do|tinh|tp|t|city of|province of)\s+/, '')
    .replace(/\s+(?:city|province)$/, '');
}

export function listParentProvinceAliases(signal: AbortSignal) {
  return request<ProvinceAlias[]>('/api/areas/province-regions', { signal, skipAuth: true });
}

export async function reverseParentLocation(
  point: Coordinates, language: 'vi' | 'en', signal: AbortSignal,
): Promise<GeocodedProvince | null> {
  const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
  url.search = new URLSearchParams({
    latitude: String(point.latitude), longitude: String(point.longitude), localityLanguage: language,
  }).toString();
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) return null;
  const data = await response.json();
  if (data?.countryCode !== 'VN' || data.lookupSource !== 'coordinates') return null;

  const administrative: GeocoderPlace[] = Array.isArray(data.localityInfo?.administrative)
    ? data.localityInfo.administrative : [];
  const informative: GeocoderPlace[] = Array.isArray(data.localityInfo?.informative)
    ? data.localityInfo.informative : [];
  const names = (values: unknown[]) => values.flatMap(value =>
    typeof value === 'string' && value.trim() ? [value.trim()] : []);
  const currentNames = names([
    data.principalSubdivision,
    ...administrative.filter(place => place?.adminLevel === 4).flatMap(place => [place.name, place.isoName]),
  ]);
  // The service can return former provinces separately from the current boundary.
  // Do not match city, locality or other lower-level place names to province names.
  const historicalNames = names(informative
    .filter(place => /^VN-[A-Z0-9]+$/i.test(place?.isoCode ?? '') || /\(former\)\s*$/i.test(place?.name ?? ''))
    .flatMap(place => [place.name, place.isoName]));
  return currentNames.length ? { currentNames, historicalNames } : null;
}

export function resolveParentProvince(
  place: GeocodedProvince, provinces: readonly AreaOption[], aliases: readonly ProvinceAlias[],
) {
  function matches(names: string[]) {
    const keys = new Set(names.map(provinceKey).filter(Boolean));
    return provinces.filter(province => {
      const labels = aliases.find(row => row.province_code === province.code);
      return [province.name, ...(labels?.aliases ?? [])].some(label => keys.has(provinceKey(label)));
    });
  }

  const historical = matches(place.historicalNames);
  const current = matches(place.currentNames);
  const isMerged = [...place.currentNames, ...current.map(province => province.name)]
    .some(name => mergedProvinceNames.has(provinceKey(name)));
  const match = historical.length === 1 ? historical[0]
    : !place.historicalNames.length && !isMerged && current.length === 1 ? current[0] : null;
  return { name: place.currentNames[0], historicalProvince: match };
}
