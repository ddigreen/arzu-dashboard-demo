import { useState } from 'react';
import { api, errorText } from '../api';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Banner, Field, Help, Segmented } from '../components/ui';
import { describeGrants, roleShort } from '../roles';
import { useSession } from '../session';
import { setTheme, themeChoice, useTheme } from '../theme';

const SIDE = 256;

/** Square crop from the centre, 256×256 JPEG: a few dozen kilobytes instead of a phone photo's megabytes. */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    canvas.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIDE, SIDE);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Не удалось обработать фото.'))), 'image/jpeg', 0.86));
  } catch {
    throw new Error('Не удалось открыть фото. Выберите снимок в формате JPEG или PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PhotoCard() {
  const { me, updateMe } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="card profile-head">
      <Avatar id={me.id} name={me.name} avatar={me.avatar} size={96} />
      <div className="profile-who">
        <h2>{me.name}</h2>
        <p className="muted">{roleShort(me.grants)} · логин <span className="mono">{me.login}</span></p>
        <div className="btn-row">
          <label className={`btn btn-small${busy ? ' btn-disabled' : ''}`}>
            <Icon name="upload" />{me.avatar ? 'Сменить фото' : 'Загрузить фото'}
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={async e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setBusy(true); setError(null);
              try {
                const r = await api.upload<{ avatar: string }>('/profile/avatar', await shrink(file));
                updateMe({ avatar: r.avatar });
              } catch (err) { setError(errorText(err)); }
              setBusy(false);
            }} />
          </label>
          {me.avatar && (
            <button type="button" className="btn btn-small btn-ghost" disabled={busy} onClick={async () => {
              setBusy(true); setError(null);
              try { await api.del('/profile/avatar'); updateMe({ avatar: null }); } catch (err) { setError(errorText(err)); }
              setBusy(false);
            }}>Убрать фото</button>
          )}
        </div>
        {error && <Banner tone="error">{error}</Banner>}
      </div>
    </section>
  );
}

function PasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = repeat.length > 0 && next !== repeat;
  return (
    <form className="card form-stack" onSubmit={async e => {
      e.preventDefault();
      if (next !== repeat) return;
      setBusy(true); setResult(null);
      try {
        await api.post('/profile/password', { current, password: next });
        setCurrent(''); setNext(''); setRepeat('');
        setResult({ ok: true, text: 'Пароль изменён. На других телефонах и компьютерах нужно будет войти заново.' });
      } catch (err) { setResult({ ok: false, text: errorText(err) }); }
      setBusy(false);
    }}>
      <h3>Пароль</h3>
      <Field label="Текущий пароль" htmlFor="pf-current">
        <input id="pf-current" type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required />
      </Field>
      <div className="row-2">
        <Field label="Новый пароль" htmlFor="pf-new" hint="Не короче 9 символов">
          <input id="pf-new" type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" minLength={9} required />
        </Field>
        <Field label="Повторите новый пароль" htmlFor="pf-repeat" error={mismatch ? 'Пароли не совпадают.' : undefined}>
          <input id="pf-repeat" type="password" value={repeat} onChange={e => setRepeat(e.target.value)} autoComplete="new-password" required />
        </Field>
      </div>
      {result && <Banner tone={result.ok ? 'ok' : 'error'}>{result.text}</Banner>}
      <div><button type="submit" className="btn btn-primary" disabled={busy || mismatch || next.length < 9 || !current}>{busy ? 'Сохраняем…' : 'Сменить пароль'}</button></div>
    </form>
  );
}

function ThemeCard() {
  useTheme(); // re-render when the theme changes elsewhere (the button in the top bar)
  const [choice, setChoice] = useState(themeChoice);
  return (
    <section className="card form-stack">
      <h3>Оформление</h3>
      <Segmented label="Тема" value={choice} onChange={v => { setTheme(v); setChoice(v); }} options={[
        { value: 'system', label: 'Как на устройстве' }, { value: 'light', label: 'Светлая' }, { value: 'dark', label: 'Тёмная' },
      ]} />
      <p className="muted small">Запоминается на этом устройстве.</p>
    </section>
  );
}

function SessionsCard({ onLogout }: { onLogout: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <section className="card form-stack">
      <h3>Вход на других устройствах</h3>
      <p className="muted small">Если вы входили с чужого телефона или потеряли свой — завершите остальные входы. Этот останется.</p>
      {result && <Banner tone="ok">{result}</Banner>}
      <div className="btn-row">
        <button type="button" className="btn" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const r = await api.post<{ ended: number }>('/profile/sessions/end-others');
            setResult(r.ended ? `Завершено входов на других устройствах: ${r.ended}.` : 'Других входов не было.');
          } catch (err) { setResult(errorText(err)); }
          setBusy(false);
        }}>Выйти на других устройствах</button>
        <button type="button" className="btn btn-ghost" onClick={onLogout}><Icon name="logout" />Выйти из аккаунта</button>
      </div>
    </section>
  );
}

export function ProfilePage({ onLogout }: { onLogout: () => void }) {
  const { me } = useSession();
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Профиль</h1><Help>
            <p>Здесь ваше фото, пароль и оформление. Фото видно в меню и в списке сотрудников.</p>
            <p>Имя, логин и права меняет руководитель или администратор в разделе «Сотрудники».</p>
            <p>Забыли пароль и не можете войти — на странице входа нажмите «Забыли пароль?»: руководитель пришлёт ссылку.</p>
          </Help></div>
          <p className="muted">Права: {describeGrants(me.grants)}</p>
        </div>
      </header>
      <PhotoCard />
      <PasswordCard />
      <ThemeCard />
      <SessionsCard onLogout={onLogout} />
    </div>
  );
}
