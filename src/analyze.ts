const NOTES = [
  "Do", "Do#", "Re", "Re#", "Mi", "Fa",
  "Fa#", "Sol", "Sol#", "La", "La#", "Si"
];

const CAM_MINOR = [
  "5A", "12A", "7A", "2A", "9A", "4A",
  "11A", "6A", "1A", "8A", "3A", "10A"
];

const CAM_MAJOR = [
  "8B", "3B", "10B", "5B", "12B", "7B",
  "2B", "9B", "4B", "11B", "6B", "1B"
];

export type Analysis = {
  bpm: number;
  key: string;
  camelot: string;
  duration: number;
  confidence: number;
};

const MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09,
  2.52, 5.19, 2.39, 3.66, 2.29, 2.88
];

const MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.60, 3.53,
  2.54, 4.75, 3.98, 2.69, 3.34, 3.17
];

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;

  let j = 0;

  for (let i = 1; i < n; i++) {
    let bit = n >> 1;

    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }

    j ^= bit;

    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;

      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = -2 * Math.PI / len;
    const wlenRe = Math.cos(angle);
    const wlenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;

      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];

        const vRe =
          re[i + k + len / 2] * wr -
          im[i + k + len / 2] * wi;

        const vIm =
          re[i + k + len / 2] * wi +
          im[i + k + len / 2] * wr;

        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;

        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;

        const nextWr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nextWr;
      }
    }
  }
}

function correlation(a: number[], b: number[]) {
  const meanA = a.reduce((s, v) => s + v, 0) / a.length;
  const meanB = b.reduce((s, v) => s + v, 0) / b.length;

  let numerator = 0;
  let denominatorA = 0;
  let denominatorB = 0;

  for (let i = 0; i < a.length; i++) {
    const x = a[i] - meanA;
    const y = b[i] - meanB;

    numerator += x * y;
    denominatorA += x * x;
    denominatorB += y * y;
  }

  const denominator = Math.sqrt(
    denominatorA * denominatorB
  );

  return denominator > 0 ? numerator / denominator : 0;
}

