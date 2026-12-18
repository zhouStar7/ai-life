import { createHash } from 'node:crypto';
import type { Profile } from '@prisma/client';
import type { Forecast, WeatherReport, WeatherSettings } from '../../../shared/weather.js';
import { isLocalDate } from '../localDate.js';

type WeatherProfile = Pick<Profile, 'weatherApiHost' | 'weatherApiKey' | 'weatherProvider'>;
type Credentials = { host: string; key: string };
export function weatherHost(value: string) {
  const host = value.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$/.test(host) ? host : '';
}

export function weatherCredentials(profile: WeatherProfile): Credentials | undefined {
  if (profile.weatherProvider === 'open-meteo-only') return;
  const saved = Boolean(profile.weatherApiHost || profile.weatherApiKey);
  const host = weatherHost(saved ? profile.weatherApiHost : process.env.QWEATHER_API_HOST ?? '');
  const key = (saved ? profile.weatherApiKey : process.env.QWEATHER_API_KEY)?.trim();
  if (host && key) return { host, key };
}

export function weatherSettings(profile: WeatherProfile): WeatherSettings {
  const credentials = weatherCredentials(profile);
  return {
    configured: !!credentials, apiHost: credentials?.host ?? '',
    provider: credentials ? 'qweather' : profile.weatherProvider !== 'open-meteo-only' && process.env.WEATHER_URL ? 'custom' : 'open-meteo',
  };
}

function condition(code: number) {
  if (code === 0) return '晴';
  if ([1, 2, 3].includes(code)) return '多云';
  if ([45, 48].includes(code)) return '雾';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '雪';
  if ([95, 96, 99].includes(code)) return '雷雨';
  if (code >= 51 && code <= 82) return '雨';
  return '';
}

function numeric(value: unknown) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function required(value: unknown) {
  const result = numeric(value);
  if (result === null) throw new Error('missing');
  return result;
}

class WeatherError extends Error {}
async function request(url: URL, key?: string) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: key ? { 'X-QW-Api-Key': key } : {},
  });
  if ([401, 403].includes(response.status)) throw new WeatherError('请核对天气接口地址、密钥和访问权限');
  if (!response.ok) throw new Error('weather');
  const data = await response.json();
  if (key && String(data.code) !== '200') throw new WeatherError('和风天气查询失败，请检查城市、密钥或额度');
  return data;
}

async function qweather(city: string, { host, key }: Credentials): Promise<Forecast> {
  const get = (path: string, location: string) => {
    const url = new URL('https://' + host + path);
    url.searchParams.set('location', location);
    return request(url, key);
  };
  const description = (value: unknown) => typeof value === 'string' && !value.includes(key) ? value : '';
  const location = (await get('/geo/v2/city/lookup', city)).location?.[0]?.id;
  if (typeof location !== 'string' || !location || location.includes(key)) throw new WeatherError('未找到城市，请检查城市名称');
  const [{ now }, { daily }] = await Promise.all([get('/v7/weather/now', location), get('/v7/weather/7d', location)]);
  if (!Array.isArray(daily) || !daily.length) throw new Error('forecast');
  return {
    current: {
      temperature: required(now.temp), feelsLike: numeric(now.feelsLike), condition: description(now.text),
      precipitation: numeric(now.precip), windSpeed: numeric(now.windSpeed), humidity: numeric(now.humidity),
    },
    daily: daily.slice(0, 7).map(day => {
      if (!isLocalDate(day.fxDate)) throw new Error('date');
      return {
        date: day.fxDate, high: required(day.tempMax), low: required(day.tempMin), condition: description(day.textDay),
        precipitation: numeric(day.precip), windSpeed: numeric(day.windSpeedDay), humidity: numeric(day.humidity),
      };
    }),
  };
}

async function openMeteo(city: string): Promise<Forecast> {
  const geo = new URL('https://geocoding-api.open-meteo.com/v1/search');
  geo.search = new URLSearchParams({ name: city, language: 'zh', count: '1' }).toString();
  const point = (await request(geo)).results?.[0];
  if (!point) throw new WeatherError('未找到城市，请尝试城市全名或英文名');
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(required(point.latitude)), longitude: String(required(point.longitude)), timezone: 'auto', forecast_days: '7',
    current: 'temperature_2m,weather_code,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum,wind_speed_10m_max,relative_humidity_2m_mean',
  }).toString();
  const { current, daily } = await request(url);
  if (!Array.isArray(daily?.time) || !daily.time.length) throw new Error('forecast');
  return {
    current: {
      temperature: required(current.temperature_2m), condition: condition(current.weather_code),
      feelsLike: numeric(current.apparent_temperature), humidity: numeric(current.relative_humidity_2m),
      precipitation: numeric(current.precipitation), windSpeed: numeric(current.wind_speed_10m),
    },
    daily: daily.time.slice(0, 7).map((date: string, i: number) => {
      if (!isLocalDate(date)) throw new Error('date');
      return {
        date, high: required(daily.temperature_2m_max[i]), low: required(daily.temperature_2m_min[i]),
        condition: condition(daily.weather_code?.[i]), precipitation: numeric(daily.precipitation_sum?.[i]),
        windSpeed: numeric(daily.wind_speed_10m_max?.[i]), humidity: numeric(daily.relative_humidity_2m_mean?.[i]),
      };
    }),
  };
}

const cache = new Map<string, WeatherReport>();
export async function readWeather(customUrl?: string, city = '', credentials?: Credentials, refresh = false): Promise<WeatherReport> {
  const weatherSource = credentials ? '和风天气' : customUrl ? '自定义天气接口' : 'Open-Meteo';
  const id = createHash('sha256').update(JSON.stringify([city, customUrl, credentials])).digest('hex');
  const previous = cache.get(id);
  if (!refresh && previous && Date.now() - Date.parse(previous.weatherUpdatedAt) < 30 * 60_000) return previous;
  try {
    let forecast: Forecast = { daily: [] };
    let weatherLabel: string;
    if (!credentials && customUrl) {
      const url = new URL(customUrl);
      if (city) url.searchParams.set('city', city);
      weatherLabel = (await request(url)).label?.trim();
    } else {
      forecast = await (credentials ? qweather(city, credentials) : openMeteo(city));
      const now = forecast.current!;
      weatherLabel = `${now.temperature}°C ${now.condition}`.trim();
    }
    if (!weatherLabel) throw new Error('weather');
    const result = { ...forecast, weatherOn: true, weatherLabel, weatherSource, weatherUpdatedAt: new Date().toISOString() };
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(id, result);
    return result;
  } catch (error) {
    return {
      weatherOn: false, weatherLabel: '天气未知', weatherSource, weatherUpdatedAt: '', daily: [],
      error: error instanceof WeatherError ? error.message : '天气查询失败，请检查网络与天气服务后重试',
    };
  }
}
