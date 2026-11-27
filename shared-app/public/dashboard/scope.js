(function () {
  "use strict";
  const departments = ["production", "warehouse", "sales", "finance"];
  const views = { finance: ["sales", "finance"], production: ["production"], warehouse: ["warehouse"] };
  function options(view) { return [...(Object.prototype.hasOwnProperty.call(views, view) ? views[view] : departments)]; }
  function normalize(view, dept) {
    const available = options(view);
    return available.length === 1 ? available[0] : available.includes(dept) ? dept : "all";
  }
  function selected(view, dept) {
    const normalized = normalize(view, dept);
    return normalized === "all" ? options(view) : [normalized];
  }
  function financeSeries(dept) {
    return dept === "sales" ? ["revenue"] : dept === "finance" ? ["receipts", "payments"] : dept === "all" ? ["revenue", "receipts", "payments"] : [];
  }
  function defaultSeries(dept) {
    return { revenue: dept === "all" || dept === "sales", receipts: dept === "all" || dept === "finance", payments: dept === "finance" };
  }
  window.ARZUScope = Object.freeze({ options, normalize, selected, financeSeries, defaultSeries });
})();
