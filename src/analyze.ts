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
  // Análisis espectral con mayor resolución de frecuencias.
  const fftSize = 4096;
  const hop = 1024;
  const frameRate = sampleRate / hop;

  if (samples.length < fftSize * 10) {
    return { bpm: 0, confidence: 0 };
  }

  const previous = new Float32Array(fftSize / 2);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  const onset: number[] = [];

  const lowMin = Math.max(
    1,
    Math.floor(35 * fftSize / sampleRate)
  );

  const lowMax = Math.min(
    fftSize / 2 - 1,
    Math.ceil(180 * fftSize / sampleRate)
  );

  const midMin = Math.max(
    1,
    Math.floor(180 * fftSize / sampleRate)
  );

  const midMax = Math.min(
    fftSize / 2 - 1,
    Math.ceil(2000 * fftSize / sampleRate)
  );

  const highMin = Math.max(
    1,
    Math.floor(2000 * fftSize / sampleRate)
  );

  const highMax = Math.min(
    fftSize / 2 - 1,
    Math.ceil(8000 * fftSize / sampleRate)
  );

  for (
    let start = 0;
    start + fftSize <= samples.length;
    start += hop
  ) {
    re.fill(0);
    im.fill(0);

    for (let i = 0; i < fftSize; i++) {
      const window =
        0.5 -
        0.5 * Math.cos(
          (2 * Math.PI * i) / (fftSize - 1)
        );

      re[i] = samples[start + i] * window;
    }

    fft(re, im);

    let lowFlux = 0;
    let midFlux = 0;
    let highFlux = 0;

    let lowCount = 0;
    let midCount = 0;
    let highCount = 0;

    for (let bin = 1; bin < fftSize / 2; bin++) {
      const magnitude = Math.sqrt(
        re[bin] * re[bin] + im[bin] * im[bin]
      );

      const compressed = Math.log1p(magnitude);
      const difference = Math.max(
        0,
        compressed - previous[bin]
      );

      previous[bin] = compressed;

      if (bin >= lowMin && bin <= lowMax) {
        lowFlux += difference;
        lowCount++;
      } else if (bin >= midMin && bin <= midMax) {
        midFlux += difference;
        midCount++;
      } else if (bin >= highMin && bin <= highMax) {
        highFlux += difference;
        highCount++;
      }
    }

    const low = lowCount > 0 ? lowFlux / lowCount : 0;
    const mid = midCount > 0 ? midFlux / midCount : 0;
    const high = highCount > 0 ? highFlux / highCount : 0;

    // Da más importancia a graves y medios,
    // sin eliminar la información de los agudos.
    onset.push(
      low * 0.50 +
      mid * 0.35 +
      high * 0.15
    );
  }

  if (onset.length < 20) {
    return { bpm: 0, confidence: 0 };
  }

  const mean =
    onset.reduce((sum, value) => sum + value, 0) /
    onset.length;

  const centered = onset.map(value => value - mean);

  const energy =
    centered.reduce((sum, value) => sum + value * value, 0);

  if (energy < 0.000001) {
    return { bpm: 0, confidence: 0 };
  }

  const smoothed = centered.map((_, i) => {
    const a = centered[Math.max(0, i - 1)];
    const b = centered[i];
    const c = centered[Math.min(centered.length - 1, i + 1)];

    return (a + 2 * b + c) / 4;
  });

  // Se analiza un rango amplio para no excluir
  // tempos reales de reggaetón, guaracha y hard bounce.
  const minBpm = 50;
  const maxBpm = 210;

  const minLag = Math.max(
    2,
    Math.floor(frameRate * 60 / maxBpm)
  );

  const maxLag = Math.min(
    Math.ceil(frameRate * 60 / minBpm),
    Math.floor(smoothed.length / 2)
  );

  const scores: number[] = [];

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let energyA = 0;
    let energyB = 0;

    const count = smoothed.length - lag;

    for (let i = 0; i < count; i++) {
      const a = smoothed[i];
      const b = smoothed[i + lag];

      sum += a * b;
      energyA += a * a;
      energyB += b * b;
    }

    const denominator = Math.sqrt(energyA * energyB);

    scores[lag] = denominator > 0
      ? sum / denominator
      : 0;
  }

  const candidates: {
    bpm: number;
    score: number;
  }[] = [];

  for (let lag = minLag; lag <= maxLag; lag++) {
    const score = scores[lag] || 0;

    if (score <= 0) continue;

    const previousScore = scores[lag - 1] || 0;
    const nextScore = scores[lag + 1] || 0;

    const denominator =
      previousScore - 2 * score + nextScore;

    let adjustment = 0;

    if (Math.abs(denominator) > 0.000001) {
      adjustment = 0.5 *
        (previousScore - nextScore) /
        denominator;

      adjustment = Math.max(
        -0.5,
        Math.min(0.5, adjustment)
      );
    }

    const refinedLag = lag + adjustment;
    const bpm = 60 * frameRate / refinedLag;

    if (bpm < minBpm || bpm > maxBpm) continue;

    // Compara el pulso con sus posibles mitades y dobles.
    const halfScore = scores[Math.round(lag / 2)] || 0;
    const doubleScore = scores[lag * 2] || 0;

    const combinedScore =
      score * 0.70 +
      Math.max(0, halfScore) * 0.15 +
      Math.max(0, doubleScore) * 0.15;

    candidates.push({
      bpm,
      score: combinedScore
    });
  }

  if (candidates.length === 0) {
    return { bpm: 0, confidence: 0 };
  }

  candidates.sort((a, b) => b.score - a.score);

  const best = candidates[0];

  const nearby = candidates.filter(candidate =>
    Math.abs(candidate.bpm - best.bpm) < 1.5
  );

  const selectedScore = nearby.length > 0
    ? Math.max(...nearby.map(candidate => candidate.score))
    : best.score;

  const second = candidates.find(candidate =>
    Math.abs(candidate.bpm - best.bpm) > 3
  );

  const separation = second
    ? Math.max(0, selectedScore - second.score)
    : selectedScore;

  const confidence = Math.round(
    Math.max(
      0,
      Math.min(100, selectedScore * 75 + separation * 25)
    )
  );

  let finalBpm = best.bpm;

  // Conserva la normalización anterior.
  while (finalBpm < 70) {
    finalBpm *= 2;
  }

  while (finalBpm > 180) {
    finalBpm /= 2;
  }

  return {
    bpm: Math.round(finalBpm * 100) / 100,
    confidence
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
