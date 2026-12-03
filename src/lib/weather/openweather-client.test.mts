import assert from "node:assert/strict";
import test from "node:test";

import { fetchCurrentWeather, parseCurrentWeather, WeatherFetchError } from "./openweather-client.ts";

const API_KEY = "test-secret-key-123";

/** OpenWeather 2.5 current weather の形（値は例）。 */
const SAMPLE_RESPONSE = {
  coord: { lon: 139.77, lat: 35.68 },
  weather: [{ id: 500, main: "Rain", description: "light rain", icon: "10d" }],
  main: { temp: 11.84, feels_like: 11.1, pressure: 1012, humidity: 82.4 },
  wind: { speed: 3.6, deg: 40 },
  clouds: { all: 75 },
  rain: { "1h": 0.42 },
  dt: 1796461200,
  name: "Tokyo",
};

function fakeFetch(response: () => Response | Promise<Response>) {
  const urls: URL[] = [];
  const fetchImpl = async (input: string) => {
    urls.push(new URL(input));
    return response();
  };
  return { urls, fetchImpl };
}

test("parseCurrentWeather keeps dt, condition, temperature, humidity, wind, clouds and rain", () => {
  assert.deepEqual(parseCurrentWeather(SAMPLE_RESPONSE), {
    dt: new Date(1796461200 * 1_000).toISOString(),
    weatherId: 500,
    weatherMain: "Rain",
    weatherDescription: "light rain",
    tempC: 11.84,
    humidityPct: 82,
    windSpeedMps: 3.6,
    cloudsPct: 75,
    rain1hMm: 0.42,
  });
  const dry = parseCurrentWeather({ ...SAMPLE_RESPONSE, rain: undefined });
  assert.equal(dry.rain1hMm, null, "no rain field means not reported, kept as null");
  assert.throws(() => parseCurrentWeather({ ...SAMPLE_RESPONSE, dt: undefined }), WeatherFetchError);
});

test("only 2-decimal coordinates are sent, with metric units", async () => {
  const fake = fakeFetch(() => Response.json(SAMPLE_RESPONSE));
  await fetchCurrentWeather({ latRounded: 35.681236, lonRounded: 139.767125, apiKey: API_KEY }, { fetchImpl: fake.fetchImpl });
  const url = fake.urls[0];
  assert.equal(url.origin + url.pathname, "https://api.openweathermap.org/data/2.5/weather");
  assert.equal(url.searchParams.get("lat"), "35.68");
  assert.equal(url.searchParams.get("lon"), "139.77");
  assert.equal(url.searchParams.get("units"), "metric");
  assert.ok(!url.toString().includes("681236") && !url.toString().includes("767125"), "exact coordinates are never sent");
});

test("failures become typed codes without the API key, URL or coordinates", async () => {
  const cases: [() => Response | Promise<Response>, string][] = [
    [() => new Response("{}", { status: 401 }), "http_401"],
    [() => new Response("{}", { status: 429 }), "http_429"],
    [() => new Response("not json", { status: 200 }), "invalid_response"],
    [() => { throw new TypeError(`fetch failed for appid=${API_KEY}&lat=35.68`); }, "network_error"],
    [() => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }); }, "timeout"],
  ];
  for (const [response, code] of cases) {
    await assert.rejects(
      fetchCurrentWeather({ latRounded: 35.68, lonRounded: 139.77, apiKey: API_KEY }, { fetchImpl: fakeFetch(response).fetchImpl }),
      (cause: unknown) => {
        assert.ok(cause instanceof WeatherFetchError);
        assert.equal(cause.code, code);
        for (const secret of [API_KEY, "35.68", "139.77", "openweathermap"]) {
          assert.ok(!cause.message.includes(secret), `message must not contain ${secret}`);
        }
        return true;
      },
    );
  }
});

test("a missing API key fails without calling the API", async () => {
  const fake = fakeFetch(() => Response.json(SAMPLE_RESPONSE));
  await assert.rejects(
    fetchCurrentWeather({ latRounded: 35.68, lonRounded: 139.77, apiKey: "  " }, { fetchImpl: fake.fetchImpl }),
    (cause: unknown) => cause instanceof WeatherFetchError && cause.code === "missing_api_key",
  );
  assert.equal(fake.urls.length, 0);
});
