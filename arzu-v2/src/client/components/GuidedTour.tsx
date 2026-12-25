import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Me } from '../../shared/types';
import type { Route } from '../router';
import { guideStorageKey, hasSeenGuide, positionGuide, rememberGuide, spotlightRect, type GuideRect } from '../tourGeometry';
import { tourStepsFor, type TourStep } from '../tourSteps';
import { Icon } from './Icon';

type Phase = 'preparing' | 'visible' | 'changing' | 'closing';
interface Run { steps: TourStep[]; index: number; phase: Phase }
interface Origin { hash: string; x: number; y: number; focus: HTMLElement | null }
interface Placement { spotlight: GuideRect | null; left: number; top: number; height: number; side: string }

const FORM_ROUTES = new Set<Route>(['report', 'accounting', 'settings', 'profile']);
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const viewport = () => ({ width: document.documentElement.clientWidth, height: window.visualViewport?.height ?? window.innerHeight });
/** The menu exists twice, at the top for computers and at the bottom for phones: only the one on screen counts. */
function visibleTarget(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden') return element;
  }
  return null;
}
const anotherDialog = () => document.querySelector('[aria-modal="true"]:not(.guide-card)');

/** A read-only walkthrough. Forms keep their mounted editor, including incomplete numeric input. */
export function GuidedTour({ me, routes, route, request, onNavigate, onNotice }: {
  me: Me; routes: readonly Route[]; route: Route | undefined; request: number;
  onNavigate: (route: Route) => void; onNotice: (message: string | null) => void;
}) {
  const key = guideStorageKey(me);
  const routeSignature = routes.join('|');
  const steps = useMemo(() => tourStepsFor(me, routes), [key, routeSignature]);
  const [run, setRun] = useState<Run | null>(null);
  const [placement, setPlacement] = useState<Placement>({ spotlight: null, left: 16, top: 16, height: 0, side: 'center' });
  const runRef = useRef<Run | null>(null);
  const origin = useRef<Origin | null>(null);
  const target = useRef<HTMLElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operation = useRef(0);
  const direction = useRef(1);
  const expectedRoute = useRef(route);
  const beginRef = useRef<(manual: boolean) => void>(() => {});
  const moveRef = useRef<(delta: number) => void>(() => {});
  const closeRef = useRef<(restore?: boolean, animate?: boolean) => void>(() => {});
  const id = useId();

  function commit(next: Run | null) { runRef.current = next; setRun(next); }
  function cancelPending() {
    operation.current += 1;
    cancelAnimationFrame(frame.current);
    if (timer.current) clearTimeout(timer.current);
  }

  function finish(restore: boolean) {
    cancelPending();
    const saved = origin.current;
    origin.current = null;
    target.current = null;
    commit(null);
    if (!restore || !saved) return;
    if (window.location.hash !== saved.hash) {
      history.replaceState(history.state, '', window.location.pathname + window.location.search + saved.hash);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
    frame.current = requestAnimationFrame(() => {
      if (runRef.current) return;
      window.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
      const previous = saved.focus?.isConnected ? saved.focus : document.querySelector<HTMLElement>('[data-guide="guide-launch"]');
      previous?.focus({ preventScroll: true });
    });
  }

  closeRef.current = (restore = true, animate = true) => {
    const current = runRef.current;
    if (!current || current.phase === 'closing') return;
    cancelPending();
    if (!animate || reducedMotion()) { finish(restore); return; }
    commit({ ...current, phase: 'closing' });
    timer.current = setTimeout(() => finish(restore), 200);
  };

  beginRef.current = manual => {
    if (runRef.current || !route || !steps.length) return;
    if (anotherDialog() || document.querySelector('.field-invalid') || window.location.hash.includes('?')) {
      if (manual) onNotice('Закройте открытое окно и исправьте незавершённые поля, затем запустите обучение снова.');
      return;
    }
    if (!manual && document.activeElement?.matches('input, select, textarea, [contenteditable="true"]')) return;
    // A tour launched inside an editor explains that screen without unmounting its form.
    const available = FORM_ROUTES.has(route) ? steps.filter(step => !step.route || step.route === route) : steps;
    if (!available.length) return;
    origin.current = { hash: window.location.hash, x: window.scrollX, y: window.scrollY,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    expectedRoute.current = route;
    direction.current = 1;
    onNotice(null);
    commit({ steps: available, index: 0, phase: 'preparing' });
  };

  useEffect(() => {
    let seen = false;
    try { seen = hasSeenGuide(window.localStorage); } catch { /* manual replay still works */ }
    if (seen) return;
    const start = setTimeout(() => beginRef.current(false), 900);
    return () => clearTimeout(start);
  }, [key]);

  useEffect(() => { if (request) beginRef.current(true); }, [request]);

  moveRef.current = delta => {
    const current = runRef.current;
    if (!current || current.phase !== 'visible') return;
    if (delta > 0 && current.index === current.steps.length - 1) { closeRef.current(); return; }
    const next = current.index + delta;
    if (next < 0) return;
    cancelPending();
    direction.current = delta;
    commit({ ...current, phase: 'changing' });
    timer.current = setTimeout(() => {
      commit({ ...current, index: next, phase: 'preparing' });
    }, reducedMotion() ? 0 : 160);
  };

  // Keep every background control inert. The spotlight exposes the target visually, not for mutation.
  useEffect(() => {
    if (!run) return;
    const layout = document.querySelector<HTMLElement>('.layout');
    const previousInert = layout?.inert ?? false;
    if (layout) layout.inert = true;
    document.body.classList.add('guide-open');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation(); closeRef.current(); return;
      }
      if (event.key === 'Tab') {
        const buttons = [...(card.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const first = buttons[0];
        const last = buttons.at(-1);
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || !card.current?.contains(document.activeElement))) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !card.current?.contains(document.activeElement))) {
          event.preventDefault(); first.focus();
        }
      }
      if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ['ArrowRight', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault(); moveRef.current(event.key === 'ArrowRight' ? 1 : -1);
      }
    };
    document.addEventListener('keydown', onKey, true);
    const modalWatch = new MutationObserver(() => { if (anotherDialog()) closeRef.current(false, false); });
    modalWatch.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.classList.remove('guide-open');
      modalWatch.disconnect();
      if (layout) layout.inert = previousInert;
    };
  }, [!!run]);

  useEffect(() => {
    if (run?.phase === 'visible' && route !== expectedRoute.current) closeRef.current(false, false);
  }, [route, run?.phase]);

  // Turning a phone or resizing the window may swap the menus: find the target again.
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 960px)'); // the same width as in shell.css
    const again = () => { const current = runRef.current; if (current?.phase === 'visible') commit({ ...current, phase: 'preparing' }); };
    phone.addEventListener('change', again);
    return () => phone.removeEventListener('change', again);
  }, []);

  function measure() {
    const view = viewport();
    const height = Math.min((inner.current?.scrollHeight ?? 288) + 2, view.height - 24);
    const width = card.current?.getBoundingClientRect().width ?? Math.min(400, view.width - 24);
    const rect = target.current?.isConnected ? spotlightRect(target.current.getBoundingClientRect(), view) : null;
    const position = positionGuide(rect, { width, height }, view);
    setPlacement(previous => {
      const next = { spotlight: rect, left: position.left, top: position.top, height, side: position.placement };
      return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
    });
  }

  // Wait for actual anchors, including lazy routes and network responses.
  useEffect(() => {
    if (!run || run.phase !== 'preparing') return;
    const step = run.steps[run.index];
    const serial = ++operation.current;
    const destination = step.route ?? expectedRoute.current;
    expectedRoute.current = destination;
    if (destination && destination !== route) { onNavigate(destination); return; }
    const deadline = performance.now() + 5000;
    let scrolled = false;
    const find = () => {
      if (serial !== operation.current) return;
      const element = visibleTarget(step.target);
      if (element) {
        target.current = element;
        if (!scrolled) {
          element.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: element.closest('.topbar, .bottom-nav, .action-bar') ? 'nearest' : 'start', inline: 'nearest' });
          scrolled = true;
        }
        measure();
        try { rememberGuide(window.localStorage); } catch { /* storage may be disabled */ }
        commit({ ...run, phase: 'visible' });
        return;
      }
      const readOnlyReport = step.route === 'report' && document.querySelector('[data-guide="report-status"]') && !document.querySelector('.skeleton');
      if (performance.now() >= deadline || readOnlyReport) {
        const remaining = run.steps.filter((_, index) => index !== run.index);
        if (!remaining.length) { closeRef.current(); return; }
        const index = direction.current < 0 ? Math.max(0, run.index - 1) : Math.min(run.index, remaining.length - 1);
        commit({ steps: remaining, index, phase: 'preparing' });
        return;
      }
      frame.current = requestAnimationFrame(find);
    };
    frame.current = requestAnimationFrame(find);
    return () => cancelAnimationFrame(frame.current);
  }, [run?.index, run?.phase, run?.steps, route]);

  useEffect(() => {
    if (run?.phase !== 'visible') return;
    const focusFrame = requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(focusFrame);
  }, [run?.index, run?.phase]);

  useEffect(() => {
    if (!run) return;
    const onLayout = () => { if (runRef.current?.phase === 'visible') measure(); };
    const resize = new ResizeObserver(onLayout);
    if (inner.current) resize.observe(inner.current);
    if (target.current) resize.observe(target.current);
    window.addEventListener('resize', onLayout);
    window.addEventListener('scroll', onLayout, true);
    window.visualViewport?.addEventListener('resize', onLayout);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', onLayout);
      window.removeEventListener('scroll', onLayout, true);
      window.visualViewport?.removeEventListener('resize', onLayout);
    };
  }, [run?.index, run?.phase]);

  useEffect(() => () => { cancelPending(); origin.current = null; }, []);

  if (!run) return null;
  const step = run.steps[run.index];
  const visible = run.phase === 'visible';
  return createPortal(
    <div className={`guide-layer guide-${run.phase}`}>
      <div className="guide-shield" aria-hidden="true" />
      <div className={`guide-spotlight${placement.spotlight ? '' : ' guide-spotlight-empty'}`} aria-hidden="true"
        style={placement.spotlight ? { left: placement.spotlight.left, top: placement.spotlight.top, width: placement.spotlight.width, height: placement.spotlight.height } : undefined} />
      <div ref={card} className="guide-card" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}
        data-placement={placement.side} style={{ left: placement.left, top: placement.top, height: placement.height || undefined }}>
        <div className="guide-card-inner" ref={inner}>
          <button type="button" className="icon-button guide-close" onClick={() => closeRef.current()} aria-label="Закрыть обучение"><Icon name="close" /></button>
          <div className={`guide-copy${visible ? ' guide-copy-visible' : ''}`}>
            <h2 id={`${id}-title`} ref={title} tabIndex={-1}>{step.title}</h2>
            <p id={`${id}-text`}>{step.description}</p>
          </div>
          <div className="guide-progress"><span role="status" aria-live="polite">Шаг {run.index + 1} из {run.steps.length}</span><button type="button" onClick={() => closeRef.current()}>Пропустить</button></div>
          <div className="guide-buttons">
            <button type="button" className="btn" onClick={() => moveRef.current(-1)} disabled={!visible || run.index === 0}>Назад</button>
            <button type="button" className="btn btn-primary" onClick={() => moveRef.current(1)} disabled={!visible}>{run.index === run.steps.length - 1 ? 'Завершить' : 'Далее'}</button>
          </div>
        </div>
      </div>
    </div>, document.body,
  );
}