function getKeyScores(chroma: number[]) {
  const results: {
    key: string;
    camelot: string;
    score: number;
    root: number;
    mode: "major" | "minor";
  }[] = [];

  for (let root = 0; root < 12; root++) {
    const major = MAJOR_PROFILE.map(
      (_, i) => MAJOR_PROFILE[(i - root + 12) % 12]
    );

    const minor = MINOR_PROFILE.map(
      (_, i) => MINOR_PROFILE[(i - root + 12) % 12]
    );

    results.push({
      key: `${NOTES[root]} mayor`,
      camelot: CAM_MAJOR[root],
      score: correlation(chroma, major),
      root,
      mode: "major"
    });

    results.push({
      key: `${NOTES[root]} menor`,
      camelot: CAM_MINOR[root],
      score: correlation(chroma, minor),
      root,
      mode: "minor"
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

function normalizeChroma(chroma: number[]) {
  const total = chroma.reduce((sum, value) => sum + value, 0);

  if (total <= 0) return chroma.map(() => 0);

  return chroma.map(value => value / total);
}

function analyzeSegment(
  samples: Float32Array,
  sampleRate: number,
  start: number,
  end: number
) {
  const fftSize = 8192;
  const chroma = new Array(12).fill(0);

  const segmentLength = Math.max(1, end - start);
  const frameCount: number = 10;

  for (let frame = 0; frame < frameCount; frame++) {
    const position =
      start +
      Math.floor(
        (segmentLength - fftSize) *
        (frameCount === 1 ? 0 : frame / (frameCount - 1))
      );

    const offset = Math.max(
      0,
      Math.min(samples.length - fftSize, position)
    );

    const re = new Float32Array(fftSize);
    const im = new Float32Array(fftSize);

    for (let i = 0; i < fftSize; i++) {
      const window =
        0.5 -
        0.5 * Math.cos(
          (2 * Math.PI * i) / (fftSize - 1)
        );

      re[i] = samples[offset + i] * window;
    }

    fft(re, im);

    const magnitudes = new Float32Array(fftSize / 2);

    for (let bin = 1; bin < fftSize / 2; bin++) {
      magnitudes[bin] = Math.sqrt(
        re[bin] * re[bin] + im[bin] * im[bin]
      );
    }

    for (let bin = 2; bin < fftSize / 2; bin++) {
      const frequency = (bin * sampleRate) / fftSize;

      if (frequency < 55 || frequency > 5000) continue;

      const midi = 69 + 12 * Math.log2(frequency / 440);
      const pitch = ((midi % 12) + 12) % 12;

      const lower = Math.floor(pitch);
      const fraction = pitch - lower;

      const current = magnitudes[bin];

      const left = magnitudes[Math.max(1, bin - 1)];
      const right = magnitudes[Math.min(
        magnitudes.length - 1,
        bin + 1
      )];

      const localAverage = (left + right) / 2;

      const contrast = Math.max(
        0,
        current - localAverage * 0.45
      );

      const weight =
        Math.sqrt(contrast) /
        Math.sqrt(Math.max(frequency, 100));

      chroma[lower % 12] += weight * (1 - fraction);
      chroma[(lower + 1) % 12] += weight * fraction;
    }
  }

  return normalizeChroma(chroma);
}

function detectKey(samples: Float32Array, sampleRate: number) {
  const fftSize = 8192;
  const segmentCount = 5;
  const segmentResults: number[][] = [];
  const combined = new Array(12).fill(0);

  const duration = samples.length / sampleRate;

  for (let segment = 0; segment < segmentCount; segment++) {
    const center = (segment + 0.5) / segmentCount;
    const width = 0.18;

    const startTime = Math.max(
      0,
      center - width / 2
    ) * duration;

    const endTime = Math.min(
      1,
      center + width / 2
    ) * duration;

    const start = Math.floor(startTime * sampleRate);
    const end = Math.floor(endTime * sampleRate);

    if (end - start < fftSize) continue;

    const chroma = analyzeSegment(
      samples,
      sampleRate,
      start,
      end
    );

    chroma.forEach((value, i) => {
      combined[i] += value;
    });

    segmentResults.push(chroma);
  }

  if (segmentResults.length === 0) {
    return {
      key: "No detectada",
      camelot: "--",
      confidence: 0
    };
  }

  const averageChroma = normalizeChroma(
    combined.map(value => value / segmentResults.length)
  );

  const overallScores = getKeyScores(averageChroma);
  const best = overallScores[0];
  const second = overallScores[1];

  let votes = 0;

  for (const segmentChroma of segmentResults) {
    const segmentBest = getKeyScores(segmentChroma)[0];

    if (
      segmentBest.root === best.root &&
      segmentBest.mode === best.mode
    ) {
      votes++;
    }
  }

  const agreement = votes / segmentResults.length;

  const margin = Math.max(
    0,
    best.score - second.score
  );

  const scoreStrength = Math.max(
    0,
    Math.min(1, (best.score + 0.1) / 0.7)
  );

  const confidence = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        agreement * 55 +
        Math.min(1, margin * 3) * 25 +
        scoreStrength * 20
      )
    )
  );

  return {
    key: best.key,
    camelot: best.camelot,
    confidence
  };
}

function detectBpm(samples: Float32Array, sampleRate: number) {
  const hop = 512;
  const windowSize = 1024;

  const envelope: number[] = [];

  for (
    let start = 0;
    start + windowSize < samples.length;
    start += hop
  ) {
    let energy = 0;

    for (let i = 0; i < windowSize; i++) {
      const value = samples[start + i];
      energy += value * value;
    }

    envelope.push(Math.sqrt(energy / windowSize));
  }

  if (envelope.length < 10) {
    return { bpm: 0, confidence: 0 };
  }

  const mean =
    envelope.reduce((sum, value) => sum + value, 0) /
    envelope.length;

  const centered = envelope.map(value => value - mean);

  const envelopeRate = sampleRate / hop;

  const minLag = Math.floor(envelopeRate * 60 / 180);
  const maxLag = Math.ceil(envelopeRate * 60 / 70);

  let bestLag = 0;
  let bestCorrelation = -Infinity;
  let secondCorrelation = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let count = 0;

    for (let i = 0; i < centered.length - lag; i++) {
      sum += centered[i] * centered[i + lag];
      count++;
    }

    const value = count > 0 ? sum / count : 0;

    if (value > bestCorrelation) {
      secondCorrelation = bestCorrelation;
      bestCorrelation = value;
      bestLag = lag;
    } else if (value > secondCorrelation) {
      secondCorrelation = value;
    }
  }

  if (bestLag === 0) {
    return { bpm: 0, confidence: 0 };
  }

  let bpm = 60 * envelopeRate / bestLag;

  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;

  const difference =
    bestCorrelation > 0
      ? Math.max(
          0,
          (bestCorrelation - Math.max(0, secondCorrelation)) /
          bestCorrelation
        )
      : 0;

  return {
    bpm: Math.round(bpm * 100) / 100,
    confidence: Math.round(
      Math.min(100, difference * 100)
    )
  };
}

export async function analyze(file: File): Promise<Analysis> {
  const AudioContextClass =
    window.AudioContext ||
    (window as typeof window & {
      webkitAudioContext?: typeof AudioContext;
    }).webkitAudioContext;

  if (!AudioContextClass) {
    throw new Error("Este navegador no soporta análisis de audio.");
  }

  const audioContext = new AudioContextClass();

  try {
    const arrayBuffer = await file.arrayBuffer();

    const audioBuffer = await audioContext.decodeAudioData(
      arrayBuffer
    );

    const sampleRate = audioBuffer.sampleRate;
    const length = audioBuffer.length;
    const channelCount = audioBuffer.numberOfChannels;

    const mono = new Float32Array(length);

    for (let channel = 0; channel < channelCount; channel++) {
      const data = audioBuffer.getChannelData(channel);

      for (let i = 0; i < length; i++) {
        mono[i] += data[i] / channelCount;
      }
    }

    const bpmResult = detectBpm(mono, sampleRate);
    const keyResult = detectKey(mono, sampleRate);

    return {
      bpm: bpmResult.bpm,
      key: keyResult.key,
      camelot: keyResult.camelot,
      duration: audioBuffer.duration,
      confidence: keyResult.confidence
    };
  } finally {
    await audioContext.close();
  }
}
