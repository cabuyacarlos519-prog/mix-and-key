const NOTES = [
  'Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa',
  'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'
];

const CAM_MINOR = [
  '5A', '12A', '7A', '2A', '9A', '4A',
  '11A', '6A', '1A', '8A', '3A', '10A'
];

const CAM_MAJOR = [
  '8B', '3B', '10B', '5B', '12B', '7B',
  '2B', '9B', '4B', '11B', '6B', '1B'
];

export type Analysis = {
  bpm: number;
  key: string;
  camelot: string;
  duration: number;
  confidence: number;
};

// FFT radix-2
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;

    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = -2 * Math.PI / len;
    const wr0 = Math.cos(angle);
    const wi0 = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;

      for (let j = 0; j < len / 2; j++) {
        const u = i + j;
        const v = u + len / 2;

        const tr = re[v] * wr - im[v] * wi;
        const ti = re[v] * wi + im[v] * wr;

        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;

        const nextWr = wr * wr0 - wi * wi0;
        wi = wr * wi0 + wi * wr0;
        wr = nextWr;
      }
    }
  }
}

export async function analyze(file: Blob): Promise<Analysis> {
  const AudioCtx =
    window.AudioContext ||
    (window as any).webkitAudioContext;

  if (!AudioCtx) {
    throw new Error('Audio no compatible');
  }

  const ctx = new AudioCtx();

  let buf: AudioBuffer;

  try {
    buf = await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    await ctx.close();
  }

  const sr = buf.sampleRate;
  const n = buf.length;
  const mono = new Float32Array(n);

  for (let c = 0; c < buf.numberOfChannels; c++) {
    const channel = buf.getChannelData(c);

    for (let i = 0; i < n; i++) {
      mono[i] += channel[i] / buf.numberOfChannels;
    }
  }

  // BPM: envolvente de energía y autocorrelación
  const hop = 512;
  const win = 1024;
  const env: number[] = [];
  let previous = 0;

  for (let p = 0; p < n; p += hop) {
    let energy = 0;
    let count = 0;

    for (let j = 0; j < win && p + j < n; j += 4) {
      const x = mono[p + j];
      energy += x * x;
      count++;
    }

    const rms = Math.sqrt(energy / Math.max(1, count));
    env.push(Math.max(0, rms - previous));
    previous = rms;
  }

  const minLag = Math.max(1, Math.floor(60 * sr / (220 * hop)));
  const maxLag = Math.min(
    env.length - 2,
    Math.ceil(60 * sr / (40 * hop))
  );

  const scores: number[] = [];

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let a = 0;
    let b = 0;

    for (let i = lag; i < env.length; i++) {
      const x = env[i];
      const y = env[i - lag];

      sum += x * y;
      a += x * x;
      b += y * y;
    }

    scores.push(sum / Math.sqrt(a * b || 1));
  }

  let bestLag = minLag;
  let bestScore = -1;

  for (let i = 0; i < scores.length; i++) {
    if (scores[i] > bestScore) {
      bestScore = scores[i];
      bestLag = minLag + i;
    }
  }

  let bpm = 60 * sr / (bestLag * hop);

  // Ajuste convencional para tempos habituales de DJ
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;

  // Tonalidad: análisis espectral FFT real
  const fftSize = 8192;
  const chroma = new Float64Array(12);
  const hann = new Float64Array(fftSize);

  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 - 0.5 * Math.cos(
      2 * Math.PI * i / (fftSize - 1)
    );
  }

  const frameCount = Math.max(
    1,
    Math.min(48, Math.ceil(n / 4096))
  );

  for (let f = 0; f < frameCount; f++) {
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);

    const start = Math.max(
      0,
      Math.min(n - 1, Math.floor(
        f * Math.max(0, n - fftSize) /
        Math.max(1, frameCount - 1)
      ))
    );

    for (let j = 0; j < fftSize; j++) {
      const sample = start + j < n ? mono[start + j] : 0;
      re[j] = sample * hann[j];
    }

    fft(re, im);

    for (let k = 1; k < fftSize / 2; k++) {
      const hz = k * sr / fftSize;

      if (hz < 55 || hz > 2000) continue;

      const magnitude = Math.sqrt(
        re[k] * re[k] + im[k] * im[k]
      );

      const midi = Math.round(
        69 + 12 * Math.log2(hz / 440)
      );

      const pitch = ((midi % 12) + 12) % 12;

      chroma[pitch] += magnitude;
    }
  }

  const major = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09,
    2.52, 5.19, 2.39, 3.66, 2.29, 2.88
  ];

  const minor = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53,
    2.54, 4.75, 3.98, 2.69, 3.34, 3.17
  ];

  const corr = (profile: number[], shift: number) => {
    let x = 0, y = 0;
    let xx = 0, yy = 0, xy = 0;

    for (let i = 0; i < 12; i++) {
      const a = chroma[i];
      const b = profile[(i - shift + 12) % 12];

      x += a;
      y += b;
      xx += a * a;
      yy += b * b;
      xy += a * b;
    }

    return (xy - x * y / 12) /
      Math.sqrt(
        (xx - x * x / 12) *
        (yy - y * y / 12) || 1
      );
  };

  let top = {
    value: -Infinity,
    root: 0,
    isMinor: false
  };

  let second = -Infinity;

  for (let root = 0; root < 12; root++) {
    for (const isMinor of [false, true]) {
      const value = corr(
        isMinor ? minor : major,
        root
      );

      if (value > top.value) {
        second = top.value;
        top = { value, root, isMinor };
      } else if (value > second) {
        second = value;
      }
    }
  }

  const key =
    NOTES[top.root] +
    (top.isMinor ? ' menor' : ' mayor');

  const camelot = (
    top.isMinor ? CAM_MINOR : CAM_MAJOR
  )[top.root];

  const rhythmConfidence = Math.max(
    0,
    Math.min(100, bestScore * 100)
  );

  const keyConfidence = Math.max(
    0,
    Math.min(100, (top.value - second) * 500)
  );

  const confidence = Math.round(
    rhythmConfidence * 0.5 +
    keyConfidence * 0.5
  );

  return {
    bpm: Number(bpm.toFixed(2)),
    key,
    camelot,
    duration: buf.duration,
    confidence
  };
}
