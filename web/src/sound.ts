let audio: AudioContext | undefined;

/** A bell, made of the tones a church bell has: hum, prime, minor third, fifth, octave and what rings above them. */
export function strike(loudness = 0.5) {
  try {
    audio ??= new AudioContext();
  } catch {
    return;
  }
  if (audio.state === "suspended") return void audio.resume().then(() => audio!.state === "running" && strike(loudness), () => {});
  const start = audio.currentTime + 0.02;
  const out = new GainNode(audio, { gain: loudness * 0.22 });
  out.connect(audio.destination);
  const partials: [number, number, number][] = [[0.5, 0.55, 7], [1, 0.8, 5], [1.19, 0.6, 3.6], [1.5, 0.35, 2.8], [2, 0.75, 2.4], [2.52, 0.3, 1.4], [3.01, 0.25, 1.1], [4.17, 0.18, 0.7], [5.43, 0.12, 0.4]];
  for (const [ratio, level, seconds] of partials) {
    const tone = new OscillatorNode(audio, { frequency: 294 * ratio, detune: (Math.random() - 0.5) * 6 });
    const fade = new GainNode(audio, { gain: 0 });
    fade.gain.setValueAtTime(0, start);
    fade.gain.linearRampToValueAtTime(level, start + 0.006);
    fade.gain.exponentialRampToValueAtTime(0.0004, start + seconds);
    tone.connect(fade).connect(out);
    tone.start(start);
    tone.stop(start + seconds);
  }
}
