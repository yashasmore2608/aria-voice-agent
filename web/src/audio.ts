// Microphone in and Aria's voice out. No React here.

export class MicError extends Error {}

export async function openMic(onBlock: (pcm: ArrayBuffer) => void) {
  if (!navigator.mediaDevices) throw new MicError('This page needs https to use the microphone.');
  let stream: MediaStream;
  try {
    // Echo cancellation stops Aria from hearing herself through the speakers.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
  } catch (err) {
    const name = (err as DOMException).name;
    if (name === 'NotAllowedError') throw new MicError('The microphone is blocked. Click the icon to the left of the address bar, allow the microphone, then start the call again.');
    if (name === 'NotFoundError') throw new MicError('No microphone was found. Plug one in and start the call again.');
    throw new MicError('The microphone could not be opened. Another app may be using it.');
  }
  const ctx = new AudioContext({ sampleRate: 16_000 });
  await ctx.audioWorklet.addModule('/mic-worklet.js');
  const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
  let muted = false;
  node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
    // When muted, send silence rather than nothing, so the recogniser stays connected.
    onBlock(muted ? new ArrayBuffer(data.byteLength) : data);
  };
  ctx.createMediaStreamSource(stream).connect(node);
  return {
    mute(on: boolean) { muted = on; },
    close() { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); },
  };
}

interface PlayerEvents {
  started(replyId: number): void;
  finished(replyId: number): void;
  stopped(replyId: number, playedMs: number): void;
}

/** Plays Aria's audio as it streams in, piece after piece without gaps. */
export class Player {
  private ctx = new AudioContext({ sampleRate: 24_000 });
  private volume = this.ctx.createGain();
  private playing = new Set<AudioBufferSourceNode>();
  private replyId = 0;
  private startedAt = 0;
  private playUntil = 0;
  private lastPieceSent = false;
  private on: PlayerEvents;

  constructor(on: PlayerEvents) {
    this.on = on;
    this.volume.connect(this.ctx.destination);
    void this.ctx.resume();
  }

  begin(replyId: number) {
    this.replyId = replyId;
    this.startedAt = 0;
    this.lastPieceSent = false;
  }

  push(data: ArrayBuffer) {
    const samples = new Int16Array(data);
    const buffer = this.ctx.createBuffer(1, samples.length, 24_000);
    buffer.getChannelData(0).set(Float32Array.from(samples, (s) => s / 32768));
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.volume);
    const at = Math.max(this.playUntil, this.ctx.currentTime + 0.02);
    source.start(at);
    this.playUntil = at + buffer.duration;
    this.playing.add(source);
    source.onended = () => { this.playing.delete(source); this.checkFinished(); };
    if (!this.startedAt) { this.startedAt = at; this.on.started(this.replyId); }
  }

  end() { this.lastPieceSent = true; this.checkFinished(); }

  private checkFinished() {
    if (!this.lastPieceSent || this.playing.size) return;
    this.lastPieceSent = false;
    this.on.finished(this.replyId);
  }

  /** Quieter while the customer might be interrupting, back to normal if it was only noise. */
  duck(on: boolean) { this.volume.gain.setTargetAtTime(on ? 0.22 : 1, this.ctx.currentTime, 0.04); }

  stop() {
    if (this.playing.size) this.on.stopped(this.replyId, Math.max(0, (this.ctx.currentTime - this.startedAt) * 1000));
    for (const s of this.playing) { s.onended = null; s.stop(); }
    this.playing.clear();
    this.playUntil = 0;
    this.lastPieceSent = false;
    this.duck(false);
  }

  close() { this.stop(); void this.ctx.close(); }
}
