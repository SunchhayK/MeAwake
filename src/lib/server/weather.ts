/**
 * Safe cached live weather fetcher backed by Open-Meteo's free public APIs.
 * Never throws: returns null on generic/invalid cities, timeouts, or network errors.
 */

export type WeatherKind =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "rain"
  | "snow"
  | "storm"
  | "fog";

export interface CityWeather {
  cityLabel: string;
  kind: WeatherKind;
  tempC: number | null;
  label: string;
  fetchedAt: string;
}

export interface WeatherFetchOptions {
  fetchImpl?: typeof fetch;
  now?: number;
  timeoutMs?: number;
  ttlMs?: number;
  failureTtlMs?: number;
  bypassCache?: boolean;
}

export const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;
export const WEATHER_FAILURE_TTL_MS = 5 * 60 * 1000;
export const WEATHER_FETCH_TIMEOUT_MS = 2500;

const MAX_CACHE_ENTRIES = 200;
const GEOCODE_ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_ENDPOINT = "https://api.open-meteo.com/v1/forecast";

const GENERIC_CITY_LABELS = new Set([
  "home",
  "away",
  "here",
  "there",
  "local",
  "unknown",
  "tbd",
  "n/a",
  "na",
  "none",
  "somewhere",
  "anywhere",
  "secret",
  "trip",
  "vacation",
  "hotel",
  "house",
  "apartment",
  "bedroom",
  "room",
  "city",
  "town",
]);

const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: "Clear",
  partly_cloudy: "Partly cloudy",
  cloudy: "Cloudy",
  rain: "Rain",
  snow: "Snow",
  storm: "Storm",
  fog: "Fog",
};

interface CacheEntry {
  value: CityWeather | null;
  expiresAt: number;
}

interface GeocodingResult {
  name?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  admin1?: unknown;
  country?: unknown;
  country_code?: unknown;
}

const weatherCache = new Map<string, CacheEntry>();
const inFlightWeather = new Map<string, Promise<CityWeather | null>>();
let weatherCacheVersion = 1;

export function getWeatherCacheVersion(): number {
  return weatherCacheVersion;
}

/** Maps Open-Meteo WMO weather interpretation codes to a cozy weather kind. */
export function wmoCodeToWeatherKind(code: number): WeatherKind {
  if (!Number.isFinite(code)) return "cloudy";
  const rounded = Math.trunc(code);
  if (rounded === 0) return "clear";
  if (rounded === 1 || rounded === 2) return "partly_cloudy";
  if (rounded === 3) return "cloudy";
  if (rounded === 45 || rounded === 48) return "fog";
  if ((rounded >= 51 && rounded <= 67) || (rounded >= 80 && rounded <= 82)) return "rain";
  if ((rounded >= 71 && rounded <= 77) || rounded === 85 || rounded === 86) return "snow";
  if (rounded >= 95 && rounded <= 99) return "storm";
  return "cloudy";
}

export function weatherKindLabel(kind: WeatherKind): string {
  return WEATHER_LABELS[kind];
}

