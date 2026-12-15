// On phones a wide table becomes a stack of cards (styles.css, `.table-cards`). Each cell needs its
// column name to show it inside the card; instead of writing it by hand in every table, the names
// are copied from the table head whenever tables appear or change.

function label(table: HTMLTableElement) {
  const head = table.tHead?.rows[0];
  if (!head) return;
  const names: string[] = [];
  for (const th of Array.from(head.cells)) for (let i = 0; i < th.colSpan; i++) names.push(th.textContent?.trim() ?? '');
  const rows = [...Array.from(table.tBodies).flatMap(b => Array.from(b.rows)), ...Array.from(table.tFoot?.rows ?? [])];
  for (const row of rows) {
    let col = 0;
    for (const cell of Array.from(row.cells)) {
      const name = names[col] ?? '';
      if (cell.getAttribute('data-label') !== name) cell.setAttribute('data-label', name);
      col += cell.colSpan;
    }
  }
}

export function watchTableCards() {
  let frame = 0;
  const run = () => document.querySelectorAll<HTMLTableElement>('table.table-cards').forEach(label);
  // Only structure and text changes are watched, so setting the labels does not trigger it again.
  new MutationObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(run);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  run();
}
