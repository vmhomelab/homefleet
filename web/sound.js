// Geräusche für den Wandbildschirm: ruhige See und ein Nebelhorn bei neuen Ausfällen. Alles wird im Browser erzeugt, es gibt keine Tondateien.
export function createSound() {
  let c = null, sea = null, out = null, on = false;
  function start() {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return; c = new A(); out = c.createGain(); out.gain.value = 0; const limit = c.createDynamicsCompressor(); out.connect(limit).connect(c.destination); sea = c.createGain(); sea.gain.value = 0.5; sea.connect(out);
    // Braunes Rauschen als Schleife von zwölf Sekunden, die Enden sind überblendet.
    const n = c.sampleRate * 12, f = c.sampleRate, b = c.createBuffer(2, n, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch), r = new Float32Array(n + f); let v = 0; for (let i = 0; i < n + f; i++) { v = (v + 0.02 * (Math.random() * 2 - 1)) / 1.02; r[i] = v * 3.2; } for (let i = 0; i < n; i++) d[i] = i < f ? r[i] * Math.sqrt(i / f) + r[n + i] * Math.sqrt(1 - i / f) : r[i]; }
    // Drei Lagen: tiefes Grollen, dazu zwei Brandungen, die in eigenem Takt an- und abschwellen.
    for (const [freq, vol, beat, depth, rate] of [[180, 0.5, 0, 0, 1], [620, 0.2, 0.11, 0.15, 0.93], [1500, 0.09, 0.07, 0.08, 1.07]]) {
      const s = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; lp.type = 'lowpass'; lp.frequency.value = freq; g.gain.value = vol; s.connect(lp).connect(g).connect(sea); s.start(0, Math.random() * 11);
      if (beat) { const o = c.createOscillator(), k = c.createGain(); o.frequency.value = beat; k.gain.value = depth; o.connect(k).connect(g.gain); o.start(); }
    }
  }
  function horn() {
    if (!on || c?.state !== 'running') return false; const lp = c.createBiquadFilter(), g = c.createGain(), t0 = c.currentTime + 0.05; lp.type = 'lowpass'; lp.Q.value = 1.2; g.gain.value = 0; lp.connect(g).connect(out);
    const os = [[73.4, 0.5], [73.9, 0.4], [110.3, 0.28], [146.8, 0.12]].map(([f, v]) => { const o = c.createOscillator(), k = c.createGain(); o.type = 'sawtooth'; o.frequency.value = f; k.gain.value = v; o.connect(k).connect(lp); o.start(t0); o.stop(t0 + 8); return [o, f]; });
    // Zwei Stöße. Am Anfang öffnet sich der Ton, am Ende sackt er etwas ab.
    for (const [a, len] of [[0, 2.4], [3.6, 3.2]]) { const s = t0 + a, e = s + len; g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.55, s + 0.28); g.gain.setValueAtTime(0.55, e - 0.5); g.gain.linearRampToValueAtTime(0, e); lp.frequency.setValueAtTime(160, s); lp.frequency.linearRampToValueAtTime(520, s + 0.4); lp.frequency.linearRampToValueAtTime(300, e); os.forEach(([o, f]) => { o.frequency.setValueAtTime(f, e - 0.6); o.frequency.linearRampToValueAtTime(f * 0.93, e); o.frequency.setValueAtTime(f, e + 0.1); }); }
    return true;
  }
  return {
    /** Ein- oder ausschalten. Browser erlauben Ton erst nach einem Klick, siehe waiting. */
    set(want) { if (want && !c) start(); if (!c) return; if (want !== on) { on = want; out.gain.cancelScheduledValues(c.currentTime); out.gain.setTargetAtTime(want ? 0.5 : 0, c.currentTime, want ? 1.2 : 0.2); } if (want && c.state === 'suspended') c.resume().catch(() => {}); },
    get waiting() { return on && c?.state !== 'running'; }, wind(k) { if (c) sea.gain.setTargetAtTime(0.5 + k * 0.5, c.currentTime, 2); }, horn
  };
}
