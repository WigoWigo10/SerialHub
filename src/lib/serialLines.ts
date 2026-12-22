/** Maior linha avaliada; linhas maiores são descartadas e contadas. */
export const LINE_MAX_BYTES = 8192;

/**
 * Junta leituras Serial em linhas completas (CR, LF ou CRLF, inclusive CRLF
 * dividido entre leituras). O trecho depois do último fim de linha espera a
 * próxima leitura: uma leitura não é uma mensagem completa.
 */
export class SerialLineSplitter {
  private readonly buffer: Uint8Array;
  private length = 0;
  private skipLine = false;
  private afterCr = false;
  overlong = 0;

  constructor(private readonly onLine: (text: string) => void, maxBytes = LINE_MAX_BYTES) {
    this.buffer = new Uint8Array(maxBytes);
  }

  receive(bytes: Uint8Array) {
    for (const byte of bytes) {
      if (byte === 10 || byte === 13) {
        if (byte === 10 && this.afterCr) { this.afterCr = false; continue; }
        this.afterCr = byte === 13;
        if (!this.skipLine) this.onLine(new TextDecoder().decode(this.buffer.subarray(0, this.length)));
        this.length = 0;
        this.skipLine = false;
      } else {
        this.afterCr = false;
        if (this.skipLine) continue;
        if (this.length >= this.buffer.length) { this.skipLine = true; this.overlong++; }
        else this.buffer[this.length++] = byte;
      }
    }
  }

  /** Descarta a linha incompleta (troca de sessão). */
  reset() {
    this.length = 0;
    this.skipLine = false;
    this.afterCr = false;
  }
}
