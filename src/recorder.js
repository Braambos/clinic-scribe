// Records the microphone in self-contained chunks (default 4 minutes) so that
// each piece can be transcribed while the session is still going, and a long
// session never hits the transcription service's file-size limit.

const CHUNK_MS = 4 * 60 * 1000;

function pickMime() {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
}

export class ChunkedRecorder {
  constructor({ onChunk, onLevel }) {
    this.onChunk = onChunk; // (blob, index, durationMs) => void
    this.onLevel = onLevel; // (0..1) => void
    this.index = 0;
    this.state = "idle";
    this.elapsedMs = 0;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.mime = pickMime();
    this._startLevelMeter();
    await this._acquireWakeLock();
    this.state = "recording";
    this._segmentStart = Date.now();
    this._startSegment();
  }

  _startSegment() {
    const rec = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
    const parts = [];
    const index = this.index++;
    const startMs = this.elapsed(); // recorded time when this part began
    rec.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
    rec.onstop = () => {
      const blob = new Blob(parts, { type: rec.mimeType || this.mime || "audio/webm" });
      const durationMs = Math.max(0, (rec._endMs ?? this.elapsed()) - startMs);
      if (blob.size > 2000) this.onChunk(blob, index, durationMs);
    };
    rec.start(1000);
    this.rec = rec;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._rotate(), CHUNK_MS);
  }

  _rotate() {
    if (this.state !== "recording") return;
    this.rec._endMs = this.elapsed();
    this.rec.stop();
    this._startSegment();
  }

  pause() {
    if (this.state !== "recording") return;
    this.elapsedMs += Date.now() - this._segmentStart;
    clearTimeout(this._timer);
    this.rec.pause();
    this.state = "paused";
  }

  resume() {
    if (this.state !== "paused") return;
    this._segmentStart = Date.now();
    this.rec.resume();
    this.state = "recording";
    this._timer = setTimeout(() => this._rotate(), CHUNK_MS);
  }

  elapsed() {
    return this.elapsedMs + (this.state === "recording" ? Date.now() - this._segmentStart : 0);
  }

  stop() {
    if (this.state === "idle") return;
    if (this.state === "recording") this.elapsedMs += Date.now() - this._segmentStart;
    clearTimeout(this._timer);
    this.state = "idle";
    if (this.rec && this.rec.state !== "inactive") {
      this.rec._endMs = this.elapsedMs;
      this.rec.stop();
    }
    this.stream.getTracks().forEach((t) => t.stop());
    cancelAnimationFrame(this._raf);
    if (this._audioCtx) this._audioCtx.close();
    if (this._wakeLock) this._wakeLock.release().catch(() => {});
  }

  _startLevelMeter() {
    try {
      this._audioCtx = new AudioContext();
      const src = this._audioCtx.createMediaStreamSource(this.stream);
      const analyser = this._audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        this.onLevel?.(Math.min(1, Math.sqrt(sum / data.length) * 4));
        this._raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* level meter is optional */
    }
  }

  // Keeps the screen on so Android doesn't suspend the recording.
  async _acquireWakeLock() {
    try {
      this._wakeLock = await navigator.wakeLock?.request("screen");
    } catch {
      /* not supported */
    }
  }
}
