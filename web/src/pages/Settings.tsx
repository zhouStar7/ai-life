import { useSearchParams } from 'react-router-dom';
import { all, labels, useModules } from '../modules';
import { Updates } from '../components/Updates';
import './settings.css';
import { WardrobeProfileSettings } from '../components/WardrobeProfileSettings';
import { useState } from 'react';
import { useStore } from '../store';
import { SPEND_TAGS, type Budgets } from '../types';
import { Field } from '../components/ui';
import { ModelSettings } from '../components/ModelCheck';
import { PackingCache } from '../components/PackingCache';
import { VoiceSettings } from '../components/VoiceSettings';
import { WeatherSettings } from '../components/WeatherSettings';
import { api, errorDetail } from '../api/client';
import { useAuth } from '../auth';
import { yuan } from '../format';
import { followBrowser, selectTheme, useAppearance } from '../theme';
import { THEMES } from '../../../shared/theme';


const categories = { general:'通用', appearance:'外观', model:'模型', modules:'功能模块', updates:'系统更新' };
export function SettingsPage() {
  const store = useStore();
  const { session } = useAuth();
  const canConfigure = Boolean(session.member?.isOwner || session.demo);

  const m = useModules();
  const [params,setParams] = useSearchParams();
  const requested = params.get('category') ?? '';
  const category = Object.hasOwn(categories,requested) ? requested : 'general';
  const [budgetEdits, setBudgetEdits] = useState<Partial<Budgets>>({});
  const draft = { ...store.budgets, ...budgetEdits };
  const [testDevice, setTestDevice] = useState('');
  const [homeDraft, setHomeDraft] = useState<{ baseUrl?: string; token: string }>({ token: '' });
  const moduleSum = SPEND_TAGS.reduce((sum, tag) => sum + (Number(draft[tag]) || 0), 0);

  function setNumber(key: keyof Budgets, value: string) {
    setBudgetEdits((current) => ({ ...current, [key]: Math.max(0, Number(value) || 0) }));
  }

  return (
    <div className="settings">
      <header className="page-head">
        <h1 className="display">设置</h1>
      </header>

      <div className="settings-layout" data-detail={category === requested}>
        <nav className="settings-nav card" aria-label="设置分类">
          {Object.entries(categories).map(([key,name]) => <button key={key} type="button"
            aria-current={category === key ? 'page' : undefined} onClick={()=>setParams({category:key})}>
            {name}<span aria-hidden="true">›</span></button>)}
        </nav>
        <div className="settings-detail">
          <button className="btn-ghost settings-back" onClick={()=>setParams({})}>‹ 全部设置</button>
          {category === 'general' && <>
            <AccountSettings />
            <WardrobeProfileSettings enabled={m.wardrobe} />
            <WeatherSettings canEdit={canConfigure} />
            {m.travel && <PackingCache />}
            {m.spending && (
      <article className="card">
        <h2>月预算</h2>
        <p className="muted">支出统计和各模块预算条会读这里的数字。</p>
        <form onSubmit={async (event) => { event.preventDefault(); if (await store.setBudgets(draft)) setBudgetEdits({}); }} style={{ marginTop: 12 }}>
          <div className="form-grid">
            <Field label="月预算总额"><input type="number" step="0.01" min={0} value={draft.total} onChange={(event) => setNumber('total', event.target.value)} /></Field>
            {SPEND_TAGS.map((tag) => (
              <Field key={tag} label={`${tag}模块预算`}>
                <input type="number" step="0.01" min={0} value={draft[tag]} onChange={(event) => setNumber(tag, event.target.value)} />
              </Field>
            ))}
          </div>
          {Math.round(100 * moduleSum) !== Math.round(100 * draft.total) ? <p className="note" style={{ marginTop: 12 }}>四个模块合计 {yuan(moduleSum)}，月预算是 {yuan(draft.total)}。</p> : null}
          <div className="modal-actions">
            <button type="submit" disabled={store.saving} className="btn" data-testid="save-budget">保存预算</button>
          </div>
        </form>
      </article>
            )}
            {m.home && canConfigure && (
      <article className="card">
        <h2>数据接入</h2>
        {m.spending && <div className="toggle-row"><span>账单导入</span><span className="chip">CSV / 截图</span></div>}
        <div className="toggle-row"><span>智能家居</span><span className="chip">{store.home.connected ? '已连接' : '未连接'}</span></div>
        <p className="muted">同步读取设备清单。选择测试设备后可预览动作。令牌保存在本机服务中。</p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (await store.setHome({ baseUrl: homeDraft.baseUrl ?? store.home.baseUrl, token: homeDraft.token })) setHomeDraft({ token: '' });
          }}
          style={{ marginTop: 12 }}
        >
          <div className="form-grid">
            <Field label="Home Assistant 地址" wide>
              <input value={homeDraft.baseUrl ?? store.home.baseUrl} onChange={(event) => setHomeDraft({ ...homeDraft, baseUrl: event.target.value })} />
            </Field>
            <Field label="长期令牌" wide>
              <input type="password" autoComplete="off" placeholder={store.home.configured ? '已保存，留空则不改' : '只保存在服务端'} value={homeDraft.token} onChange={(event) => setHomeDraft({ ...homeDraft, token: event.target.value })} />
            </Field>
          </div>
          <div className="modal-actions">
            <button type="submit" disabled={store.saving} className="btn">保存家居</button>
            <button type="button" className="btn-ghost" onClick={() => { void store.syncHome(); }}>同步并检查连接</button>
          </div>
        </form>
        {store.home.connected && <div className="row-actions"><label>测试设备 <select value={testDevice} onChange={(e) => setTestDevice(e.target.value)}>
          <option value="">选择设备</option>{store.devices.map((d) => <option key={d.id} value={d.id} disabled={d.offline}>{d.name}（{d.id}）{d.offline ? ' · 离线' : ''}</option>)}
        </select></label><button className="btn-ghost" disabled={!store.devices.some((d) => d.id === testDevice && !d.offline) || store.saving} onClick={() => store.toggleDevice(testDevice)}>预览测试动作</button></div>}
      </article>
            )}
            {m.full && <VoiceSettings />}
          </>}
          {category === 'appearance' && <ThemeSettings />}
          {category === 'model' && <ModelSettings canEdit={canConfigure} />}
          {category === 'modules' && <section className="card">
            <h2>功能模块</h2>
            <p className="muted">仅影响我的账号，其他设备会同步。关闭后保留历史记录。</p>
            {labels.map((label,i) => <label className="module-option" key={label}>
              {label}<input type="checkbox" role="switch" checked={Boolean(m.mask & (1 << i))}
                disabled={m.busy} onChange={()=>void m.save(m.mask ^ (1 << i))} />
            </label>)}
            <div className="modal-actions"><button className="btn-ghost" disabled={m.busy || m.full} onClick={()=>void m.save(all)}>恢复默认</button></div>
            <p role="status">{m.error || (m.busy ? '正在保存…' : !m.mask ? '全部已关闭，可随时从设置重新开启。' : '')}</p>
          </section>}
          {category === 'updates' && <Updates owner={!!session.member?.isOwner && !session.demo} />}
        </div>
      </div>
    </div>
  );
}

