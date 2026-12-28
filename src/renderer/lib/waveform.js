const BUCKETS = 2000;
const BAR = 2;
const GAP = 1;
const MP3_SLICE = 6 * 1024 * 1024;
const MAX_WHOLE_SECONDS = 40 * 60;

/** Waveform clicável: barras espelhadas, trecho tocado na cor de destaque. */
export class Waveform {
  constructor(canvas, onSeek) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.peaks = null;
    this.progress = 0;
    this.hover = null;
    this.enabled = false;
    this.dragging = false;
    this.duration = 0;
    this.format = (seconds) => `${seconds}`;
    this.lastKey = '';

    const at = (e) => {
      const r = canvas.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button || !this.enabled) return;
      canvas.setPointerCapture(e.pointerId);
      this.dragging = true;
      this.hover = at(e);
      this.draw();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.enabled) return;
      this.hover = at(e);
      this.draw();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.progress = at(e);
      onSeek(this.progress);
      this.draw();
    });
    canvas.addEventListener('pointercancel', () => { this.dragging = false; });
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.draw();
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.resize());
  }

  resize() {
    const dpr = devicePixelRatio || 1;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Resolve a variável CSS para uma cor que o canvas entenda.
    const probe = document.createElement('i');
    document.body.append(probe);
    this.colors = ['--primary', '--wave', '--foreground'].map((v) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color;
    });
    probe.remove();
    this.layout();
  }

  setPeaks(peaks, enabled) {
    this.peaks = peaks;
    this.enabled = enabled;
    this.hover = null;
    this.layout();
  }

  setProgress(p) {
    this.progress = p;
    // Só redesenha quando a mudança seria visível.
    if (Math.round(p * this.w) !== this.drawn) this.draw();
  }

  layout() {
    const n = Math.max(1, Math.floor((this.w + GAP) / (BAR + GAP)));
    this.bars = new Float32Array(n);
    if (this.peaks) {
      for (let i = 0; i < n; i++) {
        const a = Math.floor((i * this.peaks.length) / n);
        const b = Math.max(a + 1, Math.floor(((i + 1) * this.peaks.length) / n));
        let sum = 0;
        for (let j = a; j < b; j++) sum += this.peaks[j];
        this.bars[i] = (sum / (b - a) / 255) ** 1.3;
      }
    }
    this.draw();
  }

  draw() {
    const { ctx, w, h, bars } = this;
    if (!w || !bars) return;
    const [accent, base, text] = this.colors;
    ctx.clearRect(0, 0, w, h);
    const mid = Math.round(h * 0.66);
    const played = this.progress * w;
    const cursor = this.hover === null ? null : this.hover * w;
    this.drawn = Math.round(played);

    for (let i = 0; i < bars.length; i++) {
      const x = i * (BAR + GAP);
      const up = Math.max(1.5, bars[i] * (mid - 2));
      const down = Math.max(1, bars[i] * (h - mid - 3));
      const isPlayed = x < played;
      // Entre a posição atual e o cursor: prévia do salto.
      const preview = cursor !== null && (x < cursor) !== isPlayed;
      ctx.fillStyle = isPlayed || preview ? accent : base;
      ctx.globalAlpha = preview ? 0.5 : 1;
      ctx.fillRect(x, mid - up, BAR, up);
      ctx.globalAlpha *= 0.42;
      ctx.fillRect(x, mid + 1, BAR, down);
    }
    ctx.globalAlpha = 1;
    if (cursor !== null) {
      ctx.fillStyle = text;
      ctx.fillRect(Math.min(w - 1, cursor), 0, 1, h);
      if (this.duration) {
        const label = this.format(this.hover * this.duration);
        ctx.font = '600 11px "Inter Variable", sans-serif';
        const tw = ctx.measureText(label).width;
        const lx = cursor + tw + 12 > w ? cursor - tw - 12 : cursor + 2;
        ctx.beginPath();
        ctx.roundRect(lx, 0, tw + 10, 17, 5);
        ctx.fill();
        ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
        ctx.fillText(label, lx + 5, 12.5);
      }
    }
  }
}

// ---- Waveform de formatos comprimidos (MP3, FLAC, AAC, OGG) ----

/** Soma dos quadrados por fatias de tempo, para depois reduzir a BUCKETS barras. */
function energies(buffer, step) {
  const out = new Float64Array(Math.ceil(buffer.length / step));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[(i / step) | 0] += d[i] * d[i];
  }
  const n = step * buffer.numberOfChannels;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

/**
 * Decodifica em 8 kHz para gastar pouca memória. MP3 é lido em fatias, então até um set de
 * várias horas funciona. Os demais formatos precisam do arquivo inteiro e têm limite de duração.
 */
export async function decodePeaks(url, ext, duration, isCancelled) {
  if (ext !== 'mp3' && duration > MAX_WHOLE_SECONDS) return null;
  const ctx = new OfflineAudioContext(1, 1, 8000);
  const parts = [];
  const decode = async (data) => parts.push(energies(await ctx.decodeAudioData(data), 200));

  if (ext === 'mp3') {
    for (let pos = 0, total = Infinity; pos < total; pos += MP3_SLICE) {
      const res = await fetch(url, { headers: { Range: `bytes=${pos}-${pos + MP3_SLICE - 1}` } });
      if (res.status !== 206) break;
      total = Number(res.headers.get('Content-Range').split('/')[1]);
      const data = await res.arrayBuffer();
      if (isCancelled()) return null;
      try {
        await decode(data);
      } catch (err) {
        if (total <= MP3_SLICE) throw err; // fatia só com capa ou restos: ignora
      }
      if (isCancelled()) return null;
    }
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Arquivo indisponível');
    const data = await res.arrayBuffer();
    if (isCancelled()) return null;
    await decode(data);
  }

  const total = parts.reduce((s, p) => s + p.length, 0);
  if (!total) return null;
  const all = new Float64Array(total);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  const rms = new Float64Array(BUCKETS);
  let max = 0;
  for (let i = 0; i < BUCKETS; i++) {
    const a = Math.floor((i * total) / BUCKETS);
    const b = Math.max(a + 1, Math.floor(((i + 1) * total) / BUCKETS));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j];
    rms[i] = Math.sqrt(sum / (b - a));
    max = Math.max(max, rms[i]);
  }
  return Uint8Array.from(rms, (v) => (max ? Math.round((v / max) * 255) : 0));
}
