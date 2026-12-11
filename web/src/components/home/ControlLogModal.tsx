import { useEffect, useState } from 'react';
import { Modal } from '../ui';
import type { HomeControlLogView } from '../../types';

const OUTCOME_LABELS: Record<string, { text: string; cls: string }> = {
  confirmed: { text: 'HA 回读确认', cls: 'pin' },
  accepted: { text: '已发送待回读', cls: 'pending' },
  uncertain: { text: '状态未确认', cls: 'pending' },
  rejected: { text: '执行失败', cls: 'l3' },
};

export function ControlLogModal({
  onClose,
  fetchLogs,
}: {
  onClose: () => void;
  fetchLogs: (limit?: number) => Promise<HomeControlLogView[]>;
}) {
  const [logs, setLogs] = useState<HomeControlLogView[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetchLogs(80).then((items) => {
      setLogs(items);
      setLoading(false);
    });
  }, [fetchLogs]);

  return (
    <Modal title="最近家居操作记录" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        保留最近 200 条控制记录，区分已发送、HA 回读确认与失败状态。
      </p>
      {loading ? (
        <p className="muted">加载中…</p>
      ) : logs.length === 0 ? (
        <p className="muted">还没有控制操作记录。</p>
      ) : (
        <div className="home-log-list">
          {logs.map((log) => {
            const badge = OUTCOME_LABELS[log.outcome] ?? { text: log.status, cls: '' };
            return (
              <div className="home-log-item" key={log.id}>
                <div className="home-log-top">
                  <div>
                    <strong>{log.entityName}</strong>
                    <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>
                      {log.action} · {log.memberName || '成员'} · {log.via}
                    </span>
                  </div>
                  <span className={`home-badge ${badge.cls}`}>{badge.text}</span>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {new Date(log.createdAt).toLocaleString('zh-CN')} · {log.entityId}
                  {Object.keys(log.params).length > 0 ? ` · ${JSON.stringify(log.params)}` : ''}
                </div>
                {log.error ? <div style={{ color: 'var(--danger)', fontSize: 12 }}>{log.error}</div> : null}
              </div>
            );
          })}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="btn-ghost" onClick={onClose}>关闭</button>
      </div>
    </Modal>
  );
}
