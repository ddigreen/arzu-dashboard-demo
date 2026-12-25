import { useState } from 'react';
import type { ReportPhoto } from '../../shared/types';
import { api, errorText } from '../api';
import { shrinkImage } from '../images';
import { Icon } from './Icon';
import { Banner, Modal } from './ui';

const MAX_PHOTOS = 3;

/**
 * Photos of documents (an invoice, a delivery note) on a daily report. While the report can be edited,
 * the person adds them from the camera or the gallery; afterwards everyone who reads the report sees them.
 */
export function ReportPhotos({ photos, editable, ensureReport, onChanged }: {
  photos: ReportPhoto[];
  editable: boolean;
  /** Saves the draft if needed and returns the report id (null when there is no connection). */
  ensureReport?: () => Promise<string | null>;
  onChanged?: (photos: ReportPhoto[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<ReportPhoto | null>(null);
  if (!editable && !photos.length) return null;

  return (
    <section className="card photos" data-guide="report-documents">
      <div className="panel-head"><h2>Фото документа</h2>{editable && <span className="muted small">до {MAX_PHOTOS} фото, необязательно</span>}</div>
      <ul className="photo-grid">
        {photos.map((p, i) => (
          <li key={p.id}>
            <button type="button" onClick={() => setViewing(p)} aria-label={`Открыть фото ${i + 1}`}>
              <img src={`/api/photos/${p.id}`} alt={`Фото ${i + 1}`} loading="lazy" />
            </button>
          </li>
        ))}
        {editable && photos.length < MAX_PHOTOS && (
          <li>
            <label className={`photo-add${busy ? ' btn-disabled' : ''}`}>
              <Icon name="camera" /><span>{busy ? 'Загружаем…' : photos.length ? 'Ещё фото' : 'Снять фото'}</span>
              <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={async e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || !ensureReport) return;
                setBusy(true); setError(null);
                try {
                  const blob = await shrinkImage(file, 1600, { quality: 0.72 });
                  const id = await ensureReport();
                  if (!id) throw new Error('Нет связи с сервером. Фото можно добавить, когда появится интернет.');
                  const added = await api.upload<ReportPhoto>(`/reports/${id}/photos`, blob);
                  onChanged?.([...photos, added]);
                } catch (err) { setError(errorText(err)); }
                setBusy(false);
              }} />
            </label>
          </li>
        )}
      </ul>
      {editable && !photos.length && <p className="muted small">Накладная, журнал смены или акт. Можно снять камерой или выбрать из галереи.</p>}
      {error && <Banner tone="error">{error}</Banner>}
      {viewing && (
        <Modal title="Фото документа" onClose={() => setViewing(null)} full footer={editable ? (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={async () => {
            setBusy(true); setError(null);
            try {
              await api.del(`/photos/${viewing.id}`);
              onChanged?.(photos.filter(p => p.id !== viewing.id));
              setViewing(null);
            } catch (err) { setError(errorText(err)); }
            setBusy(false);
          }}><Icon name="trash" />Удалить фото</button>
        ) : undefined}>
          <div className="photo-view"><img src={`/api/photos/${viewing.id}`} alt="Фото документа" /></div>
        </Modal>
      )}
    </section>
  );
}
