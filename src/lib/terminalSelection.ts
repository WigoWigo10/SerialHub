interface LineSelection {
  anchor: number;
  active: number;
}

interface LineRange {
  first: number;
  last: number;
}

export function extendTerminalSelection(
  direction: -1 | 1,
  visible: LineRange,
  lastLine: number,
  current?: LineRange,
  previous?: LineSelection,
): LineSelection {
  if (!current) {
    const line = Math.min(direction === -1 ? visible.last : visible.first, lastLine);
    return { anchor: line, active: line };
  }

  // The terminal returns the ordered range. Keep the moving end for keyboard selections.
  const continues = previous && current.first === Math.min(previous.anchor, previous.active)
    && current.last === Math.max(previous.anchor, previous.active);
  const anchor = continues ? previous.anchor : direction === -1 ? current.last : current.first;
  const active = continues ? previous.active : direction === -1 ? current.first : current.last;
  return { anchor, active: Math.max(0, Math.min(lastLine, active + direction)) };
}
