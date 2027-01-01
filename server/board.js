// Pyramida z 28 šestiúhelníků: řada r (0–6) má r + 1 polí.
export const ROWS = 7;
export const SIZE = 28;
const index = (r, c) => (r * (r + 1)) / 2 + c;

export const CELLS = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c <= r; c++) CELLS.push({ r, c });

export const NEIGHBORS = CELLS.map(({ r, c }) => [[r, c - 1], [r, c + 1], [r - 1, c - 1], [r - 1, c], [r + 1, c], [r + 1, c + 1]]
  .filter(([y, x]) => y >= 0 && y < ROWS && x >= 0 && x <= y).map(([y, x]) => index(y, x)));

// Vrátí souvislou skupinu polí spojující všechny tři strany, nebo null. Rohové pole patří ke dvěma stranám.
export function winningGroup(board, player) {
  const seen = new Set();
  for (let start = 0; start < SIZE; start++) {
    if (board[start] !== player || seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const cell of group) {
      for (const n of NEIGHBORS[cell]) if (board[n] === player && !seen.has(n)) { seen.add(n); group.push(n); }
    }
    const touches = (test) => group.some((i) => test(CELLS[i]));
    if (touches(({ c }) => c === 0) && touches(({ r, c }) => c === r) && touches(({ r }) => r === ROWS - 1)) return group;
  }
  return null;
}
