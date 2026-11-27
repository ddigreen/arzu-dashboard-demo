(function () {
  "use strict";
  var KEY = "arzu.theme";
  var current = "light";
  var transitionTimer = null;
  var root = document.documentElement;
  function finishTransition() {
    window.clearTimeout(transitionTimer);
    transitionTimer = null;
    root.classList.remove("theme-changing");
  }
  function beginTransition() {
    finishTransition();
    try {
      if (!document.body || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    } catch (_) { return; }
    root.classList.add("theme-changing");
    // Settle the transition rules before updating the palette; no page snapshot or rerender.
    root.getBoundingClientRect();
    transitionTimer = window.setTimeout(finishTransition, 400);
  }
  try {
    var saved = window.localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light") current = saved;
  } catch (_) {
    /* The theme remains usable without persistence. */
  }
  function apply(theme, persist, animate) {
    if (theme !== "dark" && theme !== "light")
      throw new Error("Неизвестная тема оформления.");
    if (theme !== current && animate) beginTransition();
    else if (!animate) finishTransition();
    current = theme;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    var themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = theme === "dark" ? "#151a22" : "#f5f6f9";
    if (persist) {
      try {
        window.localStorage.setItem(KEY, theme);
      } catch (_) {}
    }
    window.dispatchEvent(new CustomEvent("arzu:theme", { detail: theme }));
    return theme;
  }
  window.ARZUTheme = {
    get: function () {
      return current;
    },
    set: function (theme) {
      return apply(theme, true, true);
    },
    toggle: function () {
      return apply(current === "light" ? "dark" : "light", true, true);
    },
  };
  window.addEventListener("storage", function (event) {
    if (event.key === KEY)
      apply(event.newValue === "dark" ? "dark" : "light", false, true);
  });
  apply(current, false);
})();
