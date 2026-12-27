import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  WEATHER_CACHE_TTL_MS,
  WEATHER_FAILURE_TTL_MS,
  clearWeatherCache,
  getCityWeather,
  weatherKindLabel,
  wmoCodeToWeatherKind,
  type WeatherKind,
} from "@/lib/server/weather";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("weather helper", () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  it("maps WMO weather codes to cozy weather kinds", () => {
    expect(wmoCodeToWeatherKind(0)).toBe("clear");
    expect(wmoCodeToWeatherKind(1)).toBe("partly_cloudy");
    expect(wmoCodeToWeatherKind(2)).toBe("partly_cloudy");
    expect(wmoCodeToWeatherKind(3)).toBe("cloudy");
    expect(wmoCodeToWeatherKind(45)).toBe("fog");
    expect(wmoCodeToWeatherKind(48)).toBe("fog");
    expect(wmoCodeToWeatherKind(51)).toBe("rain");
    expect(wmoCodeToWeatherKind(61)).toBe("rain");
    expect(wmoCodeToWeatherKind(66)).toBe("rain");
    expect(wmoCodeToWeatherKind(80)).toBe("rain");
    expect(wmoCodeToWeatherKind(71)).toBe("snow");
    expect(wmoCodeToWeatherKind(77)).toBe("snow");
    expect(wmoCodeToWeatherKind(86)).toBe("snow");
    expect(wmoCodeToWeatherKind(95)).toBe("storm");
    expect(wmoCodeToWeatherKind(99)).toBe("storm");
    expect(wmoCodeToWeatherKind(Number.NaN)).toBe("cloudy");
    expect(wmoCodeToWeatherKind(404)).toBe("cloudy");
  });

  it("returns human labels for every weather kind", () => {
    const kinds: WeatherKind[] = [
      "clear",
      "partly_cloudy",
      "cloudy",
      "rain",
      "snow",
      "storm",
      "fog",
    ];
    for (const kind of kinds) {
      expect(weatherKindLabel(kind).length).toBeGreaterThan(0);
    }
  });

  it("skips network lookups for generic or invalid city labels", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    for (const invalid of ["Home", "  home  ", "", "a", "TBD", "unknown", "12345", null, undefined]) {
      expect(await getCityWeather(invalid, { fetchImpl: fetchMock })).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches geocoding + forecast, normalizes -0, and caches for 30 minutes", async () => {
    const signals: Array<AbortSignal | null | undefined> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      signals.push(init?.signal);
      const url = String(input);
      if (url.includes("geocoding-api.open-meteo.com")) {
        return jsonResponse({
          results: [{ name: "Toronto", latitude: 43.65, longitude: -79.38, country: "Canada" }],
        });
      }
      return jsonResponse({
        current: { temperature_2m: -0.2, weather_code: 71 },
      });
    });

    const t0 = 1_700_000_000_000;
    const first = await getCityWeather("  Toronto ", { fetchImpl: fetchMock, now: t0 });
    expect(first).toEqual({
      cityLabel: "Toronto",
      kind: "snow",
      tempC: 0,
      label: "Snow",
      fetchedAt: new Date(t0).toISOString(),
    });
    expect(Object.is(first?.tempC, 0)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);

    const cached = await getCityWeather("toronto", {
      fetchImpl: fetchMock,
      now: t0 + WEATHER_CACHE_TTL_MS - 1000,
    });
    expect(cached).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const refreshed = await getCityWeather("Toronto", {
      fetchImpl: fetchMock,
      now: t0 + WEATHER_CACHE_TTL_MS + 1,
    });
    expect(refreshed?.fetchedAt).toBe(new Date(t0 + WEATHER_CACHE_TTL_MS + 1).toISOString());
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("uses region hints after a comma to disambiguate geocoding matches", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("geocoding-api.open-meteo.com")) {
        return jsonResponse({
          results: [
            { name: "London", latitude: 51.5, longitude: -0.12, country: "United Kingdom", country_code: "GB" },
            { name: "London", latitude: 42.98, longitude: -81.24, admin1: "Ontario", country: "Canada", country_code: "CA" },
          ],
        });
      }
      return jsonResponse({ current: { temperature_2m: 18.6, weather_code: 1 } });
    });

    const weather = await getCityWeather("London, Canada", { fetchImpl: fetchMock, now: 1_700_000_000_000 });
    expect(weather?.kind).toBe("partly_cloudy");
    expect(weather?.tempC).toBe(19);
    expect(requestedUrls[1]).toContain("latitude=42.98");
    expect(requestedUrls[1]).toContain("longitude=-81.24");
  });

  it("returns null gracefully and caches failures for WEATHER_FAILURE_TTL_MS", async () => {
    const t0 = 1_700_000_000_000;
    const failingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("network down");
    });
    expect(WEATHER_FAILURE_TTL_MS).toBe(5 * 60 * 1000);
    expect(await getCityWeather("Tokyo", { fetchImpl: failingFetch, now: t0 })).toBeNull();
    expect(failingFetch).toHaveBeenCalledTimes(1);

    // Within 5 minutes, null result is served from negative cache without re-fetching.
    expect(
      await getCityWeather("tokyo", {
        fetchImpl: failingFetch,
        now: t0 + WEATHER_FAILURE_TTL_MS - 1000,
      }),
    ).toBeNull();
    expect(failingFetch).toHaveBeenCalledTimes(1);

    // After 5 minutes, retry runs and caches the healthy lookup.
    const badStatusFetch = vi.fn<typeof fetch>(async () => jsonResponse({}, 503));
    expect(
      await getCityWeather("Tokyo", {
        fetchImpl: badStatusFetch,
        now: t0 + WEATHER_FAILURE_TTL_MS + 1,
      }),
    ).toBeNull();
    expect(badStatusFetch).toHaveBeenCalledTimes(1);

    const emptyGeoFetch = vi.fn<typeof fetch>(async () => jsonResponse({ results: [] }));
    expect(
      await getCityWeather("Kyoto", { fetchImpl: emptyGeoFetch, now: t0 }),
    ).toBeNull();
    expect(
      await getCityWeather("Kyoto", {
        fetchImpl: emptyGeoFetch,
        now: t0 + WEATHER_FAILURE_TTL_MS - 1,
      }),
    ).toBeNull();
    expect(emptyGeoFetch).toHaveBeenCalledTimes(1);

    const missingCodeFetch = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes("geocoding-api.open-meteo.com")) {
        return jsonResponse({ results: [{ latitude: 35.68, longitude: 139.69 }] });
      }
      return jsonResponse({ current: { temperature_2m: 22 } });
    });
    expect(await getCityWeather("Osaka", { fetchImpl: missingCodeFetch, now: t0 })).toBeNull();

    const healthyFetch = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes("geocoding-api.open-meteo.com")) {
        return jsonResponse({ results: [{ latitude: 35.68, longitude: 139.69 }] });
      }
      return jsonResponse({ current: { temperature_2m: 21.3, weather_code: 0 } });
    });
    const ok = await getCityWeather("Tokyo", {
      fetchImpl: healthyFetch,
      now: t0 + WEATHER_FAILURE_TTL_MS * 2 + 10,
    });
    expect(ok).toEqual({
      cityLabel: "Tokyo",
      kind: "clear",
      tempC: 21,
      label: "Clear",
      fetchedAt: new Date(t0 + WEATHER_FAILURE_TTL_MS * 2 + 10).toISOString(),
    });
  });
});
