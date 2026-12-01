import type { ReactNode } from 'react';
import { Modal } from './ui';
import './arrangement-sheet.css';

/** The arrangement flow uses the shared modal's focus trap, dismissal and save handling. */
export function ArrangementSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="arrangement-sheet"><Modal title={title} onClose={onClose}>{children}</Modal></div>;
}
