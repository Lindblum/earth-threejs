// Stepping through a panel by the grid it's drawn in (threejs-ui README -> Panels: Stepping goes by the grid). The same file
// in every project that has it; change it in threejs-ui and copy it.

/**
 * Where a step goes ('up' | 'down' | 'left' | 'right') from cell `at` of `cells` (top to bottom as drawn, each { row,
 * x }), as over a grid: up / down to the next row, the control there nearest across (round from the bottom to the top,
 * and back); left / right along the row, stopping at its ends. Returns the cell's index.
 */
export function stepCell(cells, at, action) {
  const n = cells.length;
  const from = cells[at];
  const nearest = (list) => list.reduce((best, i) => (best < 0 || Math.abs(cells[i].x - from.x) < Math.abs(cells[best].x - from.x) ? i : best), -1);
  const inRow = (row) => cells.flatMap((c, i) => (c.row === row ? [i] : []));
  if (action === 'left' || action === 'right') {
    const side = action === 'left' ? -1 : 1;
    const to = nearest(inRow(from.row).filter((i) => (cells[i].x - from.x) * side > 0));
    return to < 0 ? at : to;
  }
  const by = action === 'up' ? -1 : 1;
  for (let k = 1; k < n; k++) {
    const { row } = cells[(at + by * k + n * k) % n];
    if (row !== from.row) return nearest(inRow(row));
  }
  return at;
}
