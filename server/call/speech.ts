// Turns the model's text into something that sounds right when spoken.

/** Order IDs and tracking numbers are read out one character at a time. */
export function toSpeech(text: string): string {
  return text
    .replace(/\b(ORD|BD|DL)[-\s]?(\d+)\b/g, (_, prefix: string, digits: string) =>
      `${prefix.split('').join(' ')} ${digits.split('').join(' ')}`)
    .replace(/[*_#`~>]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Collects streamed text and releases it one whole sentence at a time. */
export class SentenceSplitter {
  private buffer = '';

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    // A sentence ends at . ! ? or the Hindi danda, followed by a space.
    // "ORD-103." mid-stream is safe because the space has not arrived yet.
    const end = /[.!?।]+["')\]]?\s+/g;
    let last = 0;
    for (let m = end.exec(this.buffer); m; m = end.exec(this.buffer)) {
      const candidate = this.buffer.slice(last, m.index + m[0].length).trim();
      if (candidate.length < 4 || /\b(Rs|Mr|Ms|Mrs|Dr|No)\.$/i.test(candidate)) continue;
      out.push(candidate);
      last = m.index + m[0].length;
    }
    this.buffer = this.buffer.slice(last);
    return out;
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest ? [rest] : [];
  }
}
