import { useState } from 'react';
import type { WeatherDraft, WeatherReport } from '../../../shared/weather';
import { api, errorDetail } from '../api/client';
import { useStore } from '../store';
import { Field } from './ui';

function measure(value: number | null, unit: string) {
  return value === null ? '—' : value + unit;
}

function ForecastView({ report, city }: { report: WeatherReport; city: string }) {
  const { current, daily } = report;
  if (!report.weatherOn) return <p className="model-detail" data-tone="error" role="alert">{report.error}</p>;
  return <section className="weather-forecast" aria-label="天气查询结果">
    <strong>{city} · {report.weatherLabel} · {report.weatherSource}</strong>
    {current && <p className="model-detail">
      体感 {measure(current.feelsLike, '°C')}　湿度 {measure(current.humidity, '%')}　降水 {measure(current.precipitation, ' mm')}　风速 {measure(current.windSpeed, ' km/h')}
    </p>}
    <div className="weather-days">{daily.map(day => <div key={day.date}>
      <span>{day.date.slice(5)} · {day.condition}</span>
      <strong>{day.low}° ～ {day.high}°</strong>
      <span>降水 {measure(day.precipitation, ' mm')}</span>
      <span>风速 {measure(day.windSpeed, ' km/h')}</span>
      <span>湿度 {measure(day.humidity, '%')}</span>
    </div>)}</div>
  </section>;
}

export function WeatherSettings({ canEdit }: { canEdit: boolean }) {
  const store = useStore();
  const saved = store.weatherSettings;
  const [draft, setDraft] = useState<Partial<WeatherDraft>>({});
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<WeatherReport>();
  const [message, setMessage] = useState('');
  const city = draft.city ?? store.weatherCity;
  const apiHost = draft.apiHost ?? saved.apiHost;
  const input = { city: city.trim(), apiHost: apiHost.trim(), apiKey: draft.apiKey?.trim() ?? '', clear: draft.clear };
  const dirty = input.city !== store.weatherCity || input.apiHost !== saved.apiHost || !!input.apiKey || !!input.clear;
  const available = store.source === 'api' && !store.saving && !busy;
  const provider = saved.configured ? '和风天气' : saved.provider === 'custom' ? '自定义天气接口' : 'Open-Meteo';

  function update(change: Partial<WeatherDraft>) {
    setDraft(current => ({ ...current, ...change }));
    setReport(undefined);
    setMessage('');
  }

  async function query(preview: boolean) {
    setBusy(true);
    setMessage('');
    setReport(undefined);
    try {
      const result = preview
        ? await api<WeatherReport>('/api/weather/check', { method: 'POST', body: JSON.stringify(input) })
        : await store.refreshWeather(input.city);
      setReport(result);
      if (result?.weatherOn && preview) setMessage('试查成功，未更改已保存的天气。');
    } catch (error) {
      setMessage(errorDetail(error));
    } finally { setBusy(false); }
  }

  return <article className="card model-connection weather-settings" aria-labelledby="weather-heading">
    <header className="model-header">
      <div>
        <h2 id="weather-heading">天气</h2>
        <p className="model-detail">{store.weatherCity ? store.weatherCity + ' · ' : ''}{store.weatherOn && store.weatherCity ? store.weatherLabel : '天气未知'}
          {store.weatherSource && ' · ' + store.weatherSource}
          {store.weatherUpdatedAt && ' · 上次更新 ' + new Date(store.weatherUpdatedAt).toLocaleString('zh-CN')}</p>
      </div>
      <span className="model-tag" data-tone="success">{provider}</span>
    </header>
    <form onSubmit={async event => {
      event.preventDefault();
      if (!dirty || !canEdit || !available) return;
      setBusy(true);
      try {
        if (await store.setWeather(input)) {
          setDraft({});
          setReport(undefined);
          setMessage('设置已保存。' + (input.city ? '点击「更新天气」获取最新预报。' : ''));
        }
      } finally { setBusy(false); }
    }}>
      <fieldset className="model-form" disabled={!available}>
        <div className="weather-fields">
          <Field label="天气城市">
            <input value={city} maxLength={100} placeholder="输入城市，如哈尔滨、三亚" onChange={e => update({ city: e.target.value })} />
          </Field>
          {canEdit && <>
            <Field label="和风天气 API Host">
              <input autoComplete="off" spellCheck={false} value={apiHost} placeholder="专属地址，如 xxx.re.qweatherapi.com"
                onChange={e => update({ apiHost: e.target.value, apiKey: '', clear: false })} />
            </Field>
            <Field label="和风天气 API Key">
              <input type="password" autoComplete="off" value={draft.apiKey ?? ''}
                placeholder={saved.configured && apiHost === saved.apiHost ? '已保存，留空保持不变' : '仅保存在本机服务'}
                onChange={e => update({ apiKey: e.target.value, clear: false })} />
            </Field>
          </>}
        </div>
        <p className="model-detail">{canEdit ? <>未配置和风天气时使用{saved.provider === 'custom' ? '自定义天气接口' : ' Open-Meteo'}。测试查询可查看实时天气与七日预报，结果缓存 30 分钟。</> : '可更新天气城市。仅家庭所有者可更改天气服务。'}</p>
        <div className="model-footer">
          <p role="status" className="model-result">{busy ? '正在处理…' : message || (draft.clear ? '保存后清空和风天气配置，切回 Open-Meteo。' : dirty && canEdit ? '当前修改尚未保存。' : '仅在查询时获取天气。')}</p>
          {canEdit && <>
            {saved.configured && <button type="button" className="btn-text" onClick={() => update(draft.clear ? { apiHost: saved.apiHost, clear: false } : { apiHost: '', apiKey: '', clear: true })}>{draft.clear ? '撤销清空' : '清空和风配置'}</button>}
            <button type="button" className="btn-ghost" disabled={!input.city} onClick={() => void query(true)}>测试查询</button>
          </>}
          {dirty && canEdit ? <button className="btn" type="submit">保存天气设置</button> :
            <button type="button" className="btn" disabled={!input.city} onClick={() => void query(false)}>更新天气</button>}
        </div>
      </fieldset>
    </form>
    {report && <ForecastView report={report} city={input.city} />}
  </article>;
}
