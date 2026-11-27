export function createData(today = new Date().toISOString().slice(0, 10)) {

  // Shared calculation rules. No synthetic reports or accounts are seeded.
  var DAY = 86400000;
  var OPENING_BALANCE = null;
  var DEPARTMENTS = ["production", "warehouse", "sales", "finance"];

  function parseDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return null;
    var time = Date.parse(value + "T00:00:00Z");
    if (
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== value
    )
      return null;
    return time;
  }

  function rangeDays(from, to) {
    var start = parseDay(from);
    var end = parseDay(to);
    if (start === null || end === null || start > end) return [];
    var result = [];
    for (var time = start; time <= end; time += DAY) {
      result.push(new Date(time).toISOString().slice(0, 10));
    }
    return result;
  }

  function valueOf(report, field) {
    var value = report && report.values && report.values[field];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }

  function seed() {
    return { schemaVersion: 1, users: [], reports: [], invoices: [], events: [],
      settings: { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null } };
  }

  function aggregate(reports, from, to, dept, settings) {
    dept = dept || "all";
    var days = rangeDays(from, to);
    var validDepartment = dept === "all" || DEPARTMENTS.indexOf(dept) !== -1;
    var input = Array.isArray(reports) ? reports : [];
    var validRange = days.length > 0 && validDepartment;
    var inRange = validRange
      ? input.filter(function (report) {
          return (
            report &&
            DEPARTMENTS.indexOf(report.dept) !== -1 &&
            parseDay(report.date) !== null &&
            report.date >= from &&
            report.date <= to &&
            (dept === "all" || report.dept === dept)
          );
        })
      : [];
    var approved = inRange.filter(function (report) {
      return report.status === "approved";
    });
    var totals = {
      revenue: 0,
      cost: 0,
      receipts: 0,
      payments: 0,
      output: 0,
      defects: 0,
      raw: 0,
    };
    var byDate = {};
    var slots = {};
    approved.forEach(function (report) {
      (byDate[report.date] || (byDate[report.date] = [])).push(report);
      slots[report.date + ":" + report.dept] = true;
      var fields =
        report.dept === "sales"
          ? ["revenue", "cost"]
          : report.dept === "finance"
            ? ["receipts", "payments"]
            : report.dept === "production"
              ? ["output", "defects", "raw"]
              : [];
      fields.forEach(function (field) {
        totals[field] += valueOf(report, field);
      });
    });

    var balance = settings && typeof settings.openingBalance === "number" ? settings.openingBalance : OPENING_BALANCE;
    var lastStock = null;
    if (parseDay(to) !== null) {
      input.forEach(function (report) {
        if (
          !report ||
          report.status !== "approved" ||
          parseDay(report.date) === null ||
          report.date > to
        )
          return;
        if (report.dept === "finance" && balance !== null)
          balance += valueOf(report, "receipts") - valueOf(report, "payments");
        if (
          report.dept === "warehouse" &&
          (!lastStock || report.date >= lastStock.date)
        )
          lastStock = report;
      });
    }

    var expectedCount = validRange
      ? days.length * (dept === "all" ? DEPARTMENTS.length : 1)
      : 0;
    var series = days.map(function (date) {
      var entries = byDate[date] || [];
      var row = {
        date: date,
        revenue: null,
        receipts: null,
        payments: null,
        output: null,
        defects: null,
        plan: settings && typeof settings.dailyPlan === "number" ? settings.dailyPlan : null,
        hasSales: false,
        hasFinance: false,
        hasProduction: false,
      };
      entries.forEach(function (report) {
        if (report.dept === "sales") {
          row.hasSales = true;
          row.revenue =
            (row.revenue === null ? 0 : row.revenue) +
            valueOf(report, "revenue");
        } else if (report.dept === "finance") {
          row.hasFinance = true;
          row.receipts =
            (row.receipts === null ? 0 : row.receipts) +
            valueOf(report, "receipts");
          row.payments =
            (row.payments === null ? 0 : row.payments) +
            valueOf(report, "payments");
        } else if (report.dept === "production") {
          row.hasProduction = true;
          row.output =
            (row.output === null ? 0 : row.output) + valueOf(report, "output");
          row.defects =
            (row.defects === null ? 0 : row.defects) +
            valueOf(report, "defects");
        }
      });
      return row;
    });

    return Object.assign(totals, {
      balance: balance,
      stock: lastStock ? valueOf(lastStock, "stock") : null,
      coverage: expectedCount
        ? Math.round((Object.keys(slots).length / expectedCount) * 1000) / 10
        : 0,
      approvedCount: approved.length,
      expectedCount: expectedCount,
      series: series,
      pending: inRange.filter(function (report) {
        return report.status === "submitted";
      }),
      returnCount: inRange.filter(function (report) {
        return report.status === "returned";
      }).length,
    });
  }

  return { seed: seed, aggregate: aggregate, rangeDays: rangeDays, today };
}
