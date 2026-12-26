/**
 * The model ends an answer with one line, <next>question|question</next>, that the chat
 * window shows as buttons. This filter keeps that line out of the streamed text, even when
 * the tag arrives in pieces.
 */
const OPEN = "<next>";
const CLOSE = "</next>";
const MAX_QUESTIONS = 2;
const MAX_LENGTH = 90;

export class FollowUpFilter {
  private held = "";
  private inside = false;

  /** Takes the next piece of the answer and returns the part the visitor should see now. */
  push(piece: string): string {
    this.held += piece;
    if (this.inside) return "";
    const start = this.held.indexOf(OPEN);
    if (start >= 0) {
      const visible = this.held.slice(0, start);
      this.held = this.held.slice(start + OPEN.length);
      this.inside = true;
      return visible;
    }
    // Hold back an ending that could be the start of the tag.
    let keep = Math.min(OPEN.length - 1, this.held.length);
    while (keep > 0 && !OPEN.startsWith(this.held.slice(-keep))) keep -= 1;
    const visible = this.held.slice(0, this.held.length - keep);
    this.held = this.held.slice(this.held.length - keep);
    return visible;
  }

  /** Call once the answer has ended: any text still held back, and the questions. */
  end(): { text: string; next: string[] } {
    if (!this.inside) return { text: this.held, next: [] };
    const next = this.held.split(CLOSE)[0].split(/[|\n]/)
      .map((question) => question.trim())
      .filter((question) => question.length > 2 && question.length <= MAX_LENGTH);
    return { text: "", next: [...new Set(next)].slice(0, MAX_QUESTIONS) };
  }
}