export function normalizeCityKey(cityLabel: string): string {
  return cityLabel.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isLookupableCity(cityLabel: string): boolean {
  const normalized = normalizeCityKey(cityLabel);
  if (normalized.length < 2 || normalized.length > 80) return false;
  if (GENERIC_CITY_LABELS.has(normalized)) return false;
  if (!/\p{L}/u.test(normalized)) return false;
  const primarySegment = normalized.split(",")[0]?.trim() ?? "";
  if (primarySegment.length < 2 || GENERIC_CITY_LABELS.has(primarySegment)) return false;
  return true;
}

export function clearWeatherCache(): void {
  weatherCache.clear();
  inFlightWeather.clear();
  weatherCacheVersion += 1;
}

function pruneCache(now: number): void {
  for (const [key, entry] of weatherCache) {
    if (entry.expiresAt <= now) weatherCache.delete(key);
  }
  if (weatherCache.size > MAX_CACHE_ENTRIES) {
    const excess = weatherCache.size - MAX_CACHE_ENTRIES;
    let removed = 0;
    for (const key of weatherCache.keys()) {
      weatherCache.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function isValidCoordinate(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lon === "number" &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180
  );
}

function pickGeocodingResult(
  results: GeocodingResult[],
  regionHint: string,
): { latitude: number; longitude: number } | null {
  const valid = results.filter((item) => isValidCoordinate(item.latitude, item.longitude));
  if (valid.length === 0) return null;

  let chosen = valid[0]!;
  if (regionHint.length > 0) {
    const lowerHint = regionHint.toLowerCase();
    const matched = valid.find((item) => {
      const code = typeof item.country_code === "string" ? item.country_code.toLowerCase() : "";
      const country = typeof item.country === "string" ? item.country.toLowerCase() : "";
      const admin1 = typeof item.admin1 === "string" ? item.admin1.toLowerCase() : "";
      return (
        (code.length > 0 && code === lowerHint) ||
        (country.length > 0 && (country.includes(lowerHint) || lowerHint.includes(country))) ||
        (admin1.length > 0 && (admin1.includes(lowerHint) || lowerHint.includes(admin1)))
      );
    });
    if (matched) chosen = matched;
  }

  return {
    latitude: chosen.latitude as number,
    longitude: chosen.longitude as number,
  };
}

function normalizeTempC(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const rounded = Math.round(raw);
  return rounded === 0 ? 0 : rounded;
}

function cacheFailure(cacheKey: string, now: number, failureTtlMs: number): null {
  if (failureTtlMs > 0) {
    pruneCache(now);
    const prev = weatherCache.get(cacheKey);
    weatherCache.set(cacheKey, { value: null, expiresAt: now + failureTtlMs });
    if (!prev || prev.value !== null) weatherCacheVersion += 1;
  }
  return null;
}

/**
 * Non-blocking stale-while-revalidate weather lookup for hot room reads.
 * Always returns in <0.01ms without waiting on Open-Meteo; if missing or stale,
 * kicks off a single deduplicated background refresh and invokes `onFresh` when
 * new weather arrives.
 */
export function getCachedCityWeather(
  cityLabel: string | null | undefined,
  opts: {
    now?: number;
    timeoutMs?: number;
    onFresh?: (weather: CityWeather | null) => void;
  } = {},
): CityWeather | null {
  if (typeof cityLabel !== "string") return null;
  const trimmed = cityLabel.trim().replace(/\s+/g, " ");
  if (!isLookupableCity(trimmed)) return null;

  const now = opts.now ?? Date.now();
  const cacheKey = normalizeCityKey(trimmed);
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  // Trigger a non-blocking deduplicated background refresh deferred off the hot path (skip in tests).
  if (
    process.env.NODE_ENV !== "test" &&
    !process.env.VITEST &&
    typeof globalThis.fetch === "function" &&
    !inFlightWeather.has(cacheKey)
  ) {
    const prevValue = cached?.value ?? null;
    const triggerRefresh = () => {
      if (inFlightWeather.has(cacheKey)) return;
      void getCityWeather(trimmed, {
        timeoutMs: opts.timeoutMs ?? WEATHER_FETCH_TIMEOUT_MS,
        bypassCache: true,
      })
        .then((fresh) => {
          if (fresh && (!prevValue || prevValue.kind !== fresh.kind || prevValue.tempC !== fresh.tempC)) {
            opts.onFresh?.(fresh);
          }
        })
        .catch(() => undefined);
    };
    if (typeof setImmediate === "function") setImmediate(triggerRefresh);
    else setTimeout(triggerRefresh, 0);
  }

  return cached?.value ?? null;
}

/**
 * Fetches current weather for a city label using Open-Meteo with a 2.5s timeout,
 * 30-minute success TTL cache, and 5-minute negative TTL cache on failures.
 */
export async function getCityWeather(
  cityLabel: string | null | undefined,
  opts: WeatherFetchOptions = {},
): Promise<CityWeather | null> {
  if (typeof cityLabel !== "string") return null;
  const trimmed = cityLabel.trim().replace(/\s+/g, " ");
  if (!isLookupableCity(trimmed)) return null;

  const now = opts.now ?? Date.now();
  const ttlMs = opts.ttlMs ?? WEATHER_CACHE_TTL_MS;
  const failureTtlMs = opts.failureTtlMs ?? WEATHER_FAILURE_TTL_MS;
  const timeoutMs = opts.timeoutMs ?? WEATHER_FETCH_TIMEOUT_MS;
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const cacheKey = normalizeCityKey(trimmed);

  if (!opts.bypassCache) {
    const cached = weatherCache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > now) return cached.value;
      weatherCache.delete(cacheKey);
    }
  }

  if (typeof fetchFn !== "function") return null;

  const canDedupe = !opts.fetchImpl && !opts.bypassCache;
  if (canDedupe) {
    const pending = inFlightWeather.get(cacheKey);
    if (pending) return pending;
  }

  const segments = trimmed.split(",");
  const searchName = segments[0]?.trim() ?? trimmed;
  const regionHint = segments.slice(1).join(" ").trim();

  const work = (async (): Promise<CityWeather | null> => {
    try {
      const geocodeUrl = `${GEOCODE_ENDPOINT}?name=${encodeURIComponent(searchName)}&count=5&language=en&format=json`;
      const geoResponse = await fetchFn(geocodeUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: "application/json" },
      });
      if (!geoResponse.ok) return cacheFailure(cacheKey, now, failureTtlMs);

      const geoJson = (await geoResponse.json()) as { results?: unknown };
      if (!Array.isArray(geoJson?.results) || geoJson.results.length === 0) {
        return cacheFailure(cacheKey, now, failureTtlMs);
      }

      const coords = pickGeocodingResult(geoJson.results as GeocodingResult[], regionHint);
      if (!coords) return cacheFailure(cacheKey, now, failureTtlMs);

      const forecastUrl =
        `${FORECAST_ENDPOINT}?latitude=${encodeURIComponent(String(coords.latitude))}` +
        `&longitude=${encodeURIComponent(String(coords.longitude))}` +
        `&current=temperature_2m,weather_code&temperature_unit=celsius&timezone=auto`;

      const forecastResponse = await fetchFn(forecastUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: "application/json" },
      });
      if (!forecastResponse.ok) return cacheFailure(cacheKey, now, failureTtlMs);

      const forecastJson = (await forecastResponse.json()) as {
        current?: { temperature_2m?: unknown; weather_code?: unknown };
      };
      const weatherCode = forecastJson?.current?.weather_code;
      if (typeof weatherCode !== "number" || !Number.isFinite(weatherCode)) {
        return cacheFailure(cacheKey, now, failureTtlMs);
      }

      const kind = wmoCodeToWeatherKind(weatherCode);
      const weather: CityWeather = {
        cityLabel: trimmed,
        kind,
        tempC: normalizeTempC(forecastJson.current?.temperature_2m),
        label: weatherKindLabel(kind),
        fetchedAt: new Date(now).toISOString(),
      };

      pruneCache(now);
      weatherCache.set(cacheKey, { value: weather, expiresAt: now + ttlMs });
      weatherCacheVersion += 1;
      return weather;
    } catch {
      return cacheFailure(cacheKey, now, failureTtlMs);
    } finally {
      inFlightWeather.delete(cacheKey);
    }
  })();

  if (!opts.fetchImpl) {
    inFlightWeather.set(cacheKey, work);
  }
  return work;
}
