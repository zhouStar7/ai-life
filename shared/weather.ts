export type WeatherSettings = { configured: boolean; apiHost: string; provider: 'qweather' | 'open-meteo' | 'custom' };
export type WeatherDraft = { city: string; apiHost: string; apiKey: string; clear?: boolean };

// Temperatures in °C, precipitation in mm, wind in km/h and humidity in %.
type Conditions = {
  condition: string;
  precipitation: number | null;
  windSpeed: number | null;
  humidity: number | null;
};
export type Forecast = {
  current?: Conditions & { temperature: number; feelsLike: number | null };
  daily: (Conditions & { date: string; high: number; low: number })[];
};
export type WeatherReport = Forecast & {
  weatherOn: boolean;
  weatherSource: string;
  weatherLabel: string;
  weatherUpdatedAt: string;
  error?: string;
};
