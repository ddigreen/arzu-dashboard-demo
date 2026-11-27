(function () {
  "use strict";

  // Own only temporary presentation state. The app owns navigation, permissions and data.
  function create(host) {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const easing = "cubic-bezier(.22,.61,.36,1)";
    let current = null;

    function release(job) {
      job.animations.forEach(animation => animation.cancel());
      job.animations = [];
      if (!job.stage) return;
      job.stage.style.height = "";
      job.stage.style.opacity = "";
      job.stage.inert = job.wasInert;
      job.stage.removeAttribute("aria-busy");
      delete job.stage.dataset.motionPhase;
    }
    function cancel() {
      const previous = current;
      current = null;
      if (previous) release(previous);
    }
    function finish() {
      const previous = current;
      cancel();
      if (previous?.phase === "leaving") previous.commit();
    }
    function own(job, stage, phase) {
      job.stage = stage;
      job.phase = phase;
      job.wasInert = stage.inert;
      stage.inert = true;
      stage.setAttribute("aria-busy", "true");
      stage.dataset.motionPhase = phase;
    }
    async function change(commit) {
      // While the old view is fading, coalesce changes to the latest selection.
      if (current?.phase === "leaving") {
        current.commit = commit;
        return;
      }
      const stage = host.stage();
      const height = stage?.getBoundingClientRect().height;
      const opacity = stage ? window.getComputedStyle(stage).opacity : "1";
      cancel();
      if (!stage || !height || preference?.matches || typeof stage.animate !== "function") {
        commit();
        return;
      }
      const job = {commit, stage: null, animations: []};
      current = job;
      own(job, stage, "leaving");
      stage.style.height = height + "px";
      try {
        const exit = stage.animate([{opacity}, {opacity: 0}], {
          duration: 200, easing: "ease-in-out", fill: "both",
        });
        job.animations.push(exit);
        await exit.finished;
        if (current !== job) return;

        // Replace data only after the old content has fully disappeared.
        release(job);
        const committed = job.commit();
        if (current !== job) return;
        if (committed === false) { current = null; return; }
        const next = host.stage();
        const content = host.content ? host.content(next) : next?.querySelector(".department-content");
        if (!next || !content) { current = null; return; }
        own(job, next, "entering");
        next.style.height = height + "px";
        next.style.opacity = "0";
        const targetHeight = content.getBoundingClientRect().height;
        const enter = next.animate([{opacity: 0}, {opacity: 1}], {
          duration: 360, easing, fill: "both",
        });
        const resize = next.animate([{height: height + "px"}, {height: targetHeight + "px"}], {
          duration: 420, easing, fill: "both",
        });
        job.animations.push(enter, resize);
        await Promise.all(job.animations.map(animation => animation.finished));
        if (current === job) { current = null; release(job); }
      } catch {
        // Navigation/session cleanup cancels promises; an unsupported animation settles safely.
        if (current === job) finish();
      }
    }
    window.addEventListener("resize", finish);
    preference?.addEventListener?.("change", finish);
    return {change, cancel, finish, get active() { return current !== null; }};
  }
  window.ARZUViewMotion = {create};
})();
