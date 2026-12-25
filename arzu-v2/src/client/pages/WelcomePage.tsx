import { useEffect, useState } from 'react';
import type { Me } from '../../shared/types';
import { api, errorText } from '../api';
import { Banner } from '../components/ui';

/** Opened from the one-time link: the person sees their login and chooses a password. */
export function WelcomePage({ token, onDone }: { token: string; onDone: (me: Me, today: string) => void }) {
  const [info, setInfo] = useState<{ name: string; login: string; firstTime: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.post<{ name: string; login: string; firstTime: boolean }>('/access/info', { token }).then(setInfo, e => setError(errorText(e)));
  }, [token]);

  const mismatch = repeat.length > 0 && password !== repeat;
  return (
    <main className="login">
      <form className="login-card" onSubmit={async e => {
        e.preventDefault();
        if (password !== repeat) return;
        setBusy(true); setError(null);
        try {
          const r = await api.post<{ user: Me; today: string }>('/access/password', { token, password });
          history.replaceState(null, '', window.location.pathname);
          onDone(r.user, r.today);
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        <p className="wordmark wordmark-large">ARZU</p>
        {!info && !error && <p className="muted">Проверяем ссылку…</p>}
        {info && (
          <>
            <p><strong>{info.name}</strong>, {info.firstTime ? 'добро пожаловать!' : 'задайте новый пароль.'}</p>
            <p className="muted small">Ваш логин: <strong className="mono">{info.login}</strong>. Запомните его — он нужен для входа.</p>
            <label className="field"><span className="field-label">Придумайте пароль</span>
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" minLength={9} required />
              <span className="field-hint">Не короче 9 символов. Его будете знать только вы.</span>
            </label>
            <label className="field"><span className="field-label">Повторите пароль</span>
              <input type="password" value={repeat} onChange={e => setRepeat(e.target.value)} autoComplete="new-password" required />
              {mismatch && <span className="field-error">Пароли не совпадают.</span>}
            </label>
            <button type="submit" className="btn btn-primary btn-wide" disabled={busy || mismatch || password.length < 9}>
              {busy ? 'Сохраняем…' : 'Сохранить и войти'}
            </button>
          </>
        )}
        {error && <Banner tone="error">{error}</Banner>}
        {error && <a className="btn btn-ghost btn-wide" href="#/">Перейти ко входу</a>}
      </form>
    </main>
  );
}
