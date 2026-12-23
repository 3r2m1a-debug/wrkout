// Esquina: lógica del temporizador y generación de la pista de audio.
// Sin dependencias. Se usa en la página y se prueba con Node.
(function (root) {
  'use strict';

  const iv = (name, sec, kind) => ({ id: name + '-' + sec + '-' + kind, name, sec, kind });
  const block = (name, rest = true) => ({
    id: 's-' + name,
    rounds: 1,
    items: rest ? [iv(name, 180, 'work'), iv('Descansar', 60, 'rest')] : [iv(name, 180, 'work')],
  });

  // Las 3 plantillas de boxeo.
  const TEMPLATES = [
    {
      id: 'tpl-rondas', tpl: true, name: 'Rondas de boxeo', desc: 'Rondas de 3 minutos con 1 minuto de descanso.',
      tint: '#e9f542', prepare: 10, cycles: 1, cooldown: 0,
      series: [{ id: 's-rondas', rounds: 12, items: [iv('Combate', 180, 'work'), iv('Descansar', 60, 'rest')] }],
    },
    {
      id: 'tpl-sombra', tpl: true, name: 'Boxeo de sombra', desc: 'Entrenamiento de boxeo de sombra.',
      tint: '#3ddc84', prepare: 10, cycles: 1, cooldown: 0,
      series: [block('Juego de pies'), block('Defensa'), block('Combinaciones de golpes'), block('Libre', false)],
    },
    {
      id: 'tpl-saco', tpl: true, name: 'Saco de boxeo', desc: 'Entrenamiento de boxeo con saco.',
      tint: '#ffffff', prepare: 10, cycles: 1, cooldown: 0,
      series: [block('Jab y cross'), block('Ganchos'), block('Uppercuts'), block('Combinaciones de potencia', false)],
    },
  ];

  // Secuencia plana: Prepárate, ciclos x series x rondas x intervalos, sin descansos al final, Enfriamiento.
  function buildSteps(t) {
    const out = [];
    const cycles = Math.max(1, t.cycles | 0);
    const series = t.series || [];
    const firstR = series[0] ? Math.max(1, series[0].rounds | 0) : 1;
    if (t.prepare > 0) out.push({ name: 'Prepárate', sec: t.prepare | 0, kind: 'prepare', s: -1, r: 1, R: firstR, c: 1, C: cycles });
    for (let c = 1; c <= cycles; c++) {
      series.forEach((b, s) => {
        const R = Math.max(1, b.rounds | 0);
        for (let r = 1; r <= R; r++) {
          for (const it of b.items || []) {
            if ((it.sec | 0) > 0) out.push({ name: it.name || 'Intervalo', sec: it.sec | 0, kind: it.kind === 'rest' ? 'rest' : 'work', s, r, R, c, C: cycles });
          }
        }
      });
    }
    while (out.length && out[out.length - 1].kind === 'rest') out.pop();
    if (t.cooldown > 0) {
      const lastR = series.length ? Math.max(1, series[series.length - 1].rounds | 0) : 1;
      out.push({ name: 'Enfriamiento', sec: t.cooldown | 0, kind: 'cooldown', s: -1, r: lastR, R: lastR, c: cycles, C: cycles });
    }
    let at = 0;
    for (const st of out) { st.start = at; at += st.sec; }
    return out;
  }

  const total = (t) => buildSteps(t).reduce((a, s) => a + s.sec, 0);

  // 2830 -> "47:10", 10 -> ":10", 3725 -> "1:02:05"
  function short(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    if (h) return h + ':' + p(m) + ':' + p(s);
    if (!m) return ':' + p(s);
    return m + ':' + p(s);
  }
  // reloj: 190 -> "03:10"
  function clock(sec) {
    sec = Math.max(0, Math.ceil(sec - 0.001));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }

  // ---------- Sonidos sintetizados (originales) ----------
  function norm(a, drive) {
    let pk = 1e-9;
    for (const v of a) pk = Math.max(pk, Math.abs(v));
    for (let i = 0; i < a.length; i++) a[i] = Math.tanh(drive * a[i] / pk);
    pk = 1e-9;
    for (const v of a) pk = Math.max(pk, Math.abs(v));
    for (let i = 0; i < a.length; i++) a[i] = 0.97 * a[i] / pk;
    return a;
  }
  // Campana de ring: parciales inarmónicos de campana de bronce, con un leve batido
  // (dos tonos casi iguales) y el golpe metálico del martillo al inicio.
  function strike(SR, dur, f0) {
    const parts = [[1, 1, 1.3], [1.004, 0.7, 1.3], [2.32, 0.55, 2.0], [2.33, 0.35, 2.1], [4.25, 0.35, 3.2], [6.63, 0.18, 4.5], [0.5, 0.2, 1.0]]
      .filter((p) => p[0] * f0 < SR * 0.45);
    const n = Math.floor(dur * SR), a = new Float32Array(n);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let s = 0;
      for (const [r, amp, d] of parts) s += amp * Math.exp(-d * t) * Math.sin(2 * Math.PI * f0 * r * t);
      if (t < 0.006) s += rnd() * (1 - t / 0.006) * 0.9;
      a[i] = s * Math.min(1, t / 0.0015);
    }
    return a;
  }
  function mix(list, SR) {
    let len = 0;
    for (const [a, off] of list) len = Math.max(len, Math.floor(off * SR) + a.length);
    const out = new Float32Array(len);
    for (const [a, off] of list) { const o = Math.floor(off * SR); for (let i = 0; i < a.length; i++) out[o + i] += a[i]; }
    return out;
  }
  function tone(SR, f, dur) {
    const n = Math.floor(dur * SR), a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = Math.sin(2 * Math.PI * f * i / SR) * Math.min(1, i / 40) * Math.min(1, (n - i) / 80);
    return a;
  }
  // Tablas (dos palos de madera que chocan): chasquido seco con resonancias cortas de madera.
  function clap(SR) {
    const n = Math.floor(0.12 * SR), a = new Float32Array(n);
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const modes = [[1150, 1, 38], [2350, 0.7, 55], [3400, 0.45, 70]].filter((m) => m[0] < SR * 0.45);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let s = rnd() * Math.exp(-180 * t) * 0.9;
      for (const [f, amp, d] of modes) s += amp * Math.exp(-d * t) * Math.sin(2 * Math.PI * f * t);
      a[i] = s;
    }
    return a;
  }
  // Campana grabada (bells.js) pasada al SR de la pista.
  function recorded(b64, srcSR, SR) {
    const bin = atob(b64), n = bin.length, m = Math.floor(n * SR / srcSR), out = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const x = i * srcSR / SR, j = Math.floor(x), f = x - j;
      const a = (bin.charCodeAt(j) - 128) / 128, b = j + 1 < n ? (bin.charCodeAt(j + 1) - 128) / 128 : 0;
      out[i] = a + (b - a) * f;
    }
    return out;
  }
  const soundCache = {};
  function sounds(SR) {
    if (soundCache[SR]) return soundCache[SR];
    const s1 = () => strike(SR, 1.6, 880);
    const B = root.CornerBells;
    const real = B && B.start && B.end;
    const startBell = real ? norm(recorded(B.start, B.SR, SR), 2.5) : norm(strike(SR, 2.4, 880), 3);
    const endBell = real ? norm(recorded(B.end, B.SR, SR), 2.5) : norm(mix([[s1(), 0], [s1(), 0.38], [s1(), 0.76]], SR), 3);
    return (soundCache[SR] = {
      bellStart: startBell,
      bellEnd: endBell,
      finish: real ? norm(mix([[endBell, 0], [endBell, 1.4]], SR), 1.2) : norm(mix([0, 1, 2, 3, 4, 5].map((k) => [strike(SR, 1.8, 880), k * 0.3]), SR), 3),
      beep: norm(tone(SR, 1320, 0.16), 1),
      beepFinal: norm(tone(SR, 1760, 0.3), 1),
      warning: B && B.clap ? norm(recorded(B.clap, B.SR, SR), 1.3) : norm(mix([[clap(SR), 0], [clap(SR), 0.2], [clap(SR), 0.4]], SR), 2.5),
    });
  }

  // Lista de sonidos con su segundo exacto en la pista.
  function cues(steps, o) {
    const ev = [];
    let prev = null;
    for (const st of steps) {
      if (st.kind === 'work') { if (o.bell) ev.push(['bellStart', st.start, o.bellVol]); }
      else if (prev && (st.kind === 'rest' || st.kind === 'cooldown') && prev.kind === 'work') { if (o.bell) ev.push(['bellEnd', st.start, o.bellVol]); }
      else if (prev && o.bell) ev.push(['beepFinal', st.start, o.bellVol]);
      const end = st.start + st.sec;
      if (o.ticks && st.sec > 3) for (const k of [3, 2, 1]) ev.push(['beep', end - k, o.tickVol]);
      if (o.warn && st.kind === 'work' && st.sec >= 30) ev.push(['warning', end - 10, o.bellVol]);
      prev = st;
    }
    if (steps.length && o.bell) {
      const last = steps[steps.length - 1];
      ev.push([last.kind === 'work' ? 'finish' : 'bellEnd', last.start + last.sec, o.bellVol]);
    }
    return ev;
  }

  // Pista WAV completa (8 bits, mono): silencio + campanas en su segundo exacto.
  // Al ser un solo archivo que suena de principio a fin, iOS lo mantiene sonando con la pantalla bloqueada.
  const TAIL = 5.5;
  function makeTrack(steps, o) {
    const dur = steps.reduce((a, s) => a + s.sec, 0) + TAIL;
    const SR = dur > 3700 ? 8000 : 11025;
    const n = Math.ceil(dur * SR);
    const buf = new Uint8Array(44 + n);
    const dv = new DataView(buf.buffer);
    const str = (o2, s) => { for (let i = 0; i < s.length; i++) buf[o2 + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, SR, true); dv.setUint32(28, SR, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
    str(36, 'data'); dv.setUint32(40, n, true);
    buf.fill(128, 44);
    const snd = sounds(SR);
    for (const [name, at, vol] of cues(steps, o)) {
      const a = snd[name], g = Math.max(0, Math.min(1, vol)) * 127, off = 44 + Math.round(at * SR);
      for (let i = 0; i < a.length && off + i < buf.length; i++) {
        if (off + i < 44) continue;
        const v = buf[off + i] - 128 + a[i] * g;
        buf[off + i] = Math.max(0, Math.min(255, Math.round(v + 128)));
      }
    }
    return { bytes: buf, SR, dur };
  }

  // Un solo sonido como WAV corto (botones "Probar").
  function makeClip(name, vol) {
    const SR = 11025, a = sounds(SR)[name], n = a.length + Math.floor(0.1 * SR);
    const t = makeTrack([], {});
    const buf = new Uint8Array(44 + n);
    buf.set(t.bytes.subarray(0, 44));
    const dv = new DataView(buf.buffer);
    dv.setUint32(4, 36 + n, true); dv.setUint32(24, SR, true); dv.setUint32(28, SR, true); dv.setUint32(40, n, true);
    buf.fill(128, 44);
    const g = Math.max(0, Math.min(1, vol)) * 127, off = 44 + Math.floor(0.05 * SR);
    for (let i = 0; i < a.length; i++) buf[off + i] = Math.max(0, Math.min(255, Math.round(128 + a[i] * g)));
    return buf;
  }

  // Índice de la fase en el segundo t.
  function stepAt(steps, t) {
    let lo = 0, hi = steps.length - 1, ans = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (steps[m].start <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }

  const api = { TEMPLATES, buildSteps, total, short, clock, makeTrack, makeClip, cues, stepAt, TAIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
