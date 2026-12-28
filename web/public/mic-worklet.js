// Runs on the audio thread. Turns microphone samples into 40 ms blocks of 16-bit audio.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Int16Array(640); this.n = 0; }
  process([[input]]) {
    if (!input) return true;
    for (const s of input) {
      this.block[this.n++] = Math.max(-1, Math.min(1, s)) * 32767;
      if (this.n === this.block.length) {
        this.port.postMessage(this.block.buffer.slice(0));
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