function ThemeSettings() {
  const { value, selected } = useAppearance();
  return (
    <section className="card appearance" aria-labelledby="theme-heading">
      <label className="module-option theme-follow">
        <span>跟随浏览器深浅设置</span>
        <input type="checkbox" role="switch" checked={value.followSystem}
          aria-describedby="theme-help" onChange={event => followBrowser(event.target.checked)} />
      </label>
      <p id="theme-help" className="muted">系统浅色时使用下方选中的浅色主题，系统深色时自动切换为「暗夜微光」</p>
      <h2 id="theme-heading">外观主题</h2>
      <div className="theme-options">
        {THEMES.map(({ id, name }) => (
          <button key={id} type="button" className="theme-option" aria-pressed={selected === id}
            onClick={() => selectTheme(id)}>
            <span aria-hidden="true" className="theme-preview" data-theme={id}>
              <span><i /></span>
            </span>
            <span className="theme-option-label">{name}{selected === id && <b aria-hidden="true">✓</b>}</span>
            <small className="muted">{id === 'obsidian' ? '深色' : '浅色'}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

const blankMember = { username: '', name: '', password: '' };

function AccountSettings() {
  const { session, offlineAccount, logout } = useAuth();
  const account = session?.member;
  const [draft, setDraft] = useState(blankMember);
  const [result, setResult] = useState<{ text: string; error: boolean }>();
  const [saving, setSaving] = useState(false);

  if (!account && !offlineAccount) return null;

  async function addMember() {
    if (saving) return;
    setSaving(true);
    setResult(undefined);
    try {
      await api('/api/auth/members', { method: 'POST', body: JSON.stringify(draft) });
      setDraft(blankMember);
      setResult({ text: '成员已添加，可以用新账号登录。', error: false });
    } catch (error) {
      setResult({ text: errorDetail(error), error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="card account-settings">
      <div className="account-summary">
        <div>
          <h2>我的账号</h2>
          <p className="muted">{account ? `${account.name}（${account.username}）` : '离线账号'}</p>
        </div>
        <button type="button" className="btn-ghost" onClick={() => void logout()}>退出登录</button>
      </div>
      {account?.isOwner && (
        <form onSubmit={(event) => { event.preventDefault(); void addMember(); }}>
          <h3>添加家庭成员</h3>
          <p className="muted">成员各自管理衣橱、饮食、行程和账单。家居设备和模型连接由家庭共用。</p>
          <fieldset className="form-grid member-fields" disabled={saving}>
            <Field label="用户名"><input autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={2} maxLength={32} value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} /></Field>
            <Field label="显示名"><input autoComplete="off" required maxLength={20} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="密码"><input type="password" autoComplete="new-password" required minLength={6} maxLength={72} value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} /></Field>
          </fieldset>
          {result && <p className="note" role={result.error ? 'alert' : 'status'}>{result.text}</p>}
          <div className="modal-actions"><button type="submit" className="btn" disabled={saving}>{saving ? '正在添加…' : '添加成员'}</button></div>
        </form>
      )}
    </article>
  );
}
