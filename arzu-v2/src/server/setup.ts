// "Первые шаги": what is already set up in a new installation, counted from the data itself.
import { DAILY_DEPTS } from '../shared/depts';
import type { SetupStatus } from '../shared/types';

interface PersonRow { id: string; status: string; password_scheme: string; permission: string | null; dept: string | null }

export async function setupStatus(db: D1Database): Promise<SetupStatus> {
  const [people, items, plans, openings, approved] = await db.batch([
    db.prepare(`SELECT u.id, u.status, u.password_scheme, g.permission, g.dept FROM users u LEFT JOIN grants g ON g.user_id = u.id`),
    db.prepare(`SELECT kind, count(*) AS n FROM items WHERE status = 'active' GROUP BY kind`),
    db.prepare('SELECT count(*) AS n FROM plans WHERE daily_pieces IS NOT NULL'),
    db.prepare('SELECT count(*) AS n FROM cash_openings'),
    db.prepare(`SELECT count(*) AS n FROM reports WHERE status = 'approved'`),
  ]);
  // Only switched-on people count; "waiting" = switched on but no password yet (link not used).
  const group = (test: (r: PersonRow) => boolean) => {
    const ids = new Map<string, boolean>();
    for (const r of people.results as unknown as PersonRow[]) {
      if (r.status === 'active' && test(r)) ids.set(r.id, r.password_scheme === 'none');
    }
    return { total: ids.size, waiting: [...ids.values()].filter(Boolean).length };
  };
  const count = (res: D1Result) => ((res.results[0] as { n: number } | undefined)?.n ?? 0);
  const byKind = new Map((items.results as Array<{ kind: string; n: number }>).map(r => [r.kind, r.n]));
  const everyone = group(() => true);
  return {
    directors: group(r => r.permission === 'review' && r.dept === '*'),
    staff: Object.fromEntries(DAILY_DEPTS.map(d => [d, group(r => r.permission === 'enter' && r.dept === d)])) as SetupStatus['staff'],
    accountants: group(r => r.permission === 'enter' && r.dept === 'accounting'),
    finishedItems: byKind.get('finished') ?? 0,
    materials: byKind.get('material') ?? 0,
    planSet: count(plans) > 0,
    openingSet: count(openings) > 0,
    waitingForLink: everyone.waiting,
    approvedReports: count(approved),
  };
}
