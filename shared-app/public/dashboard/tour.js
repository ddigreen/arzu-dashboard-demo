(function () {
  "use strict";
  const PREFIX = "arzu:onboarding:v1";
  const preferences = new Map();
  const statuses = new Set(["seen", "skipped", "completed"]);

  function preferenceKey(user) {
    if (!user || !user.id || !user.role) return "";
    return [PREFIX, user.id, user.role, user.dept || "all"].map((part, index) => index ? encodeURIComponent(String(part)) : part).join(":");
  }
  function readPreference(user, storage) {
    const key = preferenceKey(user);
    if (!key) return null;
    try {
      const store = storage === undefined ? window.localStorage : storage;
      const raw = store?.getItem(key);
      if (raw) {
        const value = JSON.parse(raw);
        if (value?.version === 1 && statuses.has(value.status)) {
          preferences.set(key, value);
          return {...value};
        }
      }
    } catch { /* Preference storage is optional; it never contains business data. */ }
    const saved = preferences.get(key);
    return saved ? {...saved} : null;
  }
  function writePreference(user, status, storage) {
    const key = preferenceKey(user);
    if (!key || !statuses.has(status)) return false;
    const value = {version: 1, status, at: new Date().toISOString()};
    preferences.set(key, value);
    try {
      const store = storage === undefined ? window.localStorage : storage;
      store?.setItem(key, JSON.stringify(value));
    } catch { /* The in-memory preference still prevents repeated starts on this page. */ }
    return true;
  }
  function create(host) {
    const attemptedAuto = new Set();
    let phase = "idle", generation = 0, moving = false;
    let user = null, steps = [], index = -1, shown = false, snapshot = null, originFocus = null;
    let ui = null, target = null, blocked = [], previousOverflow = "", frameId = null, panelAnimation = null, exitAnimation = null;
    const raf = (callback) => typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame(callback) : setTimeout(callback, 16);
    const caf = (id) => typeof window.cancelAnimationFrame === "function" ? window.cancelAnimationFrame(id) : clearTimeout(id);
    const current = (token) => token === generation && phase !== "idle";
    const focus = (element) => { try { element?.focus?.({preventScroll: true}); } catch { /* Removed targets cannot receive focus. */ } };
    function cancelPanelMotion() {
      try { panelAnimation?.cancel?.(); } catch { /* Motion must never delay cleanup or navigation. */ }
      panelAnimation = null;
    }
    function animatePanelEntry() {
      cancelPanelMotion();
      if (!ui || typeof ui.panel.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
      try {
        // Position the panel and clear the mobile target first; only its visual entrance moves.
        panelAnimation = ui.panel.animate([
          {opacity: 0, transform: "translateY(6px)"},
          {opacity: 1, transform: "translateY(0)"},
        ], {duration: 360, easing: "cubic-bezier(.22,.61,.36,1)"});
      } catch { /* Browsers without usable Web Animations keep the tour fully functional. */ }
    }
    function element(tag, className, text) {
      const node = document.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function control(text, name, label) {
      const node = element("button", "arzu-tour-button arzu-tour-" + name, text);
      node.type = "button";
      node.dataset.tourControl = name;
      if (label) node.setAttribute("aria-label", label);
      return node;
    }
    function viewport() {
      const visual = window.visualViewport;
      return {
        x: visual?.offsetLeft || 0, y: visual?.offsetTop || 0,
        width: Math.max(1, visual?.width || window.innerWidth || document.documentElement.clientWidth),
        height: Math.max(1, visual?.height || window.innerHeight || document.documentElement.clientHeight),
      };
    }
    function usable(node) {
      if (!node || !node.isConnected || node.hidden) return false;
      const rect = node.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return false;
      const style = typeof window.getComputedStyle === "function" ? window.getComputedStyle(node) : null;
      return !style || (style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && style.opacity !== "0");
    }
    function clippedRect(node) {
      if (!usable(node)) return null;
      const r = node.getBoundingClientRect(), v = viewport(), padding = 7;
      if (r.right <= v.x || r.bottom <= v.y || r.left >= v.x + v.width || r.top >= v.y + v.height) return null;
      const left = Math.max(v.x + 4, r.left - padding), top = Math.max(v.y + 4, r.top - padding);
      const right = Math.min(v.x + v.width - 4, r.right + padding), bottom = Math.min(v.y + v.height - 4, r.bottom + padding);
      return right > left && bottom > top ? {left, top, right, bottom, width: right - left, height: bottom - top} : null;
    }
    function box(node, x, y, width, height) {
      node.style.left = x + "px"; node.style.top = y + "px";
      node.style.width = Math.max(0, width) + "px"; node.style.height = Math.max(0, height) + "px";
    }
    function layout() {
      if (!ui || phase === "idle") return;
      const v = viewport(), rect = target ? clippedRect(target) : null;
      ui.spotlight.hidden = !rect;
      if (rect) {
        box(ui.spotlight, rect.left, rect.top, rect.width, rect.height);
        box(ui.masks[0], 0, 0, window.innerWidth || v.width, rect.top);
        box(ui.masks[1], 0, rect.bottom, window.innerWidth || v.width, Math.max(0, (window.innerHeight || v.height) - rect.bottom));
        box(ui.masks[2], 0, rect.top, rect.left, rect.height);
        box(ui.masks[3], rect.right, rect.top, Math.max(0, (window.innerWidth || v.width) - rect.right), rect.height);
      } else {
        box(ui.masks[0], 0, 0, window.innerWidth || v.width, window.innerHeight || v.height);
        ui.masks.slice(1).forEach(mask => box(mask, 0, 0, 0, 0));
      }
      const mobile = v.width <= 700, margin = 12, gap = 16;
      const overlapAt = (x, y, width, height) => rect ? Math.max(0, Math.min(x + width, rect.right) - Math.max(x, rect.left)) * Math.max(0, Math.min(y + height, rect.bottom) - Math.max(y, rect.top)) : 0;
      const width = Math.max(1, Math.min(mobile ? v.width - margin * 2 : 390, v.width - margin * 2));
      ui.panel.style.width = width + "px";
      ui.panel.style.maxHeight = Math.max(120, Math.floor(mobile && v.height >= 540 ? v.height * .66 : v.height - margin * 2)) + "px";
      const height = Math.min(ui.panel.getBoundingClientRect().height || 290, v.height - margin * 2);
      const clampX = x => Math.max(v.x + margin, Math.min(x, v.x + v.width - width - margin));
      const clampY = y => Math.max(v.y + margin, Math.min(y, v.y + v.height - height - margin));
      let x = clampX(v.x + (v.width - width) / 2), y = clampY(v.y + v.height - height - margin);
      let placement = mobile ? "bottom" : "floating";
      if (mobile && rect) {
        // A fixed bottom action bar must remain visible: place its explanation above it.
        const above = clampY(v.y + margin);
        if (overlapAt(x, above, width, height) < overlapAt(x, y, width, height)) { y = above; placement = "top"; }
      }
      if (!mobile && rect) {
        const candidates = [
          {x: rect.right + gap, y: rect.top},
          {x: rect.left - width - gap, y: rect.top},
          {x: rect.left + (rect.width - width) / 2, y: rect.bottom + gap},
          {x: rect.left + (rect.width - width) / 2, y: rect.top - height - gap},
        ].map(candidate => {
          const cx = clampX(candidate.x), cy = clampY(candidate.y);
          return {x: cx, y: cy, score: overlapAt(cx, cy, width, height) * 10 + Math.abs(candidate.x - cx) + Math.abs(candidate.y - cy)};
        }).sort((a,b) => a.score - b.score);
        x = candidates[0].x; y = candidates[0].y;
      }
      ui.panel.style.left = x + "px"; ui.panel.style.top = y + "px";
      ui.panel.dataset.placement = placement;
      return {viewport: v, rect, panel: {left: x, top: y, width, height}, overlap: overlapAt(x, y, width, height)};
    }
    function scheduleLayout() {
      if (frameId !== null) return;
      frameId = raf(() => { frameId = null; layout(); });
    }
    function trapFocus(event) {
      if (ui && !ui.root.contains(event.target)) focus(ui.next);
    }
    function keydown(event) {
      if (!ui || phase === "idle") return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); finish("skipped"); return; }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!moving) void advance(event.key === "ArrowRight" ? 1 : -1);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const buttons = [ui.close, ui.previous, ui.next, ui.skip].filter(button => !button.disabled && !button.hidden);
        const position = buttons.indexOf(document.activeElement);
        const next = event.shiftKey ? (position <= 0 ? buttons.length - 1 : position - 1) : (position < 0 || position >= buttons.length - 1 ? 0 : position + 1);
        focus(buttons[next]);
        return;
      }
      // Prevent app shortcuts (including Cmd/Ctrl+K) while the read-only tour owns focus.
      if (event.metaKey || event.ctrlKey) { event.preventDefault(); event.stopImmediatePropagation(); }
    }
    function preventBackground(event) {
      if (ui && !ui.panel.contains(event.target)) event.preventDefault();
    }
    function mount() {
      const root = element("div", "arzu-tour-root"); root.id = "arzu-tour-root";
      const blocker = element("div", "arzu-tour-blocker"); blocker.setAttribute("aria-hidden", "true");
      const masks = [0,1,2,3].map(() => element("div", "arzu-tour-mask"));
      masks.forEach(mask => mask.setAttribute("aria-hidden", "true"));
      const spotlight = element("div", "arzu-tour-spotlight"); spotlight.setAttribute("aria-hidden", "true");
      const panel = element("section", "arzu-tour-panel");
      panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-labelledby", "arzu-tour-title"); panel.setAttribute("aria-describedby", "arzu-tour-body"); panel.tabIndex = -1;
      const header = element("div", "arzu-tour-header"), counter = element("span", "arzu-tour-counter", "Знакомство с ARZU");
      counter.setAttribute("aria-live", "polite");
      const close = control("×", "close", "Закрыть обучение"); header.append(counter, close);
      const text = element("div", "arzu-tour-copy"), title = element("h2", "arzu-tour-title", "Знакомство с ARZU"), body = element("p", "arzu-tour-body", "Подготавливаем подсказки…");
      title.id = "arzu-tour-title"; body.id = "arzu-tour-body"; text.append(title, body);
      const progress = element("div", "arzu-tour-progress"), progressFill = element("div", "arzu-tour-progress-fill"); progress.append(progressFill); progress.setAttribute("aria-hidden", "true");
      const controls = element("div", "arzu-tour-controls"), previous = control("Назад", "previous"), next = control("Далее", "next"), skip = control("Пропустить", "skip");
      previous.disabled = true; next.disabled = true; controls.append(previous, next, skip);
      panel.append(header, text, progress, controls); root.append(blocker, ...masks, spotlight, panel);
      ui = {root, masks, spotlight, panel, counter, title, body, previous, next, skip, close, progressFill};
      root.addEventListener("click", event => { event.stopPropagation(); });
      close.addEventListener("click", () => finish("skipped")); skip.addEventListener("click", () => finish("skipped"));
      previous.addEventListener("click", () => { if (!moving) void advance(-1); });
      next.addEventListener("click", () => { if (!moving) void advance(1); });
      root.addEventListener("wheel", preventBackground, {passive: false}); root.addEventListener("touchmove", preventBackground, {passive: false});
      document.body.append(root);
      blocked = [document.getElementById("app"), document.getElementById("overlay-root")].filter(Boolean).map(node => ({node, inert: Boolean(node.inert)}));
      blocked.forEach(entry => { entry.node.inert = true; });
      previousOverflow = document.body.style.overflow; document.body.style.overflow = "hidden";
      document.addEventListener("keydown", keydown, true); document.addEventListener("focusin", trapFocus, true);
      window.addEventListener("resize", scheduleLayout); window.addEventListener("scroll", scheduleLayout, true);
      window.visualViewport?.addEventListener("resize", scheduleLayout); window.visualViewport?.addEventListener("scroll", scheduleLayout);
      layout(); focus(panel);
    }
    function afterFrame() {
      return new Promise(resolve => {
        let done = false;
        const finishFrame = () => { if (!done) { done = true; resolve(); } };
        raf(finishFrame); setTimeout(finishFrame, 45);
      });
    }
    async function locate(step, token) {
      try { await host.prepare?.(step); } catch { return null; }
      if (!current(token)) return null;
      await afterFrame(); if (!current(token)) return null;
      const findTarget = () => {
        try {
          const candidates = [...document.querySelectorAll(step.selector)].filter(usable);
          return candidates.find(node => clippedRect(node)) || candidates[0] || null;
        } catch { return null; }
      };
      let found = findTarget();
      if (!found) return null;
      // Scrolling an already visible header/fixed control can move it outside the viewport.
      if (clippedRect(found)) return found;
      try { found.scrollIntoView?.({block: "center", inline: "nearest", behavior: "instant"}); } catch { /* Highlight the visible part if scrolling is unavailable. */ }
      await afterFrame();
      if (!current(token)) return null;
      found = findTarget();
      return clippedRect(found) ? found : null;
    }
    async function clearMobileTarget(token) {
      const geometry = layout();
      if (!geometry || !geometry.rect || !geometry.overlap || geometry.viewport.width > 700) return;
      // Fixed/sticky controls cannot be scrolled away from the sheet; layout chooses its opposite edge.
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        const position = typeof window.getComputedStyle === "function" ? window.getComputedStyle(node).position : "";
        if (position === "fixed" || position === "sticky") return;
      }
      const v = geometry.viewport, r = target.getBoundingClientRect();
      const availableHeight = Math.max(1, v.height - geometry.panel.height - 40);
      const desiredTop = v.y + 12 + Math.max(0, (availableHeight - Math.min(r.height, availableHeight)) / 2);
      const distance = r.top - desiredTop;
      if (Math.abs(distance) < 2) return;
      try { window.scrollBy?.({top: distance, left: 0, behavior: "instant"}); } catch { /* Keep the least-overlapping placement if programmatic scrolling is unavailable. */ }
      await afterFrame();
      if (current(token)) layout();
    }
    async function show(step, found, stepIndex, token) {
      const firstDisplay = !shown;
      target = found; index = stepIndex; phase = "running"; shown = true;
      ui.title.textContent = step.title; ui.body.textContent = step.body;
      ui.counter.textContent = `Шаг ${index + 1} из ${steps.length}`;
      ui.progressFill.style.width = ((index + 1) / steps.length * 100) + "%";
      ui.previous.disabled = index === 0; ui.next.disabled = false;
      ui.next.textContent = index === steps.length - 1 ? "Завершить" : "Далее";
      if (firstDisplay) writePreference(user, "seen");
      await clearMobileTarget(token);
      if (!current(token)) return false;
      animatePanelEntry();
      moving = false; ui.previous.disabled = index === 0; ui.next.disabled = false;
      focus(ui.next);
      return true;
    }
    async function advance(direction, initial = false) {
      if (moving || phase === "idle" || !ui) return false;
      const token = generation, previousStep = steps[index];
      cancelPanelMotion();
      moving = true; ui.previous.disabled = true; ui.next.disabled = true;
      let candidate = initial ? 0 : index + direction;
      if (!initial && direction < 0 && candidate < 0) { moving = false; ui.previous.disabled = true; ui.next.disabled = false; return true; }
      while (candidate >= 0 && candidate < steps.length && current(token)) {
        const step = steps[candidate], found = await locate(step, token);
        if (!current(token)) return false;
        if (found) return await show(step, found, candidate, token);
        steps.splice(candidate, 1);
        if (candidate < index) index -= 1;
        if (direction < 0) candidate -= 1;
      }
      if (!current(token)) return false;
      if (direction < 0 && previousStep && steps.includes(previousStep)) {
        const previousIndex = steps.indexOf(previousStep), found = await locate(previousStep, token);
        if (!current(token)) return false;
        if (found) return await show(previousStep, found, previousIndex, token);
      }
      moving = false;
      if (shown && direction > 0) finish("completed");
      else stop({restore: true, remember: false});
      return false;
    }
    function stop({restore = false, remember = false} = {}) {
      const oldUser = user, oldSnapshot = snapshot, oldFocus = originFocus;
      const wasActive = phase !== "idle";
      generation += 1; phase = "idle"; moving = false;
      try { exitAnimation?.cancel?.(); } catch { /* Forced cleanup stays immediate. */ }
      exitAnimation = null;
      cancelPanelMotion();
      if (remember && oldUser) writePreference(oldUser, "skipped");
      if (!restore && !remember) attemptedAuto.clear();
      if (frameId !== null) { caf(frameId); frameId = null; }
      document.removeEventListener("keydown", keydown, true); document.removeEventListener("focusin", trapFocus, true);
      window.removeEventListener("resize", scheduleLayout); window.removeEventListener("scroll", scheduleLayout, true);
      window.visualViewport?.removeEventListener("resize", scheduleLayout); window.visualViewport?.removeEventListener("scroll", scheduleLayout);
      if (ui) {
        ui.root.remove();
        blocked.forEach(entry => { entry.node.inert = entry.inert; });
        document.body.style.overflow = previousOverflow;
      }
      ui = null; target = null; blocked = []; snapshot = null; originFocus = null; user = null; steps = []; index = -1; shown = false;
      if (restore && wasActive) {
        if (oldSnapshot !== null) { try { host.restore?.(oldSnapshot); } catch { /* Cleanup must complete even if the host cannot restore navigation. */ } }
        if (oldFocus?.isConnected) focus(oldFocus);
        else { try { focus(host.fallbackFocus?.()); } catch { /* A logged-out page may have no focus target yet. */ } }
      }
    }
    function finish(status) {
      if (phase === "idle" || phase === "closing") return;
      if (user) writePreference(user, status);
      if (ui && typeof ui.root.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
        const token = generation, original = ui;
        phase = "closing"; moving = true;
        try {
          const painted = window.getComputedStyle(ui.panel);
          const opacity = painted.opacity, transform = painted.transform;
          cancelPanelMotion();
          ui.panel.style.opacity = opacity; ui.panel.style.transform = transform;
        } catch { cancelPanelMotion(); }
        try {
          exitAnimation = ui.root.animate([{opacity: 1}, {opacity: 0}], {duration: 200, easing: "ease-in-out", fill: "both"});
          const complete = () => { if (generation === token && ui === original && phase === "closing") stop({restore: true, remember: false}); };
          void exitAnimation.finished.then(complete, complete);
          return;
        } catch { /* Without usable animation support, finish immediately. */ }
      }
      stop({restore: true, remember: false});
    }
    async function start(nextUser, {manual = true} = {}) {
      const key = preferenceKey(nextUser);
      if (!key || phase !== "idle" || (!manual && readPreference(nextUser))) return false;
      if (!manual) attemptedAuto.add(key);
      phase = "starting"; const token = ++generation; user = nextUser;
      try {
        const allowed = await host.beforeStart?.({manual, user: nextUser});
        if (!current(token)) return false;
        if (allowed === false) { phase = "idle"; user = null; return false; }
        const catalog = host.stepsFor?.(nextUser);
        steps = Array.isArray(catalog) ? catalog.filter(step => step && typeof step.selector === "string" && typeof step.title === "string" && typeof step.body === "string").map(step => ({...step})) : [];
        if (!steps.length) { phase = "idle"; user = null; return false; }
        snapshot = host.capture?.() ?? null; originFocus = document.activeElement; index = -1; shown = false;
        mount();
        return await advance(1, true);
      } catch {
        if (current(token)) {
          stop({restore: snapshot !== null, remember: false});
          if (!manual) attemptedAuto.add(key);
        }
        return false;
      }
    }
    function maybeStart(nextUser) {
      const key = preferenceKey(nextUser);
      if (!key || phase !== "idle" || attemptedAuto.has(key) || readPreference(nextUser)) return;
      attemptedAuto.add(key);
      void start(nextUser, {manual: false});
    }
    return Object.freeze({start, maybeStart, stop, get active() { return phase !== "idle"; }});
  }
  window.ARZUTour = Object.freeze({create, model: Object.freeze({preferenceKey, readPreference, writePreference})});
})();
