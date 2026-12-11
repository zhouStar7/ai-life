import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../ui';
import type { HomeEntityView, PreferenceSafety, PreferenceVisibility } from '../../types';

interface EntityManagerModalProps {
  onClose: () => void;
  fetchCatalog: () => Promise<{ entities: HomeEntityView[] } | null>;
  onSavePreference: (
    entityId: string,
    patch: Partial<{
      pinned: boolean;
      visibility: PreferenceVisibility;
      customName: string;
      voiceAliases: string[];
      customRoom: string;
      safetyLevel: PreferenceSafety;
    }>,
  ) => Promise<boolean>;
}

export function EntityManagerModal({ onClose, fetchCatalog, onSavePreference }: EntityManagerModalProps) {
  const [entities, setEntities] = useState<HomeEntityView[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('全部');
  const [drafts, setDrafts] = useState<Record<string, { customName: string; customRoom: string; voiceAliases: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const data = await fetchCatalog();
    if (data) {
      setEntities(data.entities);
      const nextDrafts: Record<string, { customName: string; customRoom: string; voiceAliases: string }> = {};
      for (const e of data.entities) {
        nextDrafts[e.id] = {
          customName: e.name !== e.originalName ? e.name : '',
          customRoom: e.room,
          voiceAliases: e.voiceAliases.join('，'),
        };
      }
      setDrafts(nextDrafts);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const domains = useMemo(() => ['全部', ...new Set(entities.map((e) => e.domain).filter(Boolean))], [entities]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entities.filter((e) => {
      if (domainFilter !== '全部' && e.domain !== domainFilter) return false;
      if (!q) return true;
      return e.name.toLowerCase().includes(q)
        || e.originalName.toLowerCase().includes(q)
        || e.id.toLowerCase().includes(q)
        || e.room.toLowerCase().includes(q);
    });
  }, [entities, query, domainFilter]);

  const saveRow = async (entity: HomeEntityView, patch: Parameters<EntityManagerModalProps['onSavePreference']>[1]) => {
    setSavingId(entity.id);
    try {
      const ok = await onSavePreference(entity.id, patch);
      if (ok) {
        setEntities((current) => current.map((row) => (
          row.id === entity.id
            ? {
              ...row,
              pinned: patch.pinned ?? row.pinned,
              visibility: patch.visibility ?? row.visibility,
              safetyLevel: patch.safetyLevel ?? row.safetyLevel,
              name: patch.customName !== undefined ? (patch.customName || row.originalName) : row.name,
              room: patch.customRoom !== undefined ? (patch.customRoom || row.room) : row.room,
              voiceAliases: patch.voiceAliases ?? row.voiceAliases,
            }
            : row
        )));
      }
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Modal title="实体治理与语音别名管理" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        管理 Home Assistant 全量实体显隐、房间覆写、防误触保护（L3）及小米音箱语音别名。配置会在重新同步后保留。
      </p>
      <div className="home-search-group" style={{ marginTop: 8 }}>
        <input
          type="search"
          className="home-search-input"
          placeholder="搜索实体名 / entity_id / 房间…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="select" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)} aria-label="按域筛选">
          {domains.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      {loading ? (
        <p className="muted" style={{ marginTop: 14 }}>正在加载全量实体…</p>
      ) : filtered.length === 0 ? (
        <p className="muted" style={{ marginTop: 14 }}>没有匹配的实体。</p>
      ) : (
        <div className="home-catalog-list">
          {filtered.map((entity) => {
            const draft = drafts[entity.id] ?? { customName: '', customRoom: entity.room, voiceAliases: '' };
            const isSaving = savingId === entity.id;
            return (
              <div className="home-catalog-row" key={entity.id}>
                <div className="home-catalog-row-top">
                  <div>
                    <strong>{entity.name}</strong>
                    <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>
                      {entity.id} · {entity.kind}{entity.isPrimary ? '' : ' · 附属实体'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={entity.pinned ? 'pill active' : 'pill'}
                    disabled={isSaving}
                    onClick={() => void saveRow(entity, { pinned: !entity.pinned })}
                  >
                    {entity.pinned ? '已置顶' : '置顶'}
                  </button>
                </div>
                <div className="home-catalog-controls">
                  <select
                    aria-label={`${entity.id} 显隐`}
                    value={entity.visibility}
                    disabled={isSaving}
                    onChange={(e) => void saveRow(entity, { visibility: e.target.value as PreferenceVisibility })}
                  >
                    <option value="auto">显隐：自动</option>
                    <option value="show">强制显示</option>
                    <option value="hide">隐藏</option>
                  </select>
                  <select
                    aria-label={`${entity.id} 安全级别`}
                    value={entity.safetyLevel}
                    disabled={isSaving}
                    onChange={(e) => void saveRow(entity, { safetyLevel: e.target.value as PreferenceSafety })}
                  >
                    <option value="auto">安全：默认</option>
                    <option value="instant">一键直触 (L1)</option>
                    <option value="confirm">预览确认 (L2)</option>
                    <option value="protected">防误触保护 (L3)</option>
                  </select>
                  <input
                    type="text"
                    placeholder="自定义名称"
                    value={draft.customName}
                    onChange={(e) => setDrafts((d) => ({ ...d, [entity.id]: { ...draft, customName: e.target.value } }))}
                  />
                  <input
                    type="text"
                    placeholder="房间名"
                    style={{ width: 92 }}
                    value={draft.customRoom}
                    onChange={(e) => setDrafts((d) => ({ ...d, [entity.id]: { ...draft, customRoom: e.target.value } }))}
                  />
                  <input
                    type="text"
                    placeholder="语音别名（逗号分隔）"
                    value={draft.voiceAliases}
                    onChange={(e) => setDrafts((d) => ({ ...d, [entity.id]: { ...draft, voiceAliases: e.target.value } }))}
                  />
                  <button
                    type="button"
                    className="home-quick-btn"
                    disabled={isSaving}
                    onClick={() => void saveRow(entity, {
                      customName: draft.customName.trim(),
                      customRoom: draft.customRoom.trim(),
                      voiceAliases: draft.voiceAliases.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                    })}
                  >
                    {isSaving ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" onClick={onClose}>完成</button>
      </div>
    </Modal>
  );
}
