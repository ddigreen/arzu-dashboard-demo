import type { HistoryEvent } from '../../shared/types';

const time = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function History({ events }: { events: HistoryEvent[] }) {
  return (
    <details className="card history">
      <summary>История ({events.length})</summary>
      <ol>
        {events.map(e => (
          <li key={e.id}>
            <span className="history-time">{time(e.at)}</span>
            <span className="history-who">{e.actorName ?? 'Система'}</span>
            <span className="history-what">{e.action}{e.detail ? `: ${e.detail}` : ''}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
