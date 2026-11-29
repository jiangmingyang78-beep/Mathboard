const Sounds = (() => {
  const SOUNDS = {
    select: { file: 'sounds/select.ogg', volume: 0.5 },
    snap: { file: 'sounds/snap.ogg', volume: 0.35 },
    typeset: { file: 'sounds/typeset.ogg', volume: 0.9 },
    undo: { file: 'sounds/undo.ogg', volume: 0.35 },
    redo: { file: 'sounds/redo.ogg', volume: 0.4 },
  };
  const PITCH_JITTER = 0.04;
  const VOLUME_JITTER = 0.15;
  const KEY = 'wb.sounds';
  const AC = window.AudioContext || window.webkitAudioContext;

  let on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch {}

  const buffers = {};
  if (AC && window.OfflineAudioContext) {
    const decoder = new OfflineAudioContext(1, 1, 44100);
    for (const [name, { file }] of Object.entries(SOUNDS)) {
      fetch(file).then((r) => r.arrayBuffer()).then((b) => decoder.decodeAudioData(b))
        .then((buffer) => { buffers[name] = buffer; }, () => {});
    }
  }

  let ctx = null;
  const wake = () => {
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  };
  addEventListener('pointerdown', wake, { capture: true });
  addEventListener('keydown', wake, { capture: true });

  function play(name) {
    if (!on || !ctx || !buffers[name] || ctx.state !== 'running') return;
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffers[name];
    source.playbackRate.value = 1 + (Math.random() * 2 - 1) * PITCH_JITTER;
    gain.gain.value = SOUNDS[name].volume * (1 - Math.random() * VOLUME_JITTER);
    source.connect(gain).connect(ctx.destination);
    source.start();
  }

  function setOn(value) {
    on = value;
    try { localStorage.setItem(KEY, value ? 'on' : 'off'); } catch {}
  }

  return { play, setOn, isOn: () => on };
})();
