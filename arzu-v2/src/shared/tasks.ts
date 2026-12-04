// Task progress is derived from ordinary daily reports. Workers never have to link
// a report to a task: output of an item is counted towards open tasks for that item
// whose window includes the report date, earliest deadline first. Output that does
// not fit any task is "outside tasks". Reports therefore work the same with or
// without published tasks.

export interface AllocTaskLine {
  key: string;
  itemId: string;
  pieces: number;
  /** First day the task counts output (inclusive). */
  start: string;
  /** Last day it counts output (inclusive); null = open-ended. */
  end: string | null;
  /** Deadline used for priority; null = after all dated tasks. */
  due: string | null;
  /** Tie-breaker: creation order. */
  order: number;
}

export interface AllocOutput {
  date: string;
  itemId: string;
  pieces: number;
  approved: boolean;
}

export interface AllocResult {
  byLine: Map<string, { approved: number; pending: number }>;
  outside: { approved: number; pending: number };
}

export function allocateOutput(lines: AllocTaskLine[], outputs: AllocOutput[]): AllocResult {
  const byLine = new Map(lines.map(l => [l.key, { approved: 0, pending: 0 }]));
  const ordered = [...lines].sort((a, b) =>
    (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') || a.order - b.order);
  // Within a day, confirmed output fills tasks before output that may still change.
  const outs = [...outputs].sort((a, b) => a.date.localeCompare(b.date) || Number(b.approved) - Number(a.approved));
  const outside = { approved: 0, pending: 0 };
  for (const out of outs) {
    let left = out.pieces;
    for (const line of ordered) {
      if (left <= 0) break;
      if (line.itemId !== out.itemId || out.date < line.start || (line.end !== null && out.date > line.end)) continue;
      const got = byLine.get(line.key)!;
      const room = line.pieces - got.approved - got.pending;
      if (room <= 0) continue;
      const take = Math.min(room, left);
      if (out.approved) got.approved += take; else got.pending += take;
      left -= take;
    }
    if (left > 0) {
      if (out.approved) outside.approved += left; else outside.pending += left;
    }
  }
  return { byLine, outside };
}
