// Offline WebGL2 + Web Audio Reel Recorder with 9:16 Portrait Framing Guide
export class ArohaReelRecorder {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.fps = options.fps || 60;
    this.filePrefix = options.filePrefix || 'aroha-reel';
    this.getAudioTap = options.getAudioTap || null;
    this.onStateChange = options.onStateChange || null;

    this.recording = false;
    this.guideVisible = false;
    this.recorder = null;
    this.chunks = [];
    this.startMs = 0;
    this._timerId = null;
    this._audioDest = null;
    this._connectedSource = null;
    this._guideEl = null;
  }

  _pickMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  }

  toggleReelGuide() {
    this.guideVisible = !this.guideVisible;
    if (this.guideVisible) {
      if (!this._guideEl) {
        const el = document.createElement('div');
        el.id = 'arohaReelGuide';
        el.setAttribute('aria-hidden', 'true');
        Object.assign(el.style, {
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          height: '92vh',
          width: 'calc(92vh * 9 / 16)',
          maxWidth: '92vw',
          border: '1.5px dashed rgba(56, 189, 248, 0.72)',
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.32)',
          borderRadius: '14px',
          pointerEvents: 'none',
          zIndex: '5'
        });
        const tag = document.createElement('div');
        tag.textContent = '9:16 REEL FRAME';
        Object.assign(tag.style, {
          position: 'absolute',
          top: '8px',
          right: '10px',
          fontSize: '10px',
          letterSpacing: '0.08em',
          color: 'rgba(125, 211, 252, 0.9)',
          background: 'rgba(5, 8, 13, 0.65)',
          padding: '2px 6px',
          borderRadius: '4px'
        });
        el.appendChild(tag);
        document.body.appendChild(el);
        this._guideEl = el;
      }
      this._guideEl.style.display = 'block';
    } else if (this._guideEl) {
      this._guideEl.style.display = 'none';
    }
    return this.guideVisible;
  }

  start() {
    if (this.recording) return true;
    if (typeof MediaRecorder === 'undefined' || !this.canvas.captureStream) {
      throw new Error('MediaRecorder or canvas.captureStream unavailable in this browser');
    }

    const canvasStream = this.canvas.captureStream(this.fps);
    const tracks = [...canvasStream.getVideoTracks()];

    // Tap Web Audio graph if initialized (no extra speaker output)
    if (this.getAudioTap) {
      try {
        const tap = this.getAudioTap();
        if (tap && tap.audioCtx && tap.sourceNode && tap.audioCtx.createMediaStreamDestination) {
          if (!this._audioDest || this._audioDest.context !== tap.audioCtx) {
            this._audioDest = tap.audioCtx.createMediaStreamDestination();
            this._connectedSource = null;
          }
          if (this._connectedSource !== tap.sourceNode) {
            tap.sourceNode.connect(this._audioDest);
            this._connectedSource = tap.sourceNode;
          }
          tracks.push(...this._audioDest.stream.getAudioTracks());
        }
      } catch {}
    }

    const mixedStream = new MediaStream(tracks);
    const mimeType = this._pickMimeType();
    const opts = mimeType ? { mimeType, videoBitsPerSecond: 6000000 } : { videoBitsPerSecond: 6000000 };

    this.chunks = [];
    this.recorder = new MediaRecorder(mixedStream, opts);
    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${this.filePrefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      this.chunks = [];
    };

    this.recorder.start(250);
    this.recording = true;
    this.startMs = performance.now();
    this._timerId = setInterval(() => this._emit(), 250);
    this._emit();
    return true;
  }

  stop() {
    if (!this.recording) return false;
    this.recording = false;
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {}
    this._emit();
    return true;
  }

  toggle() {
    return this.recording ? !this.stop() : this.start();
  }

  get elapsedSec() {
    return this.recording ? Math.floor((performance.now() - this.startMs) / 1000) : 0;
  }

  _emit() {
    if (this.onStateChange) {
      this.onStateChange({ recording: this.recording, elapsedSec: this.elapsedSec });
    }
  }
}