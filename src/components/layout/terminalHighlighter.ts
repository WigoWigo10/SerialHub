import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { logicalLines, type BufferRow } from "../../lib/terminalSearch";
import { highlightRanges, type CompiledHighlight, type HighlightColor } from "../../lib/terminalHighlight";

export type HighlightPalette = Record<HighlightColor, { background: string; foreground: string }>;

/**
 * Pinta linhas do xterm com decorações, sem alterar o texto. `repaint` refaz
 * tudo o que está retido; `paintNew` continua da última linha ainda incompleta.
 */
export class TerminalHighlighter {
  private decorations = new Set<IDecoration>();
  /** Início da linha lógica ainda incompleta; acompanha o descarte do scrollback. */
  private resume: IMarker | undefined;
  private rules: readonly CompiledHighlight[] = [];
  private palette: HighlightPalette | undefined;

  constructor(private readonly term: Terminal) {}

  /** Troca regras/paleta e repinta tudo. `palette` indefinida desliga a pintura (ex.: HEX). */
  configure(rules: readonly CompiledHighlight[], palette: HighlightPalette | undefined) {
    this.rules = rules;
    this.palette = palette;
    this.repaint();
  }

  repaint() {
    this.clear();
    this.paint(0);
  }

  paintNew() {
    if (!this.active()) return;
    const start = this.resume && !this.resume.isDisposed ? this.resume.line : 0;
    this.paint(start);
  }

  clear() {
    for (const decoration of this.decorations) decoration.dispose();
    this.decorations.clear();
    this.resume?.dispose();
    this.resume = undefined;
  }

  dispose() { this.clear(); }

  private active() {
    return Boolean(this.palette) && this.rules.length > 0
      && typeof this.term.registerDecoration === "function" && Boolean(this.term.buffer);
  }

  private paint(from: number) {
    if (!this.active()) return;
    const palette = this.palette!;
    const buffer = this.term.buffer.active;
    const cursorRow = buffer.baseY + buffer.cursorY;
    if (from > cursorRow) return;
    const rows: BufferRow[] = [];
    for (let index = from; index <= cursorRow; index++) {
      const line = buffer.getLine(index);
      rows.push({ text: line?.translateToString(true) ?? "", wrapped: index > from && Boolean(line?.isWrapped) });
    }
    const lines = logicalLines(rows);
    if (lines.length === 0) return;
    const rowCount = (index: number) => (index + 1 < lines.length ? lines[index + 1].row : rows.length) - lines[index].row;
    // A linha do cursor ainda pode receber bytes; só é pintada depois de concluída.
    for (const range of highlightRanges(lines, rowCount, this.rules, false)) {
      const marker = this.term.registerMarker(from + range.row - cursorRow);
      if (!marker) continue;
      const colors = palette[range.color];
      const decoration = this.term.registerDecoration({
        marker, x: 0, width: this.term.cols, height: range.rows, layer: "bottom",
        backgroundColor: colors.background, foregroundColor: colors.foreground,
      });
      if (!decoration) { marker.dispose(); continue; }
      this.decorations.add(decoration);
      // Linhas descartadas do scrollback descartam o marcador e a decoração.
      decoration.onDispose(() => { this.decorations.delete(decoration); marker.dispose(); });
    }
    this.resume?.dispose();
    this.resume = this.term.registerMarker(from + lines[lines.length - 1].row - cursorRow);
  }
}
