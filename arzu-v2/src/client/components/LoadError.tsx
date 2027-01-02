// Instead of an empty page: if a page fails to load or breaks, say so and offer «Обновить».
import { Component, type ReactNode } from 'react';
import { freshReload } from '../lazyLoad';

export function LoadErrorCard() {
  return (
    <div className="page">
      <section className="card load-error" role="alert">
        <h2>Страница не загрузилась</h2>
        <p className="muted">
          Скорее всего, сайт только что обновился или пропал интернет. Нажмите «Обновить» — загрузится свежая версия.
          Черновики отчётов хранятся на этом устройстве и не пропадут.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => void freshReload(true)}>Обновить</button>
      </section>
    </div>
  );
}

export class LoadErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <LoadErrorCard /> : this.props.children;
  }
}
