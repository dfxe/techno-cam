import * as Tone from "tone";
import * as THREE from "three";
import {
  CSS3DRenderer,
  CSS3DObject,
} from "three/addons/renderers/CSS3DRenderer.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Mp3Encoder } from "@breezystack/lamejs";

// ---------- audio graph ----------
const master = new Tone.Gain(0.9).toDestination();
const limiter = new Tone.Limiter(-1).connect(master);

const filter = new Tone.Filter({
  frequency: 1800,
  type: "lowpass",
  Q: 1.2,
}).connect(limiter);
const delay = new Tone.FeedbackDelay({
  delayTime: "8n.",
  feedback: 0.32,
  wet: 0.25,
}).connect(filter);
const reverb = new Tone.Reverb({ decay: 2.4, wet: 0.2 }).connect(filter);

const kick = new Tone.MembraneSynth({
  pitchDecay: 0.04,
  octaves: 7,
  oscillator: { type: "sine" },
  envelope: { attack: 0.001, decay: 0.42, sustain: 0, release: 0.2 },
}).connect(filter);
kick.volume.value = -2;

const hat = new Tone.MetalSynth({
  envelope: { attack: 0.001, decay: 0.07, release: 0.03 },
  harmonicity: 5.1,
  modulationIndex: 32,
  resonance: 4000,
  octaves: 1.4,
}).connect(filter);
hat.volume.value = -26;

// the star: an FM voice that can do techno stabs / acid-ish bass
const fm = new Tone.FMSynth({
  harmonicity: 3,
  modulationIndex: 10,
  oscillator: { type: "sine" },
  envelope: { attack: 0.005, decay: 0.18, sustain: 0.25, release: 0.35 },
  modulation: { type: "square" },
  modulationEnvelope: {
    attack: 0.005,
    decay: 0.12,
    sustain: 0.2,
    release: 0.3,
  },
});
fm.chain(delay, reverb);
fm.volume.value = -4;

const scope = new Tone.Analyser("waveform", 512);
filter.connect(scope);

// --- Chicago house extras: warm pad + vocal-feel "ahh" synth ---
// Both bypass the acid filter (which sits at high Q in Chicago mode) so chords
// stay soft and don't scream. Idle in Detroit; only triggered when the
// sequencer is in Chicago style.
const padReverb = new Tone.Reverb({ decay: 3.4, wet: 0.45 }).connect(limiter);
const padTone = new Tone.Filter({
  frequency: 2200,
  type: "lowpass",
  Q: 0.6,
}).connect(padReverb);
const pad = new Tone.PolySynth(Tone.Synth, {
  oscillator: { type: "sawtooth" },
  envelope: { attack: 0.7, decay: 0.5, sustain: 0.65, release: 1.6 },
});
pad.connect(padTone);
pad.volume.value = -20;

const vocalReverb = new Tone.Reverb({ decay: 4, wet: 0.6 }).connect(limiter);
const vocalLp = new Tone.Filter({
  frequency: 2400,
  type: "lowpass",
  Q: 0.7,
}).connect(vocalReverb);
// bandpass at ~850Hz approximates the "ah" vowel formant
const vocalFormant = new Tone.Filter({
  frequency: 850,
  type: "bandpass",
  Q: 3.5,
}).connect(vocalLp);
const vocalVibrato = new Tone.Vibrato({
  frequency: 5.2,
  depth: 0.04,
}).connect(vocalFormant);
const vocal = new Tone.MonoSynth({
  oscillator: { type: "sawtooth" },
  envelope: { attack: 0.4, decay: 0.6, sustain: 0.7, release: 1.8 },
  filterEnvelope: {
    attack: 0.3,
    decay: 0.4,
    sustain: 0.6,
    release: 1.5,
    baseFrequency: 240,
    octaves: 3,
  },
});
vocal.connect(vocalVibrato);
vocal.volume.value = -16;

// subtle click synth for the BPM dial — short percussive blip
const uiClick = new Tone.MembraneSynth({
  pitchDecay: 0.008,
  octaves: 2,
  envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.02 },
  oscillator: { type: "sine" },
}).toDestination();
uiClick.volume.value = -22;

// ---------- recorder ----------
// Tone v15 wraps WebAudio via standardized-audio-context, which intentionally
// omits the deprecated createScriptProcessor. We tap master through a
// MediaStreamDestination + MediaRecorder, then decode the resulting blob back
// to PCM so the existing lamejs MP3 + cover-art pipeline still works.
const recorderState = {
  recording: false,
  sampleRate: 44100,
  startedAt: 0,
};

let _recorderInstalled = false;
let _mediaRecorder = null;
let _mediaChunks = [];
let _recordingMime = "";
let _stopResolve = null;

function pickRecorderMime() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch (_) {}
  }
  return "";
}

function installRecorder() {
  if (_recorderInstalled) return;
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder not supported in this browser");
  }
  const rawCtx = Tone.getContext().rawContext;
  recorderState.sampleRate = rawCtx.sampleRate;

  const dest = rawCtx.createMediaStreamDestination();
  master.connect(dest);

  _recordingMime = pickRecorderMime();
  _mediaRecorder = new MediaRecorder(
    dest.stream,
    _recordingMime ? { mimeType: _recordingMime } : undefined,
  );
  _mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) _mediaChunks.push(e.data);
  };
  _mediaRecorder.onstop = () => {
    const blob = new Blob(_mediaChunks, {
      type: _recordingMime || "audio/webm",
    });
    _mediaChunks = [];
    if (_stopResolve) {
      const resolve = _stopResolve;
      _stopResolve = null;
      resolve(blob);
    }
  };

  _recorderInstalled = true;
}

function startRecording() {
  installRecorder();
  _mediaChunks = [];
  recorderState.startedAt = performance.now();
  recorderState.recording = true;
  _mediaRecorder.start();
}

async function stopRecording() {
  recorderState.recording = false;
  if (!_mediaRecorder || _mediaRecorder.state === "inactive") {
    return {
      left: new Float32Array(0),
      right: new Float32Array(0),
      sampleRate: recorderState.sampleRate,
    };
  }
  const blob = await new Promise((resolve) => {
    _stopResolve = resolve;
    _mediaRecorder.stop();
  });
  const buf = await blob.arrayBuffer();
  const rawCtx = Tone.getContext().rawContext;
  // decodeAudioData expects a transferable ArrayBuffer; copy defensively
  const audioBuf = await rawCtx.decodeAudioData(buf.slice(0));
  const ch0 = audioBuf.numberOfChannels > 0 ? audioBuf.getChannelData(0) : null;
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;
  // copy out of the AudioBuffer so the data outlives the buffer
  const left = ch0 ? new Float32Array(ch0) : new Float32Array(0);
  const right = ch1 ? new Float32Array(ch1) : left;
  return { left, right, sampleRate: audioBuf.sampleRate };
}

function floatToInt16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const s = Math.max(-1, Math.min(1, floats[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

// lamejs only encodes specific sample rates; downsample to 44100 if needed
function ensureSupportedRate(left, right, srcRate) {
  const supported = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  if (supported.includes(srcRate)) return { left, right, sampleRate: srcRate };
  const dstRate = 44100;
  const ratio = srcRate / dstRate;
  const newLen = Math.floor(left.length / ratio);
  const outL = new Float32Array(newLen);
  const outR = new Float32Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const t = i * ratio;
    const i0 = Math.floor(t);
    const frac = t - i0;
    const i1 = Math.min(left.length - 1, i0 + 1);
    outL[i] = left[i0] * (1 - frac) + left[i1] * frac;
    outR[i] = right[i0] * (1 - frac) + right[i1] * frac;
  }
  return { left: outL, right: outR, sampleRate: dstRate };
}

function encodeMp3(leftF32, rightF32, sampleRate, kbps = 192) {
  const { left, right, sampleRate: rate } = ensureSupportedRate(
    leftF32,
    rightF32,
    sampleRate,
  );
  const samplesL = floatToInt16(left);
  const samplesR = floatToInt16(right);
  const encoder = new Mp3Encoder(2, rate, kbps);
  const blockSize = 1152;
  const chunks = [];
  for (let i = 0; i < samplesL.length; i += blockSize) {
    const sliceL = samplesL.subarray(i, i + blockSize);
    const sliceR = samplesR.subarray(i, i + blockSize);
    const buf = encoder.encodeBuffer(sliceL, sliceR);
    if (buf.length > 0) chunks.push(buf);
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(tail);
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// --- minimal ID3v2.3 writer for APIC (cover art) only ---
// 32-bit big-endian; v2.3 frame sizes are *not* synchsafe (that's v2.4).
function writeUint32BE(buf, off, value) {
  buf[off] = (value >>> 24) & 0xff;
  buf[off + 1] = (value >>> 16) & 0xff;
  buf[off + 2] = (value >>> 8) & 0xff;
  buf[off + 3] = value & 0xff;
}

// Synchsafe int — used only for the ID3v2 *header* size field (28 useful bits)
function writeSynchsafe(buf, off, value) {
  buf[off] = (value >>> 21) & 0x7f;
  buf[off + 1] = (value >>> 14) & 0x7f;
  buf[off + 2] = (value >>> 7) & 0x7f;
  buf[off + 3] = value & 0x7f;
}

function buildApicId3v2(pngBytes) {
  const mime = "image/png";
  const mimeBytes = new TextEncoder().encode(mime);
  // Frame body: text-encoding(1) + MIME(n) + 0x00 + picture-type(1) + description(0x00) + image
  const bodyLen = 1 + mimeBytes.length + 1 + 1 + 1 + pngBytes.length;
  const frameLen = 10 + bodyLen; // 10-byte frame header
  const tagBodyLen = frameLen;
  const tagLen = 10 + tagBodyLen; // 10-byte ID3 header

  const out = new Uint8Array(tagLen);
  // ID3 header
  out[0] = 0x49; // 'I'
  out[1] = 0x44; // 'D'
  out[2] = 0x33; // '3'
  out[3] = 0x03; // version 2.3
  out[4] = 0x00;
  out[5] = 0x00; // flags
  writeSynchsafe(out, 6, tagBodyLen);

  // APIC frame
  let p = 10;
  out[p++] = 0x41; // 'A'
  out[p++] = 0x50; // 'P'
  out[p++] = 0x49; // 'I'
  out[p++] = 0x43; // 'C'
  writeUint32BE(out, p, bodyLen);
  p += 4;
  out[p++] = 0x00; // flags
  out[p++] = 0x00;
  // Body
  out[p++] = 0x00; // encoding: ISO-8859-1
  out.set(mimeBytes, p);
  p += mimeBytes.length;
  out[p++] = 0x00; // MIME terminator
  out[p++] = 0x03; // picture type: front cover
  out[p++] = 0x00; // empty description terminator
  out.set(pngBytes, p);
  return out;
}

async function canvasToPngBytes(canvas) {
  const blob = await new Promise((res) =>
    canvas.toBlob((b) => res(b), "image/png"),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

async function buildMp3WithCover(left, right, sampleRate, coverCanvas) {
  const mp3 = encodeMp3(left, right, sampleRate);
  let prefix = new Uint8Array(0);
  if (coverCanvas) {
    try {
      const pngBytes = await canvasToPngBytes(coverCanvas);
      prefix = buildApicId3v2(pngBytes);
    } catch (e) {
      // if cover encoding fails for any reason, just ship the MP3 plain
      console.warn("cover art embed failed", e);
    }
  }
  const out = new Uint8Array(prefix.length + mp3.length);
  out.set(prefix, 0);
  out.set(mp3, prefix.length);
  return out;
}

function downloadBlob(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- sequencer state ----------
const STEPS = 16;
const SCALE = ["C2", "D#2", "G2", "A#2", "C3", "D#3", "G3", "A#3"];

const patterns = {
  kick: new Array(STEPS).fill(false),
  hat: new Array(STEPS).fill(false),
  lead: new Array(STEPS).fill(-1), // -1 = off, else index into SCALE
};

// default techno pattern: four-on-the-floor + offbeat hats + a simple stab
[0, 4, 8, 12].forEach((i) => (patterns.kick[i] = true));
[2, 6, 10, 14].forEach((i) => (patterns.hat[i] = true));
patterns.lead[0] = 0;
patterns.lead[3] = 2;
patterns.lead[6] = 4;
patterns.lead[10] = 3;
patterns.lead[14] = 5;

// ---------- UI: build step grids ----------
const stepsKick = document.querySelector('[data-steps="kick"]');
const stepsHat = document.querySelector('[data-steps="hat"]');
const stepsLead = document.querySelector('[data-steps="lead"]');

// drag-paint state — mousedown on a step decides a value to stamp,
// then dragging over other steps paints that value
let paint = null; // { track, value }

function applyStepDown(track, i) {
  if (track === "lead") {
    let v = patterns.lead[i] + 1;
    if (v >= SCALE.length) v = -1;
    patterns.lead[i] = v;
    paint = { track, value: v };
  } else {
    const next = !patterns[track][i];
    patterns[track][i] = next;
    paint = { track, value: next };
  }
  renderTrack(track);
}

function applyStepEnter(track, i) {
  if (!paint || paint.track !== track) return;
  if (patterns[track][i] === paint.value) return;
  patterns[track][i] = paint.value;
  renderTrack(track);
}

function buildTrack(container, track) {
  for (let i = 0; i < STEPS; i++) {
    const btn = document.createElement("button");
    btn.className = "step";
    btn.dataset.index = String(i);
    btn.dataset.track = track;
    container.appendChild(btn);

    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      btn.releasePointerCapture?.(e.pointerId);
      applyStepDown(track, i);
    });
    btn.addEventListener("pointerenter", () => applyStepEnter(track, i));
  }
  renderTrack(track);
}

// touch: pointerenter doesn't fire during a drag because the first touch captures
// the pointer — route touchmove through elementFromPoint to reach other cells
document.addEventListener(
  "touchmove",
  (e) => {
    if (!paint) return;
    const t = e.touches[0];
    if (!t) return;
    const el = document.elementFromPoint(t.clientX, t.clientY);
    if (
      el &&
      el.classList.contains("step") &&
      el.dataset.track === paint.track
    ) {
      applyStepEnter(paint.track, Number(el.dataset.index));
    }
  },
  { passive: true },
);

window.addEventListener("pointerup", () => (paint = null));
window.addEventListener("pointercancel", () => (paint = null));

function renderTrack(track) {
  const container = document.querySelector(`[data-steps="${track}"]`);
  const cells = container.querySelectorAll(".step");
  cells.forEach((cell, i) => {
    const v = patterns[track][i];
    const on = track === "lead" ? v >= 0 : !!v;
    cell.classList.toggle("on", on);
    if (track === "lead") {
      cell.textContent = v >= 0 ? SCALE[v].replace("#", "♯") : "";
    }
  });
}

buildTrack(stepsKick, "kick");
buildTrack(stepsHat, "hat");
buildTrack(stepsLead, "lead");

// ---------- transport ----------
let playing = false;
let currentStep = 0;
let barCount = 0;
const led = document.getElementById("led");
const playBtn = document.getElementById("play");

Tone.Transport.bpm.value = 128;

const seq = new Tone.Sequence(
  (time, i) => {
    currentStep = i;
    const kickDur = currentStyle === "chicago" ? "16n" : "8n";
    if (patterns.kick[i]) kick.triggerAttackRelease("C1", kickDur, time);
    if (patterns.hat[i]) hat.triggerAttackRelease("32n", time, 0.6);
    if (patterns.lead[i] >= 0) {
      const leadDur = currentStyle === "chicago" ? "32n" : "16n";
      fm.triggerAttackRelease(SCALE[patterns.lead[i]], leadDur, time);
      // Chicago acid: per-note resonant filter snap — open then close
      if (currentStyle === "chicago") {
        const base = screwState.cutoff.value;
        const peak = Math.min(base * 4.5, 9000);
        filter.frequency.cancelScheduledValues(time);
        filter.frequency.setValueAtTime(peak, time);
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(120, base),
          time + 0.22,
        );
      }
    }

    // Chicago house arrangement: warm Cm9 / A♭maj7 pad on each bar +
    // sparse "ahh" vocal call every other bar. Stays silent in Detroit.
    if (currentStyle === "chicago") {
      if (i === 0) {
        const chord =
          barCount % 2 === 0
            ? ["C3", "D#3", "G3", "A#3", "D4"] // Cm9
            : ["G#2", "C3", "D#3", "G3"];        // A♭maj7
        pad.triggerAttackRelease(chord, "1m", time);
      }
      if (i === 12 && barCount % 2 === 1) {
        vocal.triggerAttackRelease("D#5", "2n", time);
      }
    }
    if (i === STEPS - 1) barCount++;

    // UI step head — schedule on the draw clock so it lines up with sound
    Tone.Draw.schedule(() => {
      // HTML playhead (for fallback)
      document
        .querySelectorAll(".step.head")
        .forEach((el) => el.classList.remove("head"));
      document
        .querySelectorAll(`.steps .step[data-index="${i}"]`)
        .forEach((el) => el.classList.add("head"));
      // 3D playhead on step meshes
      if (typeof controlMeshes !== "undefined") {
        for (const m of controlMeshes) {
          if (m.userData.type !== "step") continue;
          if (m.userData.idx === i) {
            m.userData.mat.emissive.setHex(0xffd24a);
            m.userData.mat.emissiveIntensity = 0.55;
            m.userData.head = true;
          } else if (m.userData.head) {
            m.userData.mat.emissive.setHex(0x000000);
            m.userData.mat.emissiveIntensity = 0;
            m.userData.head = false;
          }
        }
      }
      led.classList.add("on");
      setTimeout(() => led.classList.remove("on"), 80);
    }, time);
  },
  [...Array(STEPS).keys()],
  "16n",
);

async function togglePlay() {
  if (!playing) {
    await Tone.start();
    await Tone.loaded();
    seq.start(0);
    Tone.Transport.start();
    playBtn.classList.add("playing");
    playing = true;
  } else {
    seq.stop(0);
    Tone.Transport.stop();
    Tone.Transport.position = 0;
    barCount = 0;
    playBtn.classList.remove("playing");
    led.classList.remove("on");
    document
      .querySelectorAll(".step.head")
      .forEach((el) => el.classList.remove("head"));
    playing = false;
  }
  if (typeof window.__updateShutterVisual === "function")
    window.__updateShutterVisual();
}

playBtn.addEventListener("click", togglePlay);

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat) {
    e.preventDefault();
    togglePlay();
  }
});

// ---------- save: tap photo print to record + download MP3 with cover art ----------
const photoPrintBtn = document.getElementById("photo-print");
const photoCaption = document.getElementById("photo-print-caption");
const CAPTION_DEFAULT = "TAP TO SAVE";
const CAPTION_RECORDING = "TAP TO STOP";
const CAPTION_ENCODING = "ENCODING…";
const CAPTION_SAVED = "SAVED";
let _savedCaptionTimer = 0;

function setCaption(text) {
  if (photoCaption) photoCaption.textContent = text;
}

async function handleSaveTap() {
  if (!photoPrintBtn) return;

  // Encoding in progress — ignore further taps
  if (photoPrintBtn.dataset.busy === "1") return;

  if (!recorderState.recording) {
    // ensure the audio context is alive even if the user hasn't pressed play yet
    await Tone.start();
    // auto-start playback so they record something audible by default
    if (!playing) await togglePlay();

    startRecording();
    photoPrintBtn.classList.remove("saved");
    photoPrintBtn.classList.add("recording");
    setCaption(CAPTION_RECORDING);
    clearTimeout(_savedCaptionTimer);
    return;
  }

  // Stop + encode + download
  photoPrintBtn.dataset.busy = "1";
  setCaption(CAPTION_ENCODING);
  photoPrintBtn.classList.remove("recording");

  let left, right, sampleRate;
  try {
    ({ left, right, sampleRate } = await stopRecording());
  } catch (err) {
    console.error("stopRecording failed", err);
    setCaption("ERROR");
    photoPrintBtn.dataset.busy = "";
    clearTimeout(_savedCaptionTimer);
    _savedCaptionTimer = setTimeout(() => setCaption(CAPTION_DEFAULT), 1400);
    return;
  }

  // require at least a small amount of audio
  if (left.length < sampleRate * 0.25) {
    setCaption("TOO SHORT");
    photoPrintBtn.dataset.busy = "";
    clearTimeout(_savedCaptionTimer);
    _savedCaptionTimer = setTimeout(() => setCaption(CAPTION_DEFAULT), 1400);
    return;
  }

  try {
    // give the browser a tick so the UI repaints "ENCODING…" before lamejs blocks
    await new Promise((r) => setTimeout(r, 16));
    const bytes = await buildMp3WithCover(
      left,
      right,
      sampleRate,
      photoPrintCanvas,
    );
    const ts = new Date()
      .toISOString()
      .replace(/[-:T]/g, "")
      .slice(0, 14);
    downloadBlob(bytes, `techno-1-${ts}.mp3`, "audio/mpeg");
    photoPrintBtn.classList.add("saved");
    setCaption(CAPTION_SAVED);
  } catch (err) {
    console.error("save failed", err);
    setCaption("ERROR");
  } finally {
    photoPrintBtn.dataset.busy = "";
    clearTimeout(_savedCaptionTimer);
    _savedCaptionTimer = setTimeout(() => {
      photoPrintBtn.classList.remove("saved");
      setCaption(CAPTION_DEFAULT);
    }, 1800);
  }
}

if (photoPrintBtn) {
  photoPrintBtn.addEventListener("click", handleSaveTap);
}

// ---------- BPM dial ----------
const BPM_MIN = 60;
const BPM_MAX = 200;
const BPM_ROT_RANGE = 270; // degrees, centered at 0
const bpmDisplay = document.getElementById("bpm");
const bpmDial = document.getElementById("bpm-dial");
let bpmValue = 128;

let _lastBpmInt = 128;
function setBpm(v) {
  bpmValue = Math.max(BPM_MIN, Math.min(BPM_MAX, v));
  Tone.Transport.bpm.rampTo(bpmValue, 0.05);
  const rot =
    ((bpmValue - BPM_MIN) / (BPM_MAX - BPM_MIN)) * BPM_ROT_RANGE -
    BPM_ROT_RANGE / 2;
  bpmDial.style.setProperty("--bpm-rot", `${rot}deg`);
  bpmDial.setAttribute("aria-valuenow", String(Math.round(bpmValue)));
  bpmDisplay.textContent = String(Math.round(bpmValue));
  const dur = (60 / bpmValue) * 4;
  document
    .getElementById("vinyl")
    ?.style.setProperty("--spin-duration", `${dur}s`);
  // tick each time the rounded BPM value changes
  const bpmInt = Math.round(bpmValue);
  if (bpmInt !== _lastBpmInt && Tone.context.state === "running") {
    uiClick.triggerAttackRelease("C5", "64n");
    _lastBpmInt = bpmInt;
  }
}
setBpm(128);

let bpmDrag = null;
function bpmStart(y) {
  bpmDrag = { y, start: bpmValue };
}
function bpmMove(y) {
  if (!bpmDrag) return;
  const dy = bpmDrag.y - y;
  setBpm(bpmDrag.start + dy * 0.5);
}
function bpmEnd() {
  bpmDrag = null;
}

bpmDial.addEventListener("mousedown", (e) => {
  e.preventDefault();
  bpmStart(e.clientY);
});
window.addEventListener("mousemove", (e) => bpmMove(e.clientY));
window.addEventListener("mouseup", bpmEnd);

bpmDial.addEventListener(
  "touchstart",
  (e) => {
    if (e.touches.length) bpmStart(e.touches[0].clientY);
  },
  { passive: true },
);
window.addEventListener(
  "touchmove",
  (e) => {
    if (bpmDrag && e.touches.length) bpmMove(e.touches[0].clientY);
  },
  { passive: true },
);
window.addEventListener("touchend", bpmEnd);
window.addEventListener("touchcancel", bpmEnd);

bpmDial.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    setBpm(bpmValue - Math.sign(e.deltaY));
  },
  { passive: false },
);

bpmDial.addEventListener("dblclick", () => setBpm(128));

// ---------- vinyl disc (inside the shutter) ----------
const vinylEl = document.getElementById("vinyl");
(function updateVinylSpeed() {
  const dur = (60 / bpmValue) * 4;
  vinylEl.style.setProperty("--spin-duration", `${dur}s`);
})();

// ---------- screws (draggable knobs) ----------
const screwState = {
  harmonicity: {
    value: 3,
    min: 0.5,
    max: 8,
    apply: (v) => (fm.harmonicity.value = v),
  },
  modIndex: {
    value: 10,
    min: 0.5,
    max: 30,
    apply: (v) => (fm.modulationIndex.value = v),
  },
  cutoff: {
    value: 1800,
    min: 120,
    max: 12000,
    apply: (v) => filter.frequency.rampTo(v, 0.05),
  },
  decay: {
    value: 0.18,
    min: 0.04,
    max: 0.8,
    apply: (v) => {
      fm.envelope.decay = v;
      fm.modulationEnvelope.decay = v * 0.7;
    },
  },
};

document.querySelectorAll(".screw").forEach((el) => {
  const key = el.dataset.param;
  const s = screwState[key];
  const range = s.max - s.min;
  const toRot = () => ((s.value - s.min) / range) * 270 - 135;
  el.style.setProperty("--rot", `${toRot()}deg`);

  let startY = 0;
  let startV = 0;
  let dragging = false;

  const onDown = (y) => {
    dragging = true;
    startY = y;
    startV = s.value;
    document.body.style.userSelect = "none";
  };
  const onMove = (y) => {
    if (!dragging) return;
    const dy = startY - y;
    const next = Math.max(s.min, Math.min(s.max, startV + (dy / 120) * range));
    s.value = next;
    s.apply(next);
    el.style.setProperty("--rot", `${toRot()}deg`);
  };
  const onUp = () => {
    dragging = false;
    document.body.style.userSelect = "";
  };

  el.addEventListener("mousedown", (e) => onDown(e.clientY));
  window.addEventListener("mousemove", (e) => onMove(e.clientY));
  window.addEventListener("mouseup", onUp);

  el.addEventListener("touchstart", (e) => onDown(e.touches[0].clientY), {
    passive: true,
  });
  window.addEventListener("touchmove", (e) => onMove(e.touches[0].clientY), {
    passive: true,
  });
  window.addEventListener("touchend", onUp);
});

// ---------- style presets: Detroit FM techno vs Chicago house ----------
let currentStyle = "detroit";

// per-style pattern persistence so toggling round-trip preserves user edits
const STYLE_PATTERNS = { detroit: null, chicago: null };

const DEFAULT_PATTERNS = {
  detroit: {
    kick: [0, 4, 8, 12],
    hat: [2, 6, 10, 14],
    // sparse stab pattern in C minor pentatonic
    lead: { 0: 0, 3: 2, 6: 4, 10: 3, 14: 5 },
  },
  chicago: {
    kick: [0, 4, 8, 12], // four-on-the-floor
    hat: [2, 6, 10, 14], // off-beat 8ths — gets swung by Tone.Transport.swing
    // bouncy octave bassline (root C2 ↔ octave C3, with a G2 colour)
    lead: { 0: 0, 2: 4, 4: 0, 6: 4, 8: 0, 10: 4, 12: 2, 14: 4 },
  },
};

function applyDefaultPattern(name) {
  const def = DEFAULT_PATTERNS[name];
  if (!def) return;
  patterns.kick = new Array(STEPS).fill(false);
  patterns.hat = new Array(STEPS).fill(false);
  patterns.lead = new Array(STEPS).fill(-1);
  def.kick.forEach((i) => (patterns.kick[i] = true));
  def.hat.forEach((i) => (patterns.hat[i] = true));
  for (const [i, v] of Object.entries(def.lead)) patterns.lead[+i] = v;
}

function snapshotPatterns() {
  return {
    kick: patterns.kick.slice(),
    hat: patterns.hat.slice(),
    lead: patterns.lead.slice(),
  };
}

function restorePatterns(snap) {
  patterns.kick = snap.kick.slice();
  patterns.hat = snap.hat.slice();
  patterns.lead = snap.lead.slice();
}

const STYLE_PRESETS = {
  detroit: {
    fm: {
      oscillator: "sine",
      modulation: "square",
      harmonicity: 3,
      modulationIndex: 10,
      env: { attack: 0.005, decay: 0.18, sustain: 0.25, release: 0.35 },
      modEnv: { attack: 0.005, decay: 0.12, sustain: 0.2, release: 0.3 },
      volume: -4,
    },
    kick: {
      pitchDecay: 0.04,
      octaves: 7,
      decay: 0.42,
      attack: 0.001,
      volume: -2,
    },
    hat: {
      harmonicity: 5.1,
      modulationIndex: 32,
      resonance: 4000,
      octaves: 1.4,
      decay: 0.07,
      volume: -26,
    },
    filter: { Q: 1.2 },
    delay: { wet: 0.25, feedback: 0.32 },
    reverb: { wet: 0.2 },
    screws: { harmonicity: 3, modIndex: 10, cutoff: 1800, decay: 0.18 },
  },
  chicago: {
    // 303-style acid lead: sawtooth carrier, low harmonicity/modIndex,
    // tight envelope; the per-note filter snap supplies the squelch.
    fm: {
      oscillator: "sawtooth",
      modulation: "sawtooth",
      harmonicity: 0.5,
      modulationIndex: 2.5,
      env: { attack: 0.002, decay: 0.14, sustain: 0.05, release: 0.18 },
      modEnv: { attack: 0.002, decay: 0.08, sustain: 0.0, release: 0.12 },
      volume: -3,
    },
    // 909-ish kick: snappier pitch decay, tighter body
    kick: {
      pitchDecay: 0.022,
      octaves: 4.5,
      decay: 0.32,
      attack: 0.001,
      volume: -1,
    },
    // brighter, drier hat
    hat: {
      harmonicity: 8,
      modulationIndex: 28,
      resonance: 7000,
      octaves: 1.2,
      decay: 0.05,
      volume: -22,
    },
    filter: { Q: 8 },
    delay: { wet: 0.18, feedback: 0.28 },
    reverb: { wet: 0.1 },
    screws: { harmonicity: 0.5, modIndex: 2.5, cutoff: 700, decay: 0.14 },
  },
};

function applyStyle(name) {
  const p = STYLE_PRESETS[name];
  if (!p) return;
  if (name === currentStyle) return;

  // stash the outgoing style's patterns so a round-trip restores user edits
  STYLE_PATTERNS[currentStyle] = snapshotPatterns();

  currentStyle = name;
  barCount = 0;

  // swap to the new style's patterns: restore prior edits if any, else defaults
  if (STYLE_PATTERNS[name]) {
    restorePatterns(STYLE_PATTERNS[name]);
  } else {
    applyDefaultPattern(name);
  }
  renderTrack("kick");
  renderTrack("hat");
  renderTrack("lead");

  // swung 8ths give the Chicago house bounce; Detroit stays straight
  if (name === "chicago") {
    Tone.Transport.swingSubdivision = "8n";
    Tone.Transport.swing = 0.28;
  } else {
    Tone.Transport.swing = 0;
  }

  // FM voice
  fm.oscillator.type = p.fm.oscillator;
  fm.modulation.type = p.fm.modulation;
  fm.harmonicity.value = p.fm.harmonicity;
  fm.modulationIndex.value = p.fm.modulationIndex;
  fm.envelope.attack = p.fm.env.attack;
  fm.envelope.decay = p.fm.env.decay;
  fm.envelope.sustain = p.fm.env.sustain;
  fm.envelope.release = p.fm.env.release;
  fm.modulationEnvelope.attack = p.fm.modEnv.attack;
  fm.modulationEnvelope.decay = p.fm.modEnv.decay;
  fm.modulationEnvelope.sustain = p.fm.modEnv.sustain;
  fm.modulationEnvelope.release = p.fm.modEnv.release;
  fm.volume.value = p.fm.volume;

  // drums
  kick.set({
    pitchDecay: p.kick.pitchDecay,
    octaves: p.kick.octaves,
    envelope: { attack: p.kick.attack, decay: p.kick.decay, sustain: 0, release: 0.2 },
  });
  kick.volume.value = p.kick.volume;

  hat.set({
    harmonicity: p.hat.harmonicity,
    modulationIndex: p.hat.modulationIndex,
    resonance: p.hat.resonance,
    octaves: p.hat.octaves,
    envelope: { attack: 0.001, decay: p.hat.decay, release: 0.03 },
  });
  hat.volume.value = p.hat.volume;

  // global FX
  filter.Q.value = p.filter.Q;
  delay.wet.value = p.delay.wet;
  delay.feedback.value = p.delay.feedback;
  reverb.wet.value = p.reverb.wet;

  // sync screw values + indicator rotations to the preset defaults
  for (const [key, val] of Object.entries(p.screws)) {
    const s = screwState[key];
    if (!s) continue;
    s.value = val;
    s.apply(val);
    const el = document.querySelector(`.screw[data-param="${key}"]`);
    if (el) {
      const range = s.max - s.min;
      const rot = ((val - s.min) / range) * 270 - 135;
      el.style.setProperty("--rot", `${rot}deg`);
    }
  }
}

(function setupStyleDev() {
  const btn = document.getElementById("style-dev");
  const lbl = document.getElementById("style-dev-label");
  const icon = document.getElementById("style-dev-icon");
  if (!btn || !lbl) return;

  const order = ["detroit", "chicago"];
  const meta = {
    detroit: { label: "DETROIT", icon: "◢" },
    chicago: { label: "CHICAGO", icon: "◣" },
  };

  function render() {
    const m = meta[currentStyle];
    lbl.textContent = m.label;
    if (icon) icon.textContent = m.icon;
    btn.dataset.style = currentStyle;
  }

  btn.addEventListener("click", () => {
    const next = order[(order.indexOf(currentStyle) + 1) % order.length];
    applyStyle(next);
    render();
  });

  // boot in Chicago house — the inline Detroit constants are stashed into
  // STYLE_PATTERNS["detroit"] by applyStyle, so toggling back still works.
  applyStyle("chicago");
  render();
})();

// ---------- scope canvas (the lens view — shown through the 3D lens glass) ----------
const canvas = document.getElementById("scope");
const ctx = canvas.getContext("2d");
// lock the canvas to a fixed internal resolution so hidden/parent-hidden measurements
// can't collapse it to 0×0 (which used to crash the print's drawImage)
canvas.width = 320;
canvas.height = 320;

// realistic moon surface — seeded procedural stars + craters + maria + HUD
const _stars = (() => {
  const list = [];
  let s = 7;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = 0; i < 160; i++) {
    list.push({
      x: rand(),
      y: rand(),
      r: 0.3 + rand() * 1.3,
      base: 0.3 + rand() * 0.7,
      freq: 0.4 + rand() * 1.2,
      phase: rand() * Math.PI * 2,
      hue: rand() < 0.1 ? 30 + rand() * 200 : 210,
    });
  }
  return list;
})();

const _craters = (() => {
  const list = [];
  let s = 1337;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * 0.94;
    list.push({
      dx: Math.cos(a) * d,
      dy: Math.sin(a) * d,
      r: 0.008 + rand() * 0.028,
    });
  }
  return list;
})();

function drawRealisticMoon(t = 0) {
  // use the canvas's fixed internal resolution so hidden parents don't collapse it
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.36;

  // deep-space gradient
  const sky = ctx.createRadialGradient(
    w * 0.7,
    h * 0.2,
    0,
    w * 0.5,
    h * 0.5,
    Math.max(w, h),
  );
  sky.addColorStop(0, "#0a0f26");
  sky.addColorStop(0.4, "#04061a");
  sky.addColorStop(1, "#000008");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // stars with subtle twinkle
  for (const st of _stars) {
    const alpha = Math.max(
      0,
      st.base * (0.55 + 0.45 * Math.sin(t * st.freq + st.phase)),
    );
    ctx.fillStyle = `hsla(${st.hue}, 80%, 90%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
    ctx.fill();
    if (st.r > 1.0) {
      ctx.globalAlpha = alpha * 0.5;
      ctx.strokeStyle = `hsla(${st.hue}, 80%, 96%, 1)`;
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(st.x * w - st.r * 3, st.y * h);
      ctx.lineTo(st.x * w + st.r * 3, st.y * h);
      ctx.moveTo(st.x * w, st.y * h - st.r * 3);
      ctx.lineTo(st.x * w, st.y * h + st.r * 3);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  // Earth BEHIND the moon — only ~1/3 visible as the moon covers the rest
  (function drawEarthBehindMoon() {
    const rEarth = r * 0.34;
    // upper-right of the moon, mostly hidden
    const ang = -Math.PI * 0.33;
    const dist = r * 0.88;
    const ex = cx + Math.cos(ang) * dist;
    const ey = cy + Math.sin(ang) * dist;

    // atmospheric halo (outside Earth's disc)
    const halo = ctx.createRadialGradient(
      ex,
      ey,
      rEarth * 0.98,
      ex,
      ey,
      rEarth * 1.22,
    );
    halo.addColorStop(0, "rgba(120, 180, 255, 0.55)");
    halo.addColorStop(1, "rgba(120, 180, 255, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ex, ey, rEarth * 1.22, 0, Math.PI * 2);
    ctx.fill();

    // ocean base
    const ocean = ctx.createRadialGradient(
      ex - rEarth * 0.3,
      ey - rEarth * 0.3,
      0,
      ex,
      ey,
      rEarth,
    );
    ocean.addColorStop(0, "#7cc4ea");
    ocean.addColorStop(0.55, "#2e82cc");
    ocean.addColorStop(1, "#0a2a5e");
    ctx.fillStyle = ocean;
    ctx.beginPath();
    ctx.arc(ex, ey, rEarth, 0, Math.PI * 2);
    ctx.fill();

    // continents — clip to Earth disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(ex, ey, rEarth, 0, Math.PI * 2);
    ctx.clip();
    const conts = [
      { x: 0.15, y: -0.1, rx: 0.55, ry: 0.3, rot: 0.4 },
      { x: -0.25, y: 0.15, rx: 0.4, ry: 0.28, rot: -0.4 },
      { x: 0.35, y: 0.42, rx: 0.3, ry: 0.2, rot: 0.2 },
      { x: -0.1, y: -0.35, rx: 0.25, ry: 0.15, rot: 1.1 },
    ];
    for (const k of conts) {
      const g = ctx.createRadialGradient(
        ex + k.x * rEarth,
        ey + k.y * rEarth,
        0,
        ex + k.x * rEarth,
        ey + k.y * rEarth,
        Math.max(k.rx, k.ry) * rEarth,
      );
      g.addColorStop(0, "#52ae4a");
      g.addColorStop(0.75, "#2d7530");
      g.addColorStop(1, "rgba(45, 117, 48, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(
        ex + k.x * rEarth,
        ey + k.y * rEarth,
        k.rx * rEarth,
        k.ry * rEarth,
        k.rot,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    // clouds
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    const clouds = [
      { x: 0.1, y: -0.45, rx: 0.35, ry: 0.08 },
      { x: -0.3, y: 0.4, rx: 0.25, ry: 0.07 },
      { x: 0.4, y: -0.2, rx: 0.18, ry: 0.06 },
    ];
    for (const cl of clouds) {
      ctx.beginPath();
      ctx.ellipse(
        ex + cl.x * rEarth,
        ey + cl.y * rEarth,
        cl.rx * rEarth,
        cl.ry * rEarth,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    // day/night terminator — shadow on the side opposite the sun (upper-left lit)
    const termGrad = ctx.createLinearGradient(
      ex - rEarth,
      ey - rEarth,
      ex + rEarth,
      ey + rEarth,
    );
    termGrad.addColorStop(0, "rgba(0,0,0,0)");
    termGrad.addColorStop(0.55, "rgba(0,0,0,0)");
    termGrad.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = termGrad;
    ctx.fillRect(ex - rEarth, ey - rEarth, rEarth * 2, rEarth * 2);
    ctx.restore();

    // specular highlight
    const hi = ctx.createRadialGradient(
      ex - rEarth * 0.35,
      ey - rEarth * 0.35,
      0,
      ex - rEarth * 0.35,
      ey - rEarth * 0.35,
      rEarth * 0.6,
    );
    hi.addColorStop(0, "rgba(255,255,255,0.4)");
    hi.addColorStop(1, "rgba(255,255,255,0)");
    ctx.save();
    ctx.beginPath();
    ctx.arc(ex, ey, rEarth, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = hi;
    ctx.fillRect(ex - rEarth, ey - rEarth, rEarth * 2, rEarth * 2);
    ctx.restore();
  })();

  // moon body — lit from upper-left
  const bodyGrad = ctx.createRadialGradient(
    cx - r * 0.38,
    cy - r * 0.4,
    r * 0.08,
    cx,
    cy,
    r,
  );
  bodyGrad.addColorStop(0, "#f4efdf");
  bodyGrad.addColorStop(0.4, "#c8c0a8");
  bodyGrad.addColorStop(0.78, "#5a5040");
  bodyGrad.addColorStop(1, "#120d08");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // clip to moon disk for features
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  // maria (large dark basaltic plains)
  const maria = [
    { x: -0.15, y: -0.28, rx: 0.24, ry: 0.16, a: 0.45 }, // Imbrium
    { x: 0.22, y: -0.1, rx: 0.17, ry: 0.22, a: 0.5 }, // Serenitatis
    { x: 0.28, y: 0.22, rx: 0.18, ry: 0.13, a: 0.4 }, // Fecunditatis
    { x: -0.32, y: 0.22, rx: 0.16, ry: 0.15, a: 0.42 }, // Procellarum
    { x: -0.05, y: 0.38, rx: 0.14, ry: 0.08, a: 0.38 }, // Nubium
    { x: 0.02, y: -0.02, rx: 0.09, ry: 0.08, a: 0.35 }, // central
  ];
  for (const m of maria) {
    const mg = ctx.createRadialGradient(
      cx + m.x * r,
      cy + m.y * r,
      0,
      cx + m.x * r,
      cy + m.y * r,
      Math.max(m.rx, m.ry) * r,
    );
    mg.addColorStop(0, `rgba(30, 26, 22, ${m.a})`);
    mg.addColorStop(0.65, `rgba(70, 60, 50, ${m.a * 0.5})`);
    mg.addColorStop(1, "rgba(90, 80, 70, 0)");
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.ellipse(
      cx + m.x * r,
      cy + m.y * r,
      m.rx * r,
      m.ry * r,
      Math.PI * 0.15,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  // craters — shadow on the sun-opposite side, lit rim on the sun side
  for (const c of _craters) {
    const cX = cx + c.dx * r;
    const cY = cy + c.dy * r;
    const cr = c.r * r;
    // shaded floor
    ctx.fillStyle = "rgba(20, 15, 10, 0.55)";
    ctx.beginPath();
    ctx.arc(cX + cr * 0.25, cY + cr * 0.25, cr, 0, Math.PI * 2);
    ctx.fill();
    // illuminated rim
    ctx.fillStyle = "rgba(255, 245, 215, 0.35)";
    ctx.beginPath();
    ctx.arc(cX - cr * 0.2, cY - cr * 0.2, cr * 0.92, 0, Math.PI * 2);
    ctx.fill();
    // central dot
    ctx.fillStyle = "rgba(40, 32, 22, 0.25)";
    ctx.beginPath();
    ctx.arc(cX, cY, cr * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // terminator — dim the night side of the moon
  const term = ctx.createLinearGradient(cx - r * 0.1, 0, cx + r, 0);
  term.addColorStop(0, "rgba(0,0,0,0)");
  term.addColorStop(0.55, "rgba(0,0,0,0.4)");
  term.addColorStop(1, "rgba(0,0,0,0.85)");
  ctx.fillStyle = term;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

  ctx.restore();

  // subtle atmospheric glow around the moon
  const halo = ctx.createRadialGradient(cx, cy, r * 0.95, cx, cy, r * 1.25);
  halo.addColorStop(0, "rgba(180, 195, 220, 0.25)");
  halo.addColorStop(1, "rgba(180, 195, 220, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.25, 0, Math.PI * 2);
  ctx.fill();

  // --- HUD overlay (space-game feel) ---
  ctx.strokeStyle = "rgba(110, 220, 200, 0.75)";
  ctx.lineWidth = 1.2;
  // corner brackets
  const br = Math.min(w, h) * 0.04;
  const br2 = Math.min(w, h) * 0.12;
  const corners = [
    { x: br2, y: br2, dx: -1, dy: -1 },
    { x: w - br2, y: br2, dx: 1, dy: -1 },
    { x: br2, y: h - br2, dx: -1, dy: 1 },
    { x: w - br2, y: h - br2, dx: 1, dy: 1 },
  ];
  for (const c of corners) {
    ctx.beginPath();
    ctx.moveTo(c.x + c.dx * br, c.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(c.x, c.y + c.dy * br);
    ctx.stroke();
  }
  // target reticle crosshair
  ctx.strokeStyle = "rgba(110, 220, 200, 0.4)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cx - r * 1.35, cy);
  ctx.lineTo(cx - r * 1.05, cy);
  ctx.moveTo(cx + r * 1.05, cy);
  ctx.lineTo(cx + r * 1.35, cy);
  ctx.moveTo(cx, cy - r * 1.35);
  ctx.lineTo(cx, cy - r * 1.05);
  ctx.moveTo(cx, cy + r * 1.05);
  ctx.lineTo(cx, cy + r * 1.35);
  ctx.stroke();

  // HUD text
  ctx.fillStyle = "rgba(110, 220, 200, 0.85)";
  ctx.font = "bold 9px ui-monospace, monospace";
  ctx.fillText("LUNA", 14, 18);
  ctx.fillText("TARGET LOCKED", 14, h - 10);
  ctx.textAlign = "right";
  ctx.fillText("384,400 KM", w - 14, 18);
  ctx.fillText("APOGEE", w - 14, h - 10);
  ctx.textAlign = "start";
}

// rocket that orbits the moon once per 60s
function drawRocket(t) {
  const rect = { width: canvas.width, height: canvas.height };
  const w = rect.width;
  const h = rect.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.36;
  const orbitR = r * 1.32;

  const orbitT = (t % 60) / 60;
  const angle = orbitT * Math.PI * 2 - Math.PI / 2;

  // exhaust trail — fading dots along the orbit behind the rocket
  for (let i = 1; i < 22; i++) {
    const ta = angle - i * 0.05;
    const tx = cx + Math.cos(ta) * orbitR;
    const ty = cy + Math.sin(ta) * orbitR * 0.78;
    const alpha = Math.max(0, 0.55 - i * 0.028);
    ctx.fillStyle = `rgba(255, 220, 160, ${alpha})`;
    ctx.beginPath();
    ctx.arc(tx, ty, Math.max(0.3, 2.2 - i * 0.08), 0, Math.PI * 2);
    ctx.fill();
  }

  const x = cx + Math.cos(angle) * orbitR;
  const y = cy + Math.sin(angle) * orbitR * 0.78;
  const heading = angle + Math.PI / 2;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading + Math.PI / 2);

  // exhaust plume
  const flameG = ctx.createRadialGradient(0, 13, 0, 0, 13, 14);
  flameG.addColorStop(0, "rgba(255,245,180,0.95)");
  flameG.addColorStop(0.5, "rgba(255,140,40,0.65)");
  flameG.addColorStop(1, "rgba(255,40,20,0)");
  ctx.fillStyle = flameG;
  ctx.beginPath();
  ctx.ellipse(0, 14, 3.2, 10 + Math.sin(t * 30) * 2.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // fins
  ctx.fillStyle = "#a83030";
  ctx.beginPath();
  ctx.moveTo(-3.5, 5);
  ctx.lineTo(-7, 10);
  ctx.lineTo(-3.5, 9);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(3.5, 5);
  ctx.lineTo(7, 10);
  ctx.lineTo(3.5, 9);
  ctx.closePath();
  ctx.fill();

  // body
  ctx.fillStyle = "#eeeef2";
  ctx.beginPath();
  ctx.ellipse(0, 0, 3.6, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.15)";
  ctx.fillRect(-3.6, -1, 7.2, 0.8);

  // nose cone
  ctx.fillStyle = "#d04030";
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.lineTo(-3.6, -6);
  ctx.lineTo(3.6, -6);
  ctx.closePath();
  ctx.fill();

  // porthole window
  ctx.fillStyle = "rgba(120, 200, 240, 0.9)";
  ctx.beginPath();
  ctx.arc(0, -2, 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.lineWidth = 0.5;
  ctx.stroke();

  ctx.restore();
}

// photo print canvas shows a live copy of the lens view
const photoPrintCanvas = document.getElementById("photo-print-canvas");
const photoPrintCtx = photoPrintCanvas ? photoPrintCanvas.getContext("2d") : null;
let _photoPrintCounter = 0;

function updatePhotoPrint() {
  if (!photoPrintCtx) return;
  // ~8 fps is plenty — keeps the "photo" feel without burning CPU
  if (_photoPrintCounter++ % 7 !== 0) return;
  photoPrintCtx.drawImage(
    canvas,
    0,
    0,
    photoPrintCanvas.width,
    photoPrintCanvas.height,
  );
}

// Amalfi Coast scene shown during daytime hours — sky matches the three.js lighting
function hexToRgb(hex) {
  return {
    r: (hex >> 16) & 0xff,
    g: (hex >> 8) & 0xff,
    b: hex & 0xff,
  };
}
function shade(rgb, amount) {
  const a = (c) =>
    Math.max(
      0,
      Math.min(255, Math.round(amount > 0 ? c + (255 - c) * amount : c * (1 + amount))),
    );
  return `rgb(${a(rgb.r)},${a(rgb.g)},${a(rgb.b)})`;
}

function drawAmalfi(t) {
  const w = canvas.width;
  const h = canvas.height;
  const horizonY = h * 0.56;

  // get time-of-day palette from the three.js scene lighting
  const light =
    typeof getTimeLight === "function"
      ? getTimeLight()
      : { sky: 0x8ac0ee, sun: 0xfff4d8, hour: 12 };
  const sky = hexToRgb(light.sky);
  const sun = hexToRgb(light.sun);
  const hour = light.hour ?? 12;

  // --- SKY ---
  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, shade(sky, -0.18));
  skyGrad.addColorStop(0.7, shade(sky, 0.05));
  skyGrad.addColorStop(1, shade(sun, 0.1));
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, horizonY);

  // sun arcs across the sky — higher at noon, lower at sunrise/sunset
  const dayProg = Math.max(0, Math.min(1, (hour - 5) / 17)); // 5am→10pm
  const sunA = (dayProg - 0.5) * Math.PI;
  const sunX = w * 0.5 + Math.sin(sunA) * w * 0.35;
  const sunY = horizonY - Math.cos(sunA) * h * 0.4;
  const sunGrad = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 42);
  sunGrad.addColorStop(0, "rgba(255, 246, 200, 0.95)");
  sunGrad.addColorStop(0.35, `rgba(${sun.r},${sun.g},${sun.b}, 0.6)`);
  sunGrad.addColorStop(1, `rgba(${sun.r},${sun.g},${sun.b}, 0)`);
  ctx.fillStyle = sunGrad;
  ctx.fillRect(sunX - 50, sunY - 50, 100, 100);

  // drifting cloud wisps
  ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
  const cloudOffset = (t * 6) % (w + 120);
  for (const c of [
    { x: -80, y: h * 0.12, rx: 36, ry: 6 },
    { x: 120, y: h * 0.2, rx: 26, ry: 5 },
    { x: 240, y: h * 0.1, rx: 44, ry: 6 },
  ]) {
    const cx2 = ((c.x + cloudOffset) % (w + 120)) - 60;
    ctx.beginPath();
    ctx.ellipse(cx2, c.y, c.rx, c.ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- SEA ---
  const seaGrad = ctx.createLinearGradient(0, horizonY, 0, h);
  seaGrad.addColorStop(0, shade({ r: 92, g: 148, b: 188 }, (hour - 12) * -0.02));
  seaGrad.addColorStop(0.5, "#2e6d98");
  seaGrad.addColorStop(1, "#0e3a5e");
  ctx.fillStyle = seaGrad;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  // sun reflection on the sea
  const reflGrad = ctx.createLinearGradient(sunX, horizonY, sunX, h);
  reflGrad.addColorStop(0, `rgba(${sun.r},${sun.g},${sun.b}, 0.55)`);
  reflGrad.addColorStop(0.6, `rgba(${sun.r},${sun.g},${sun.b}, 0.1)`);
  reflGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = reflGrad;
  ctx.fillRect(sunX - 40, horizonY, 80, h - horizonY);

  // wave highlights (tiny animated glints)
  for (let i = 0; i < 16; i++) {
    const seed = (i * 37 + Math.floor(t * 2)) % 100;
    const wx = (seed / 100) * w;
    const wy = horizonY + 6 + ((i * 17) % 120);
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(wx, wy, 3, 1);
  }

  // --- CLIFF with a natural, irregular slope (seeded so it doesn't flicker) ---
  let _cliffSeed = 31;
  const cliffRnd = () => {
    _cliffSeed = (_cliffSeed * 9301 + 49297) % 233280;
    return _cliffSeed / 233280;
  };
  const cliffPts = [];
  cliffPts.push([0, h * 0.22]);
  const segments = 22;
  for (let i = 1; i <= segments; i++) {
    const p = i / segments;
    // convex ease so the cliff bulges outward near the middle
    const ease = Math.sin(p * Math.PI * 0.5);
    const baseX = ease * w * 0.5;
    const baseY = h * 0.22 + p * (h - h * 0.22);
    // lower-frequency undulation (mountain ridge) + high-frequency jitter (rocks)
    const undulate = Math.sin(p * Math.PI * 3.2 + 1.1) * w * 0.035;
    const rockX = (cliffRnd() - 0.5) * w * 0.05;
    const rockY = (cliffRnd() - 0.5) * h * 0.025;
    cliffPts.push([baseX + undulate + rockX, baseY + rockY]);
  }
  cliffPts.push([0, h]);

  // render with a smoothed curve so the outline reads as rolling terrain, not zig-zag
  function tracCliff() {
    ctx.moveTo(cliffPts[0][0], cliffPts[0][1]);
    for (let i = 1; i < cliffPts.length - 1; i++) {
      const a = cliffPts[i];
      const b = cliffPts[i + 1];
      ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    const last = cliffPts[cliffPts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }

  // darker shadow layer (backs of the slope)
  ctx.fillStyle = "#2a2620";
  ctx.beginPath();
  tracCliff();
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // main terrain tone on top of the shadow
  ctx.fillStyle = "#5a4638";
  ctx.beginPath();
  tracCliff();
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.save();
  ctx.translate(-3, -2); // offset to leave a thin rim of shadow on the seaside edge
  ctx.fill();
  ctx.restore();

  // sun-lit highlight (only on the upper-left face)
  ctx.fillStyle = "rgba(255, 220, 180, 0.14)";
  ctx.beginPath();
  ctx.moveTo(0, h * 0.22);
  for (let i = 1; i < cliffPts.length / 2; i++) {
    const a = cliffPts[i];
    const b = cliffPts[i + 1];
    ctx.quadraticCurveTo(
      a[0] - 10,
      a[1] - 4,
      (a[0] + b[0]) / 2 - 10,
      (a[1] + b[1]) / 2 - 4,
    );
  }
  ctx.lineTo(0, h * 0.4);
  ctx.closePath();
  ctx.fill();

  // --- LUSH FOREST covering the cliff (deterministic layout so it doesn't flicker) ---
  (function forest() {
    ctx.save();
    // clip to the exact irregular cliff path we drew above
    ctx.beginPath();
    tracCliff();
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.clip();

    // darker base so undergrowth below the canopy reads
    ctx.fillStyle = "#1e3a1a";
    ctx.fillRect(0, h * 0.24, w * 0.45, h);

    // deterministic PRNG so the forest doesn't jitter between frames
    let s = 2024;
    const rnd = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
    // 3 layers — back (darkest + small), mid, front (biggest + brightest)
    const layers = [
      { count: 70, rMin: 4, rMax: 10, cols: ["#2d5a24", "#245020", "#1d401a"], alpha: 1 },
      { count: 55, rMin: 7, rMax: 15, cols: ["#3a7430", "#306a2a", "#2c5e28"], alpha: 1 },
      { count: 40, rMin: 10, rMax: 20, cols: ["#4f9a40", "#3e8a36", "#56a84a"], alpha: 1 },
    ];
    for (const L of layers) {
      for (let i = 0; i < L.count; i++) {
        const rx = rnd();
        const ry = 0.28 + rnd() * 0.72;
        // only draw within the left cliff region
        if (rx > 0.42) continue;
        // higher up the cliff is narrower — skip if outside the silhouette
        const cliffRight = 0.42 - (0.42 - 0) * Math.max(0, (0.55 - ry) / 0.3);
        if (rx > cliffRight) continue;
        const x = rx * w;
        const y = ry * h;
        const r = L.rMin + rnd() * (L.rMax - L.rMin);
        const col = L.cols[(rnd() * L.cols.length) | 0];
        // tree canopy — 3 overlapping ellipses for a bushy look
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(x - r * 0.55, y + r * 0.25, r * 0.7, r * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(x + r * 0.55, y + r * 0.15, r * 0.65, r * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        // sun-lit highlight on the upper-left of the canopy
        ctx.fillStyle = "rgba(200, 240, 150, 0.22)";
        ctx.beginPath();
        ctx.ellipse(x - r * 0.3, y - r * 0.35, r * 0.4, r * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  })();

  // cliff reflection on the water
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = "#1a1410";
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  ctx.lineTo(w * 0.38, horizonY);
  ctx.lineTo(w * 0.32, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // --- HUD overlay ---
  ctx.strokeStyle = "rgba(255, 200, 130, 0.7)";
  ctx.lineWidth = 1.2;
  const br = Math.min(w, h) * 0.04;
  const br2 = Math.min(w, h) * 0.12;
  const corners = [
    { x: br2, y: br2, dx: -1, dy: -1 },
    { x: w - br2, y: br2, dx: 1, dy: -1 },
    { x: br2, y: h - br2, dx: -1, dy: 1 },
    { x: w - br2, y: h - br2, dx: 1, dy: 1 },
  ];
  for (const c of corners) {
    ctx.beginPath();
    ctx.moveTo(c.x + c.dx * br, c.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(c.x, c.y + c.dy * br);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(255, 200, 130, 0.9)";
  ctx.font = "bold 9px ui-monospace, monospace";
  ctx.fillText("AMALFI", 14, 18);
  ctx.textAlign = "right";
  ctx.fillText("40.6°N 14.6°E", w - 14, 18);
  ctx.textAlign = "start";
  ctx.fillText("COSTIERA", 14, h - 10);
  ctx.textAlign = "right";
  ctx.fillText("ITALIA", w - 14, h - 10);
  ctx.textAlign = "start";
}

// dev helper — allow the time-of-day to be overridden by the `Time` button
window.__timeOverride = null;
function currentHour() {
  if (window.__timeOverride != null) return window.__timeOverride;
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}

function loopMoon(tms) {
  const t = tms * 0.001;
  const hh = currentHour();
  const isNight = hh >= 22 || hh < 5;
  if (isNight) {
    drawRealisticMoon(t);
    drawRocket(t);
  } else {
    drawAmalfi(t);
  }
  updatePhotoPrint();
  requestAnimationFrame(loopMoon);
}
requestAnimationFrame(loopMoon);
window.addEventListener("resize", () => {
  drawRealisticMoon(0);
  drawRocket(0);
});

// --- dev button: cycle through canned hours to exercise the lighting ---
(function setupTimeDev() {
  const btn = document.getElementById("time-dev");
  const lbl = document.getElementById("time-dev-label");
  const icon = btn ? btn.querySelector(".time-dev-icon") : null;
  if (!btn || !lbl) return;

  const presets = [
    { h: null, name: "AUTO", icon: "●" },
    { h: 2, name: "02:00 · NIGHT", icon: "☾" },
    { h: 5.5, name: "05:30 · DAWN", icon: "🌄" },
    { h: 8, name: "08:00 · MORNING", icon: "☀" },
    { h: 12, name: "12:00 · NOON", icon: "☀" },
    { h: 16, name: "16:00 · AFTERNOON", icon: "☀" },
    { h: 18.5, name: "18:30 · SUNSET", icon: "🌇" },
    { h: 20.5, name: "20:30 · DUSK", icon: "🌆" },
    { h: 23, name: "23:00 · NIGHT", icon: "☾" },
  ];
  let idx = 0;

  function apply() {
    const p = presets[idx];
    window.__timeOverride = p.h;
    lbl.textContent = p.name;
    if (icon) icon.textContent = p.icon;
    try {
      if (typeof applyTimeLight === "function") applyTimeLight();
    } catch (e) {
      /* dayStops not ready yet — will pick up on the next tick */
    }
  }
  // defer the initial apply so the three.js dayStops/applyTimeLight are declared
  setTimeout(apply, 0);

  btn.addEventListener("click", () => {
    idx = (idx + 1) % presets.length;
    apply();
  });
})();

// ---------- update carrier readout in the top label bar ----------
const label = document.querySelector(".lens-label");
const carrierInfo = document.getElementById("carrier-info");
function updateLabel() {
  const h = fm.harmonicity.value.toFixed(1);
  const m = fm.modulationIndex.value.toFixed(0);
  const txt = `CARRIER 1:${h} · MOD ${m}`;
  if (carrierInfo) carrierInfo.textContent = txt;
  if (label) label.textContent = txt;
  requestAnimationFrame(updateLabel);
}
updateLabel();

// ---------- three.js: CSS3D camera on a lit leather table ----------
const webglHost = document.getElementById("webgl-host");
const css3dHost = document.getElementById("css3d-host");

const scene = new THREE.Scene();
const cssScene = new THREE.Scene();

const FOV = 42;
const perspectiveCamera = new THREE.PerspectiveCamera(
  FOV,
  window.innerWidth / window.innerHeight,
  1,
  10000,
);

// perspective camera auto-fits to the rig so the device always fits in the frame
function positionPerspCam() {
  const W = cameraEl.offsetWidth || 540;
  const H = cameraEl.offsetHeight || 720;
  const D = 180; // CAM_DEPTH
  const aspect = window.innerWidth / window.innerHeight;
  const vFOV = THREE.MathUtils.degToRad(FOV);
  const hFOV = 2 * Math.atan(Math.tan(vFOV / 2) * aspect);
  const minFOV = Math.min(hFOV, vFOV);

  // Mobile portrait shows the device flat (no forward tilt) and ~56% zoomed
  // in (two compounded 25% zooms) so the on-body controls are easier to tap.
  // Desktop keeps the dimensional 30° tilt at the default fit.
  const isPortrait = window.matchMedia("(max-width: 680px)").matches;
  const tiltDeg = isPortrait ? 0 : 30;
  const tilt = THREE.MathUtils.degToRad(tiltDeg);
  const safety = 1.18;
  const zoomFactor = isPortrait ? 0.64 : 1.0; // 0.8 × 0.8 = 1/0.64 ≈ 1.56×

  const radius = Math.sqrt(W * W + H * H + D * D) / 2;
  const dist = (radius / Math.sin(minFOV / 2)) * safety * zoomFactor;

  const lookTargetY = -440 + D;
  perspectiveCamera.up.set(0, -1, -1); // -Z points "up" on screen so flash sits at the top
  perspectiveCamera.position.set(
    0,
    lookTargetY + Math.cos(tilt) * dist,
    Math.sin(tilt) * dist,
  );
  perspectiveCamera.lookAt(0, lookTargetY, 0);
  perspectiveCamera.updateProjectionMatrix();
}

const _isMobile =
  window.matchMedia && window.matchMedia("(max-width: 680px)").matches;
const _pixelRatioCap = _isMobile ? 1.5 : 2;

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, _pixelRatioCap));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
// mobile GPUs balk at PCFSoftShadowMap in some Chrome builds — fall back to PCF
renderer.shadowMap.type = _isMobile
  ? THREE.PCFShadowMap
  : THREE.PCFSoftShadowMap;
webglHost.appendChild(renderer.domElement);

const cssRenderer = new CSS3DRenderer();
cssRenderer.setSize(window.innerWidth, window.innerHeight);
css3dHost.appendChild(cssRenderer.domElement);

// --- second WebGL renderer for 3D controls on top of the HTML layer ---
const controlsHost = document.getElementById("controls-host");
const controlsScene = new THREE.Scene();
const controlsRenderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
});
controlsRenderer.setPixelRatio(Math.min(window.devicePixelRatio, _pixelRatioCap));
controlsRenderer.setSize(window.innerWidth, window.innerHeight);
controlsRenderer.setClearColor(0x000000, 0); // transparent
controlsRenderer.shadowMap.enabled = true;
controlsRenderer.shadowMap.type = _isMobile
  ? THREE.PCFShadowMap
  : THREE.PCFSoftShadowMap;
controlsHost.appendChild(controlsRenderer.domElement);

// --- global environment map for image-based lighting on MeshStandardMaterials ---
const _pmrem = new THREE.PMREMGenerator(controlsRenderer);
const _envRT = _pmrem.fromScene(new RoomEnvironment(), 0.04);
controlsScene.environment = _envRT.texture;
scene.environment = _envRT.texture;

// the controls scene gets its own lights so meshes are shaded nicely
const ctrlAmbient = new THREE.AmbientLight(0xffffff, 0.7);
controlsScene.add(ctrlAmbient);
const ctrlSun = new THREE.DirectionalLight(0xffffff, 1.0);
ctrlSun.position.set(-700, 900, 600);
ctrlSun.castShadow = true;
ctrlSun.shadow.mapSize.set(_isMobile ? 1024 : 2048, _isMobile ? 1024 : 2048);
ctrlSun.shadow.camera.near = 100;
ctrlSun.shadow.camera.far = 2400;
ctrlSun.shadow.camera.left = -450;
ctrlSun.shadow.camera.right = 450;
ctrlSun.shadow.camera.top = 450;
ctrlSun.shadow.camera.bottom = -450;
ctrlSun.shadow.bias = -0.0005;
ctrlSun.shadow.normalBias = 0.4;
ctrlSun.shadow.radius = _isMobile ? 3 : 5;
controlsScene.add(ctrlSun);
controlsScene.add(ctrlSun.target);

const ctrlFill = new THREE.DirectionalLight(0x6a90c8, 0.25);
ctrlFill.position.set(600, 400, 400);
controlsScene.add(ctrlFill);

// invisible shadow-receiving plane at the camera's top face so the dials,
// knobs, buttons and lens all cast shadows onto the device's cream surface
const ctrlShadowReceiver = new THREE.Mesh(
  new THREE.PlaneGeometry(1800, 1800),
  new THREE.ShadowMaterial({ opacity: 0.38 }),
);
ctrlShadowReceiver.rotation.x = -Math.PI / 2;
ctrlShadowReceiver.receiveShadow = true;
// positioned in buildCameraRig after CAM_DEPTH/top-face is known
controlsScene.add(ctrlShadowReceiver);

// --- lights ---
const ambient = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambient);

const sun = new THREE.DirectionalLight(0xffffff, 1.0);
sun.position.set(-700, 900, 600); // top-left, slightly in front
sun.target.position.set(0, 0, 0);
sun.castShadow = true;
// shadow map size adapts to device — smaller on mobile to avoid GL memory pressure
sun.shadow.mapSize.set(_isMobile ? 1024 : 2048, _isMobile ? 1024 : 2048);
sun.shadow.camera.near = 100;
sun.shadow.camera.far = 3000;
sun.shadow.camera.left = -1200;
sun.shadow.camera.right = 1200;
sun.shadow.camera.top = 1200;
sun.shadow.camera.bottom = -1200;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.5;
sun.shadow.radius = _isMobile ? 4 : 6;
scene.add(sun);
scene.add(sun.target);

// cool fill from the right to balance deep shadows
const fill = new THREE.DirectionalLight(0x6a90c8, 0.2);
fill.position.set(600, 400, 400);
scene.add(fill);

// --- Bauhaus-inspired table surface, high resolution ---
function makeLeatherColorTex() {
  const s = 2048; // crisp at any screen size
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d");

  // warm off-white base — matte laminate feel
  g.fillStyle = "#ece8dc";
  g.fillRect(0, 0, s, s);

  // --- broad Bauhaus composition (center kept calm for the camera to sit on) ---
  const BAU_RED = "#c9382b";
  const BAU_YELLOW = "#e8b52a";
  const BAU_BLUE = "#214a9a";
  const BAU_BLACK = "#151515";

  // outer frame — thick right-angle L in the top-left corner
  g.fillStyle = BAU_RED;
  g.fillRect(s * 0.04, s * 0.04, s * 0.26, s * 0.09);
  g.fillRect(s * 0.04, s * 0.04, s * 0.09, s * 0.26);

  // large yellow disc — top-right
  g.fillStyle = BAU_YELLOW;
  g.beginPath();
  g.arc(s * 0.82, s * 0.18, s * 0.14, 0, Math.PI * 2);
  g.fill();

  // small dark disc sitting on the yellow
  g.fillStyle = BAU_BLACK;
  g.beginPath();
  g.arc(s * 0.89, s * 0.12, s * 0.035, 0, Math.PI * 2);
  g.fill();

  // blue square — lower-left
  g.fillStyle = BAU_BLUE;
  g.fillRect(s * 0.07, s * 0.7, s * 0.2, s * 0.2);

  // yellow stripe crossing bottom-right
  g.fillStyle = BAU_YELLOW;
  g.fillRect(s * 0.62, s * 0.82, s * 0.3, s * 0.06);

  // thin black bars — two straight lines forming a subtle grid
  g.fillStyle = BAU_BLACK;
  g.fillRect(0, s * 0.5 - 3, s, 6);
  g.fillRect(s * 0.5 - 3, 0, 6, s);

  // red dot cluster — bottom-right
  g.fillStyle = BAU_RED;
  g.beginPath();
  g.arc(s * 0.78, s * 0.55, s * 0.045, 0, Math.PI * 2);
  g.fill();

  // blue bar — right edge
  g.fillStyle = BAU_BLUE;
  g.fillRect(s * 0.93, s * 0.3, s * 0.045, s * 0.32);

  // small black squares scattered for rhythm
  g.fillStyle = BAU_BLACK;
  g.fillRect(s * 0.42, s * 0.07, s * 0.04, s * 0.04);
  g.fillRect(s * 0.35, s * 0.93, s * 0.03, s * 0.03);
  g.fillRect(s * 0.52, s * 0.76, s * 0.025, s * 0.06);

  // quarter-circle wedge — lower-right (red)
  g.fillStyle = BAU_RED;
  g.beginPath();
  g.moveTo(s, s);
  g.arc(s, s, s * 0.14, Math.PI, Math.PI * 1.5);
  g.closePath();
  g.fill();

  // soften all shapes with a very slight blur via alpha layer
  g.globalCompositeOperation = "source-over";

  // subtle laminate grain across everything — fine noise
  const img = g.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 12;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  g.putImageData(img, 0, 0);

  // fine pepper specks so the material reads as laminate, not vector art
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 0.4 + Math.random() * 1.1;
    g.fillStyle = `rgba(60,60,70,${0.08 + Math.random() * 0.14})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // bright flecks — highlights
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 0.5 + Math.random() * 1.2;
    g.fillStyle = `rgba(255,255,255,${0.12 + Math.random() * 0.2})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1); // one big composition across the whole table
  tex.anisotropy = 16;
  tex.generateMipmaps = true;
  return tex;
}

function makeLeatherNormalTex() {
  const s = 256;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d");
  // base = flat (128,128,255)
  g.fillStyle = "rgb(128,128,255)";
  g.fillRect(0, 0, s, s);
  // bumps
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 3 + Math.random() * 7;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const dx = Math.cos(Math.random() * Math.PI * 2) * 40;
    const dy = Math.sin(Math.random() * Math.PI * 2) * 40;
    grad.addColorStop(0, `rgb(${(128 + dx) | 0},${(128 + dy) | 0},255)`);
    grad.addColorStop(1, "rgba(128,128,255,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

const tableGeom = new THREE.PlaneGeometry(6000, 6000);
const tableMat = new THREE.MeshStandardMaterial({
  map: makeLeatherColorTex(),
  normalMap: makeLeatherNormalTex(),
  normalScale: new THREE.Vector2(0.35, 0.35),
  roughness: 0.52,
  metalness: 0.04,
  color: 0xffffff,
});
const table = new THREE.Mesh(tableGeom, tableMat);
table.rotation.x = -Math.PI / 2;
table.position.y = -440;
table.receiveShadow = true;
scene.add(table);

// back wall for ambient depth (light neutral to match the white desk)
const wallMat = new THREE.MeshStandardMaterial({
  color: 0xe0e0e4,
  roughness: 0.88,
  metalness: 0,
});
const wall = new THREE.Mesh(new THREE.PlaneGeometry(6000, 3000), wallMat);
wall.position.set(0, 560, -1400);
wall.receiveShadow = true;
scene.add(wall);

// --- CSS3D camera built as a 3D box lying flat on the table ---
const cameraEl = document.querySelector(".camera");
const cameraObject = new CSS3DObject(cameraEl);

const CAM_DEPTH = 180; // camera body thickness in world units (chunky chunky instant-cam style)

// outer tilt group (for mouse interaction)
const tilt = new THREE.Group();
cssScene.add(tilt);

// inner rig (the camera box, lying flat)
const rig = new THREE.Group();
rig.rotation.x = -Math.PI / 2; // lie flat: top face points up
tilt.add(rig);

// shadow caster — a horizontal plane the size of the camera footprint
let shadowCaster = null;

function addSideWall(w, h, x, y, rotX, rotY) {
  const el = document.createElement("div");
  el.className = "camera-side-wall";
  el.style.width = w + "px";
  el.style.height = h + "px";
  const obj = new CSS3DObject(el);
  obj.position.set(x, y, 0);
  if (rotX) obj.rotation.x = rotX;
  if (rotY) obj.rotation.y = rotY;
  rig.add(obj);
}

let cameraBodyMesh = null;

function buildAuxCable(W, H) {
  const sideX = -W / 2;
  const sideY = -440 + CAM_DEPTH * 0.55;
  const sideZ = -H * 0.1;

  // positions (along world X, jack points into the camera on the +X side)
  const tipLen = 14;
  const tipX = sideX + 6; // metal tip mostly inside the camera body
  const bodyLen = 22;
  const bodyX = sideX - bodyLen / 2 + 4; // housing juts out from the side wall
  const reliefLen = 10;
  const reliefX = sideX - bodyLen - reliefLen / 2 + 4; // flared grip at the cable side
  const cableStartX = sideX - bodyLen - reliefLen + 4; // cable starts from the relief tip

  // metal tip plugged into the camera
  const jackTip = new THREE.Mesh(
    new THREE.CylinderGeometry(4.5, 4.5, tipLen, 16),
    new THREE.MeshStandardMaterial({
      color: 0xc8c8d0,
      roughness: 0.22,
      metalness: 0.9,
    }),
  );
  jackTip.rotation.z = Math.PI / 2;
  jackTip.position.set(tipX, sideY, sideZ);
  jackTip.castShadow = true;
  scene.add(jackTip);

  // black plastic housing
  const jackBody = new THREE.Mesh(
    new THREE.CylinderGeometry(9, 9, bodyLen, 24),
    new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.55,
      metalness: 0.15,
    }),
  );
  jackBody.rotation.z = Math.PI / 2;
  jackBody.position.set(bodyX, sideY, sideZ);
  jackBody.castShadow = true;
  jackBody.receiveShadow = true;
  scene.add(jackBody);

  // flared strain-relief grip that tapers DOWN to the cable radius
  const cableRadius = 4.5;
  const strainRelief = new THREE.Mesh(
    new THREE.CylinderGeometry(cableRadius * 1.05, 8.5, reliefLen, 20),
    new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.7 }),
  );
  strainRelief.rotation.z = Math.PI / 2;
  strainRelief.position.set(reliefX, sideY, sideZ);
  strainRelief.castShadow = true;
  scene.add(strainRelief);

  // cable starts INSIDE the strain relief and runs straight along the jack axis
  // for a few units so the join is seamless, then curves down to the table.
  // The two near-straight anchor points force the Catmull-Rom curve to exit
  // perpendicular to the relief's outer face instead of curling prematurely.
  const pts = [
    new THREE.Vector3(cableStartX + 6, sideY, sideZ), // inside the relief (hidden)
    new THREE.Vector3(cableStartX - 2, sideY, sideZ), // just emerging
    new THREE.Vector3(cableStartX - 14, sideY - 2, sideZ + 3),
    new THREE.Vector3(cableStartX - 36, sideY - 20, sideZ + 15),
    new THREE.Vector3(cableStartX - 90, -440 + 8, sideZ + 55),
    new THREE.Vector3(cableStartX - 200, -440 + 6, sideZ + 150),
    new THREE.Vector3(cableStartX - 340, -440 + 6, sideZ + 290),
    new THREE.Vector3(cableStartX - 540, -440 + 6, sideZ + 470),
    new THREE.Vector3(cableStartX - 820, -440 + 6, sideZ + 710),
    new THREE.Vector3(cableStartX - 1200, -440 + 6, sideZ + 1000),
    new THREE.Vector3(cableStartX - 1800, -440 + 6, sideZ + 1400),
    new THREE.Vector3(cableStartX - 2600, -440 + 6, sideZ + 2000),
  ];
  const cableCurve = new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.5);
  const cableGeom = new THREE.TubeGeometry(cableCurve, 220, cableRadius, 12, false);
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0x141414,
    roughness: 0.72,
    metalness: 0.05,
  });
  const cable = new THREE.Mesh(cableGeom, cableMat);
  cable.castShadow = true;
  cable.receiveShadow = true;
  scene.add(cable);
}

function buildCameraRig() {
  const rect = cameraEl.getBoundingClientRect();
  const W = rect.width || 540;
  const H = rect.height || 720;

  // HTML top face: sits ON TOP of the 3D body
  cameraObject.position.set(0, 0, CAM_DEPTH / 2 + 0.5);
  rig.add(cameraObject);

  // 3D body mesh (rounded-edge box) — lives in the WebGL scene so edges mold naturally
  const radius = Math.min(42, CAM_DEPTH * 0.4);
  const bodyGeom = new RoundedBoxGeometry(W, CAM_DEPTH, H, 5, radius);

  // shade the sides darker than the top face via per-vertex colors —
  // plastic white with subtle neutral shading, matches CSS body
  const posAttr = bodyGeom.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const topColor = new THREE.Color(0xf2efe8); // plastic white top
  const sideColor = new THREE.Color(0xcac6bc); // light neutral sides
  const bottomColor = new THREE.Color(0x8f8a7f); // soft shadow base
  const topY = CAM_DEPTH / 2;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    const t = (y + topY) / (topY * 2); // 0 at bottom, 1 at top
    // smooth-blend toward side color in the middle, top at the crown, bottom at the base
    let c;
    if (t > 0.75) c = topColor;
    else if (t > 0.55) {
      const k = (t - 0.55) / 0.2;
      c = sideColor.clone().lerp(topColor, k);
    } else if (t > 0.2) c = sideColor;
    else {
      const k = t / 0.2;
      c = bottomColor.clone().lerp(sideColor, k);
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  bodyGeom.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.05,
  });
  cameraBodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
  cameraBodyMesh.castShadow = true;
  cameraBodyMesh.receiveShadow = true;
  cameraBodyMesh.position.y = -440 + CAM_DEPTH / 2;
  scene.add(cameraBodyMesh);

  // sit CSS3D rig on table: bottom face touches table (y = -440)
  tilt.position.y = -440 + CAM_DEPTH / 2;

  // shadow caster — use body mesh directly for shadow (it's already castShadow)
  shadowCaster = cameraBodyMesh;

  buildAuxCable(W, H);

  // sit the shadow-receiver exactly at the top face of the camera body so
  // shutter / BPM / screws / lens / step-button shadows fall onto the cream surface
  if (typeof ctrlShadowReceiver !== "undefined") {
    ctrlShadowReceiver.position.y = -440 + CAM_DEPTH - 0.4;
  }

  positionPerspCam();
  build3DControls();
}

// build after layout so getBoundingClientRect has real dimensions
requestAnimationFrame(() => requestAnimationFrame(buildCameraRig));

// debug hooks
window.__isPlaying = () => playing;
window.__getControls = () => controlMeshes;
window.__projectToScreen = (mesh) => {
  const v = mesh.getWorldPosition(new THREE.Vector3());
  v.project(perspectiveCamera);
  return {
    x: (v.x + 1) * 0.5 * window.innerWidth,
    y: (-v.y + 1) * 0.5 * window.innerHeight,
  };
};
window.__diag = () => {
  const ch = document.querySelector("#controls-host canvas");
  const rect = ch ? ch.getBoundingClientRect() : null;
  return {
    controlMeshes:
      typeof controlMeshes !== "undefined" ? controlMeshes.length : -1,
    controlsSceneChildren: controlsScene.children.length,
    tiltY: tilt.position.y,
    camPos: [
      perspectiveCamera.position.x,
      perspectiveCamera.position.y,
      perspectiveCamera.position.z,
    ].map((v) => v.toFixed(1)),
    ctrlCanvasRect: rect
      ? { w: rect.width, h: rect.height, top: rect.top }
      : "NO CANVAS",
    ctrlHostZ: document.getElementById("controls-host")
      ? getComputedStyle(document.getElementById("controls-host")).zIndex
      : "NO HOST",
    ctrlHostPE: document.getElementById("controls-host")
      ? getComputedStyle(document.getElementById("controls-host")).pointerEvents
      : "NO HOST",
    elementsAtCenter: document
      .elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2)
      .slice(0, 4)
      .map(
        (e) =>
          e.tagName +
          (e.id ? "#" + e.id : "") +
          (e.className
            ? "." + (typeof e.className === "string" ? e.className : "")
            : ""),
      ),
  };
};

// ================ 3D controls (shutter, BPM dial, screws) ================
const controlMeshes = [];
const hiddenHtmlControls = [];

// procedural normal map of vertical ridges (for knurled dial sides)
function makeRidgedNormalTex(ridgeCount = 48) {
  const w = 1024;
  const h = 64;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  const img = g.createImageData(w, h);
  const d = img.data;
  for (let x = 0; x < w; x++) {
    const ridge = (x / w) * ridgeCount;
    const frac = ridge - Math.floor(ridge);
    const nx = -Math.sin(frac * Math.PI * 2); // left slope: -1, top: 0, right: +1
    const r = Math.max(0, Math.min(255, Math.round(128 + nx * 110)));
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      d[i] = r;
      d[i + 1] = 128;
      d[i + 2] = 255;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

// matching tiny color variation across the ridges so they catch light as stripes too
function makeRidgedColorTex(ridgeCount = 48, base = "#d5c99a") {
  const w = 1024;
  const h = 64;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x++) {
    const ridge = (x / w) * ridgeCount;
    const frac = ridge - Math.floor(ridge);
    // darken the valleys between ridges
    const shade = 0.5 + 0.5 * Math.cos(frac * Math.PI * 2); // 1 at crest, 0 at valley
    const alpha = (1 - shade) * 0.35;
    g.fillStyle = `rgba(0,0,0,${alpha})`;
    g.fillRect(x, 0, 1, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

const DIAL_RIDGE_NORMAL = makeRidgedNormalTex(56);
const DIAL_RIDGE_COLOR = makeRidgedColorTex(56);

function rigLocalToWorld(localX, localY, localZ) {
  // rig is rotated -π/2 around X and translated by tilt.position
  // local (x, y, z) -> world (x, tilt.y + z, -y)
  return new THREE.Vector3(localX, (tilt.position.y || 0) + localZ, -localY);
}

function htmlToRigLocal(el) {
  const camRect = cameraEl.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const cx = (r.left + r.right) / 2 - camRect.left;
  const cy = (r.top + r.bottom) / 2 - camRect.top;
  return {
    x: cx - camRect.width / 2,
    y: -(cy - camRect.height / 2),
    w: r.width,
    h: r.height,
  };
}

function hideHtml(el) {
  el.style.visibility = "hidden";
  el.style.pointerEvents = "none";
  hiddenHtmlControls.push(el);
}

function build3DControls() {
  // ---- SHUTTER — big red leathery cylinder ----
  const shutterEl = document.getElementById("play");
  const sh = htmlToRigLocal(shutterEl);
  // match the BPM dial's radius so the two knobs read as the same size
  const bpmElForSize = document.getElementById("bpm-dial");
  const bpForSize = htmlToRigLocal(bpmElForSize);
  const R = (bpForSize.w / 2) * 0.7;
  const shutterGroup = new THREE.Group();
  const shutterHeight = 26;
  const baseRed = 0xd82a1e;
  const playingRed = 0xff4018;

  // procedural red leather color + normal map
  function makeRedLeatherColor() {
    const s = 512;
    const cv = document.createElement("canvas");
    cv.width = cv.height = s;
    const gx = cv.getContext("2d");
    gx.fillStyle = "#c22a1e";
    gx.fillRect(0, 0, s, s);
    // fine grain noise
    const img = gx.getImageData(0, 0, s, s);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 28;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.5));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.5));
    }
    gx.putImageData(img, 0, 0);
    // pebbled darker spots
    for (let i = 0; i < 400; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const r = 3 + Math.random() * 8;
      gx.fillStyle = `rgba(80, 10, 5, ${0.1 + Math.random() * 0.15})`;
      gx.beginPath();
      gx.ellipse(
        x,
        y,
        r,
        r * (0.5 + Math.random() * 0.4),
        Math.random() * Math.PI,
        0,
        Math.PI * 2,
      );
      gx.fill();
    }
    // lighter catches
    for (let i = 0; i < 200; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const r = 2 + Math.random() * 5;
      gx.fillStyle = `rgba(255, 150, 120, ${0.05 + Math.random() * 0.1})`;
      gx.beginPath();
      gx.ellipse(x, y, r, r * 0.6, Math.random() * Math.PI, 0, Math.PI * 2);
      gx.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.anisotropy = 8;
    return tex;
  }

  function makeRedLeatherNormal() {
    const s = 256;
    const cv = document.createElement("canvas");
    cv.width = cv.height = s;
    const gx = cv.getContext("2d");
    gx.fillStyle = "rgb(128,128,255)";
    gx.fillRect(0, 0, s, s);
    // scatter bumps
    for (let i = 0; i < 380; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const r = 3 + Math.random() * 7;
      const grad = gx.createRadialGradient(x, y, 0, x, y, r);
      const dx = Math.cos(Math.random() * Math.PI * 2) * 50;
      const dy = Math.sin(Math.random() * Math.PI * 2) * 50;
      grad.addColorStop(0, `rgb(${128 + (dx | 0)},${128 + (dy | 0)},255)`);
      grad.addColorStop(1, "rgba(128,128,255,0)");
      gx.fillStyle = grad;
      gx.beginPath();
      gx.arc(x, y, r, 0, Math.PI * 2);
      gx.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    return tex;
  }

  const shutterBodyMat = new THREE.MeshStandardMaterial({
    color: baseRed,
    map: makeRedLeatherColor(),
    normalMap: makeRedLeatherNormal(),
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.62,
    metalness: 0.06,
  });
  // bezel ring that the button sits in — gives the shutter a recessed mount look
  const shutterBezel = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 1.22, R * 1.26, shutterHeight - 4, 48),
    new THREE.MeshStandardMaterial({
      color: 0x161618,
      roughness: 0.45,
      metalness: 0.45,
    }),
  );
  shutterBezel.castShadow = true;
  shutterBezel.receiveShadow = true;
  shutterBezel.position.y = -3;
  shutterGroup.add(shutterBezel);

  const shutterBody = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R * 1.03, shutterHeight, 56),
    shutterBodyMat,
  );
  shutterBody.castShadow = true;
  shutterBody.receiveShadow = true;
  shutterBody.userData = { group: shutterGroup };
  shutterGroup.add(shutterBody);
  controlMeshes.push(shutterBody);

  // vinyl disc — sits INSIDE the case at the bottom when playing
  const vinyl = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 0.78, R * 0.78, 2.6, 48),
    new THREE.MeshStandardMaterial({
      color: 0x0a0505,
      roughness: 0.45,
      metalness: 0.1,
    }),
  );
  const VINYL_FLOOR_Y = -shutterHeight / 2 + 2.2; // inside at the bottom
  vinyl.position.y = VINYL_FLOOR_Y;
  vinyl.visible = false;
  shutterGroup.add(vinyl);

  // (the inner orange label + spindle hole were reading as a second disc —
  // keep the vinyl as a single dark disc so there's only one "record" visible)

  const shutterWorld = rigLocalToWorld(sh.x, sh.y, 90 + shutterHeight / 2);
  shutterGroup.position.copy(shutterWorld);
  shutterGroup.userData = {
    type: "shutter",
    body: shutterBody,
    bodyMat: shutterBodyMat,
    baseColor: baseRed,
    playingColor: playingRed,
    vinyl,
    restY: shutterGroup.position.y,
  };
  controlsScene.add(shutterGroup);
  hideHtml(shutterEl);

  // ---- BPM DIAL (smaller than the HTML slot so the display below it stays visible) ----
  const bpmEl = document.getElementById("bpm-dial");
  const bp = htmlToRigLocal(bpmEl);
  const bpmRadius = (bp.w / 2) * 0.7; // shrink for legibility
  const bpmGroup = new THREE.Group();

  const bpmHeight = 18;
  const bpmSideMat = new THREE.MeshStandardMaterial({
    color: 0xd5c99a,
    roughness: 0.38,
    metalness: 0.7,
    normalMap: DIAL_RIDGE_NORMAL,
    normalScale: new THREE.Vector2(0.9, 0.9),
    map: DIAL_RIDGE_COLOR,
  });
  const bpmCapMat = new THREE.MeshStandardMaterial({
    color: 0xd5c99a,
    roughness: 0.42,
    metalness: 0.65,
  });
  const bpmBody = new THREE.Mesh(
    new THREE.CylinderGeometry(bpmRadius, bpmRadius * 1.03, bpmHeight, 56),
    // CylinderGeometry material groups: [side, top, bottom]
    [bpmSideMat, bpmCapMat, bpmCapMat],
  );
  bpmBody.castShadow = true;
  bpmGroup.add(bpmBody);

  const bpmTop = new THREE.Mesh(
    new THREE.CylinderGeometry(bpmRadius * 0.94, bpmRadius * 0.94, 2, 40),
    new THREE.MeshStandardMaterial({
      color: 0x222024,
      roughness: 0.5,
      metalness: 0.5,
    }),
  );
  bpmTop.position.y = bpmHeight / 2 + 1;
  bpmGroup.add(bpmTop);

  const bpmPointer = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1.1, bpmRadius * 0.55),
    new THREE.MeshStandardMaterial({
      color: 0xffd24a,
      roughness: 0.4,
      emissive: 0x2a1a00,
      emissiveIntensity: 0.3,
    }),
  );
  bpmPointer.position.y = bpmHeight / 2 + 2.5;
  bpmPointer.position.z = -bpmRadius * 0.35;
  bpmGroup.add(bpmPointer);

  bpmGroup.position.copy(rigLocalToWorld(bp.x, bp.y, 90 + bpmHeight / 2));
  bpmGroup.userData = {
    type: "bpm",
    body: bpmBody,
    top: bpmTop,
    pointer: bpmPointer,
  };
  bpmBody.userData = { group: bpmGroup };
  bpmTop.userData = { group: bpmGroup };
  bpmPointer.userData = { group: bpmGroup };
  controlsScene.add(bpmGroup);
  controlMeshes.push(bpmBody, bpmTop, bpmPointer);
  hideHtml(bpmEl);

  // ---- SCREWS (4 knobs) ----
  // All vertical dimensions scale with p.w so the dial keeps its
  // original aspect ratio (puck-shaped) when CSS resizes the .screw.
  document.querySelectorAll(".screw").forEach((screwEl) => {
    const p = htmlToRigLocal(screwEl);
    const param = screwEl.dataset.param;
    const group = new THREE.Group();

    const SCREW_BASE_W = 46; // CSS width the height numbers below were tuned for
    const sScale = p.w / SCREW_BASE_W;
    const sheight = 18 * sScale;
    const topH = 1.5 * sScale;
    const pointerW = 1.5 * sScale;
    const pointerH = 0.8 * sScale;
    const pointerYGap = 1.8 * sScale;
    const screwSideMat = new THREE.MeshStandardMaterial({
      color: 0xd5c99a,
      roughness: 0.36,
      metalness: 0.8,
      normalMap: DIAL_RIDGE_NORMAL,
      normalScale: new THREE.Vector2(0.85, 0.85),
      map: DIAL_RIDGE_COLOR,
    });
    const screwCapMat = new THREE.MeshStandardMaterial({
      color: 0xd5c99a,
      roughness: 0.4,
      metalness: 0.75,
    });
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(p.w / 2, (p.w / 2) * 1.05, sheight, 48),
      [screwSideMat, screwCapMat, screwCapMat],
    );
    body.castShadow = true;
    group.add(body);

    const top = new THREE.Mesh(
      new THREE.CylinderGeometry((p.w / 2) * 0.88, (p.w / 2) * 0.88, topH, 32),
      new THREE.MeshStandardMaterial({
        color: 0x1e1e22,
        roughness: 0.55,
        metalness: 0.4,
      }),
    );
    top.position.y = sheight / 2 + topH / 2;
    group.add(top);

    const pointer = new THREE.Mesh(
      new THREE.BoxGeometry(pointerW, pointerH, (p.w / 2) * 0.5),
      new THREE.MeshStandardMaterial({
        color: 0xffd24a,
        roughness: 0.4,
        emissive: 0x2a1a00,
        emissiveIntensity: 0.35,
      }),
    );
    pointer.position.y = sheight / 2 + pointerYGap;
    pointer.position.z = (-p.w / 2) * 0.28;
    group.add(pointer);

    group.position.copy(rigLocalToWorld(p.x, p.y, 90 + sheight / 2));
    group.userData = { type: "screw", param, body, top, pointer };
    body.userData = { group };
    top.userData = { group };
    pointer.userData = { group };

    // initial rotation from screwState
    const s = screwState[param];
    const range = s.max - s.min;
    const rotRad = ((s.value - s.min) / range) * Math.PI * 1.5 - Math.PI * 0.75;
    group.rotation.y = rotRad;

    controlsScene.add(group);
    controlMeshes.push(body, top, pointer);
    hideHtml(screwEl);
  });

  // initial BPM dial rotation
  const bpmRot =
    ((bpmValue - BPM_MIN) / (BPM_MAX - BPM_MIN)) * Math.PI * 1.5 -
    Math.PI * 0.75;
  bpmGroup.rotation.y = bpmRot;

  // ---- LENS — protruding LatheGeometry with a recessed crater ----
  const lensEl = document.getElementById("lens");
  const le = htmlToRigLocal(lensEl);
  const Rmax = le.w / 2;

  const r_glass = Rmax * 0.42;
  const r_rim_in = Rmax * 0.52;
  const r_rim_out = Rmax * 0.62;
  const r_tier2 = Rmax * 0.76;
  const r_tier1 = Rmax * 0.88;

  const profile = [
    new THREE.Vector2(0.01, 8), // crater floor (slightly inset from axis to avoid degenerate)
    new THREE.Vector2(r_glass, 8), // glass edge
    new THREE.Vector2(r_glass, 28), // crater wall (inside)
    new THREE.Vector2(r_rim_in, 30), // crater inner lip
    new THREE.Vector2(r_rim_out, 30), // crater outer lip (flat rim top)
    new THREE.Vector2(r_rim_out, 22), // step down
    new THREE.Vector2(r_tier2, 22), // tier 3
    new THREE.Vector2(r_tier2, 16), // step
    new THREE.Vector2(r_tier1, 16), // tier 2
    new THREE.Vector2(r_tier1, 10), // step
    new THREE.Vector2(Rmax, 10), // outer tier 1
    new THREE.Vector2(Rmax, 0), // outer wall down to base
  ];

  // detail texture — each V band is a different tier color so rings read top-down
  function makeLensDetailTex() {
    const w = 2048,
      h = 1024;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    // bands defined by end-V (V goes top→bottom = 0→1 on the canvas,
    // which matches profile start→end)
    const bands = [
      { end: 1 / 11, color: "#0a0a0a" }, // glass floor (hidden by glass disc)
      { end: 2 / 11, color: "#080808" }, // crater wall (rising)
      { end: 3 / 11, color: "#3a3a3c" }, // crater lip
      { end: 4 / 11, color: "#8a8a94" }, // rim top — SILVER
      { end: 5 / 11, color: "#2a2a2e" }, // step down
      { end: 6 / 11, color: "#4a4a4e" }, // tier 3 top
      { end: 7 / 11, color: "#1a1a1e" }, // step
      { end: 8 / 11, color: "#3a3a3e" }, // tier 2 top
      { end: 9 / 11, color: "#101012" }, // step
      { end: 10 / 11, color: "#2a2a2c" }, // tier 1 outer
      { end: 1.0, color: "#050505" }, // outer wall down
    ];
    let prevY = 0;
    for (const b of bands) {
      const endY = Math.round(b.end * h);
      g.fillStyle = b.color;
      g.fillRect(0, prevY, w, endY - prevY);
      prevY = endY;
    }
    // concentric circular ridges — horizontal stripes, extended PAST both edges
    // so the RepeatWrapping seam never leaves a sub-pixel gap
    const ridgeCount = 120;
    const rimBandStart = 3 / 11;
    const rimBandEnd = 4 / 11;
    for (let i = 0; i < ridgeCount; i++) {
      const yf = i / ridgeCount;
      if (yf >= rimBandStart - 0.01 && yf <= rimBandEnd + 0.01) continue;
      const y = yf * h;
      g.globalAlpha = 0.96;
      g.fillStyle = "#000000";
      g.fillRect(-2, y, w + 4, 1.4);
    }
    g.globalAlpha = 1;

    // engraved rim markings — text that wraps seamlessly around the lens ring.
    // font size is re-scaled so N copies tile EXACTLY into the full texture width,
    // which means the wrap at U=0/1 has no visible gap/cut.
    const rimY = ((rimBandStart + rimBandEnd) / 2) * h;
    g.fillStyle = "#161618";
    g.textBaseline = "middle";
    g.textAlign = "left";
    // rim engraving — use a text that starts with the same separator it ends with
    // so the wrap at U=0/1 reads as a natural continuation, not a cut.
    const rimText = " ·  TECHNO·1  ·  AUTOFOCUS  ·  f/1.8  ·  35mm ";
    const BASE_FONT = 40;
    g.font = `bold ${BASE_FONT}px ui-monospace, monospace`;
    const measured = g.measureText(rimText).width;
    const copies = Math.max(1, Math.round(w / measured));
    const slot = w / copies;
    const scale = slot / measured;
    const tuned = BASE_FONT * scale;
    g.font = `bold ${tuned}px ui-monospace, monospace`;
    for (let i = 0; i < copies; i++) {
      // overlap each copy by 1px so any subpixel rounding still covers the seam
      g.fillText(rimText, i * slot, rimY);
    }
    // draw one extra copy straddling the wrap edge to guarantee no visible cut
    g.fillText(rimText, -slot + 1, rimY);
    g.fillText(rimText, w - 1, rimY);

    // secondary aperture markings on the tier 3 band — tiny ticks & a scale
    const tier3Y = ((5 / 11 + 6 / 11) / 2) * h;
    g.fillStyle = "#d0d0d4";
    g.font = "bold 18px ui-monospace, monospace";
    g.textAlign = "center";
    const marks = ["f/1.8", "2.8", "4", "5.6", "8", "11", "16", "∞"];
    for (let i = 0; i < marks.length; i++) {
      const x = ((i + 0.5) / marks.length) * w;
      g.fillText(marks[i], x, tier3Y);
      g.fillRect(x - 0.6, tier3Y + 14, 1.2, 6);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    return tex;
  }
  const lensDetailTex = makeLensDetailTex();

  const lensShellMat = new THREE.MeshStandardMaterial({
    map: lensDetailTex,
    roughness: 0.38,
    metalness: 0.5,
    side: THREE.DoubleSide,
  });
  const lensGeom = new THREE.LatheGeometry(profile, 96);
  lensGeom.computeVertexNormals();
  const lensShell = new THREE.Mesh(lensGeom, lensShellMat);
  lensShell.castShadow = true;
  lensShell.receiveShadow = true;
  // lift the lens a few units above the body top so the outer cylindrical
  // wall's base isn't coplanar with the body surface — coplanar meeting
  // creates a visible seam where the materials meet (was most obvious at 6 o'clock)
  lensShell.position.copy(rigLocalToWorld(le.x, le.y, 90 + 3));
  controlsScene.add(lensShell);

  // Decorative black-shiny band wrapping the outer wall at 6 o'clock — like
  // a grip/badge stripe at the bottom of a real lens. Sits just outside the
  // lathe's outer wall so it stands proud and catches light. The arc faces
  // -Z because the lens-wrap's "6 o'clock" (visual bottom) is HTML-down,
  // and htmlToRigLocal flips y → world becomes +Z = HTML-down. We point the
  // arc toward the front-bottom of the device.
  const bandThetaCenter = 0;
  const bandThetaWidth = Math.PI * 2; // TEMP: full ring to verify visibility
  const bandRadius = Rmax + 1.5;
  const bandHeight = 9;
  const bandGeom = new THREE.CylinderGeometry(
    bandRadius,
    bandRadius,
    bandHeight,
    64,
    1,
    true,
    bandThetaCenter - bandThetaWidth / 2,
    bandThetaWidth,
  );
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0x080808,
    metalness: 0.95,
    roughness: 0.05,
    envMapIntensity: 1.6,
    side: THREE.DoubleSide,
  });
  const band = new THREE.Mesh(bandGeom, bandMat);
  band.castShadow = true;
  band.receiveShadow = true;
  // y center halfway up the outer wall (which spans 0..10 in lathe-local)
  band.position.copy(rigLocalToWorld(le.x, le.y, 90 + 3 + 5));
  controlsScene.add(band);

  // Glass disc — inside the crater, displays the scope canvas
  const scopeCanvasEl = document.getElementById("scope");
  const scopeTex = new THREE.CanvasTexture(scopeCanvasEl);
  scopeTex.needsUpdate = true;
  // Use MeshBasicMaterial so the scope canvas is shown 1:1 regardless of view
  // angle. MeshStandardMaterial reflected the bright sky environment when
  // looking straight down at the device on mobile, washing out the texture.
  const glassMat = new THREE.MeshBasicMaterial({
    map: scopeTex,
    toneMapped: false,
  });
  const glassDisc = new THREE.Mesh(
    new THREE.CircleGeometry(r_glass * 0.94, 64),
    glassMat,
  );
  glassDisc.rotation.x = -Math.PI / 2;
  glassDisc.position.copy(rigLocalToWorld(le.x, le.y, 90 + 3 + 9));
  controlsScene.add(glassDisc);

  // primary glare — bright crescent offset toward the sun (upper-left)
  const glareTex = (() => {
    const s = 256;
    const c = document.createElement("canvas");
    c.width = s;
    c.height = s;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(
      s * 0.35,
      s * 0.3,
      0,
      s / 2,
      s / 2,
      s / 2,
    );
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(0.25, "rgba(220,235,255,0.55)");
    grad.addColorStop(0.6, "rgba(180,210,255,0.12)");
    grad.addColorStop(1, "rgba(180,210,255,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    g.fill();
    return new THREE.CanvasTexture(c);
  })();
  // lens glare removed per spec — keep a dummy hidden mesh so downstream
  // refs (syncGlareToSun) still have something to target without crashing
  const glare = new THREE.Mesh(
    new THREE.CircleGeometry(0.01, 4),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  glare.visible = false;
  controlsScene.add(glare);

  // Earth is now painted on the scope canvas behind the moon (see drawEarthBehindMoon)
  // the old hotspot mesh stays but is hidden so existing refs don't break
  function _makeEarthTex_legacy() {
    const s = 256;
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const gx = c.getContext("2d");
    // ocean base
    const ocean = gx.createRadialGradient(
      s * 0.35,
      s * 0.32,
      0,
      s * 0.5,
      s * 0.5,
      s * 0.5,
    );
    ocean.addColorStop(0, "#7cc4ea");
    ocean.addColorStop(0.5, "#2e82cc");
    ocean.addColorStop(1, "#061f54");
    gx.fillStyle = ocean;
    gx.beginPath();
    gx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    gx.fill();
    // clip to disc + draw continents
    gx.save();
    gx.beginPath();
    gx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    gx.clip();
    const continents = [
      { x: 0.32, y: 0.3, rx: 0.22, ry: 0.14, rot: 0.4 },
      { x: 0.58, y: 0.36, rx: 0.17, ry: 0.11, rot: -0.5 },
      { x: 0.62, y: 0.62, rx: 0.2, ry: 0.15, rot: 0.2 },
      { x: 0.3, y: 0.68, rx: 0.14, ry: 0.12, rot: 1.1 },
      { x: 0.48, y: 0.8, rx: 0.08, ry: 0.05, rot: 0 },
    ];
    for (const k of continents) {
      const grad = gx.createRadialGradient(
        k.x * s,
        k.y * s,
        0,
        k.x * s,
        k.y * s,
        Math.max(k.rx, k.ry) * s,
      );
      grad.addColorStop(0, "#4aa54a");
      grad.addColorStop(0.7, "#2e7a30");
      grad.addColorStop(1, "rgba(46, 122, 48, 0)");
      gx.fillStyle = grad;
      gx.beginPath();
      gx.ellipse(k.x * s, k.y * s, k.rx * s, k.ry * s, k.rot, 0, Math.PI * 2);
      gx.fill();
    }
    // a few wisps of cloud
    gx.fillStyle = "rgba(255, 255, 255, 0.35)";
    const clouds = [
      { x: 0.45, y: 0.22, rx: 0.12, ry: 0.04 },
      { x: 0.22, y: 0.5, rx: 0.1, ry: 0.035 },
      { x: 0.68, y: 0.48, rx: 0.09, ry: 0.03 },
    ];
    for (const cl of clouds) {
      gx.beginPath();
      gx.ellipse(cl.x * s, cl.y * s, cl.rx * s, cl.ry * s, 0, 0, Math.PI * 2);
      gx.fill();
    }
    gx.restore();
    // specular highlight
    const hi = gx.createRadialGradient(
      s * 0.3,
      s * 0.25,
      0,
      s * 0.3,
      s * 0.25,
      s * 0.28,
    );
    hi.addColorStop(0, "rgba(255, 255, 255, 0.55)");
    hi.addColorStop(1, "rgba(255, 255, 255, 0)");
    gx.fillStyle = hi;
    gx.beginPath();
    gx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    gx.fill();
    // atmospheric rim glow
    const rim = gx.createRadialGradient(
      s / 2,
      s / 2,
      s * 0.44,
      s / 2,
      s / 2,
      s / 2,
    );
    rim.addColorStop(0, "rgba(120, 180, 255, 0)");
    rim.addColorStop(1, "rgba(120, 180, 255, 0.6)");
    gx.fillStyle = rim;
    gx.beginPath();
    gx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    gx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    return tex;
  }
  const hotspot = new THREE.Mesh(
    new THREE.CircleGeometry(r_glass * 0.01, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hotspot.visible = false; // Earth now rendered on the scope canvas
  controlsScene.add(hotspot);

  // Position the glare and hotspot based on the three.js sun's horizontal direction
  // so the highlight actually comes from the scene light rather than being hard-coded.
  function syncGlareToSun() {
    const lensW = rigLocalToWorld(le.x, le.y, 90 + 3 + 9.4);
    const toSun = new THREE.Vector3().subVectors(sun.position, lensW);
    toSun.y = 0; // project onto the horizontal lens plane
    if (toSun.lengthSq() < 1e-6) return;
    toSun.normalize();

    // rotate the glare texture so its bright side points toward the sun
    const yaw = Math.atan2(toSun.x, toSun.z);
    glare.rotation.z = yaw;

    const offset = r_glass * 0.22;
    glare.position.set(
      lensW.x + toSun.x * offset * 0.5,
      lensW.y,
      lensW.z + toSun.z * offset * 0.5,
    );

    const hotOffset = r_glass * 0.45;
    hotspot.position.set(
      lensW.x + toSun.x * hotOffset,
      lensW.y + 0.2,
      lensW.z + toSun.z * hotOffset,
    );
  }
  syncGlareToSun();
  window.__syncGlareToSun = syncGlareToSun;

  // expose scope tex so animate loop can refresh it
  window.__scopeTex = scopeTex;

  // hide the HTML lens visual (rings + glass + led) but keep the label readable
  document
    .querySelectorAll("#lens > .ring, #lens > .glass, #lens > .led")
    .forEach((el) => {
      el.style.visibility = "hidden";
    });
  lensEl.style.background = "transparent";
  lensEl.style.boxShadow = "none";

  // number textures for 1-16 — black glyph inside a solid white circle label,
  // so the digit always sits on a clean white disc regardless of button color
  const numberTex = [];
  for (let n = 1; n <= 16; n++) {
    const sz = 192;
    const cv = document.createElement("canvas");
    cv.width = cv.height = sz;
    const gx = cv.getContext("2d");
    gx.clearRect(0, 0, sz, sz);
    // white circle badge — fills ~88% of the tile, leaves a small breathing margin
    const r = sz * 0.44;
    gx.beginPath();
    gx.arc(sz / 2, sz / 2, r, 0, Math.PI * 2);
    gx.fillStyle = "#ffffff";
    gx.fill();
    // subtle edge ring so the badge reads as a disc on bright button colors
    gx.lineWidth = 2;
    gx.strokeStyle = "rgba(0,0,0,0.12)";
    gx.stroke();
    // single-digit numbers render a touch larger than two-digit ones
    const fontPx = String(n).length === 1 ? 118 : 94;
    gx.font = `900 ${fontPx}px system-ui, sans-serif`;
    gx.textAlign = "center";
    gx.textBaseline = "middle";
    gx.fillStyle = "#050505";
    gx.fillText(String(n), sz / 2, sz / 2 + 4);
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = 16;
    t.minFilter = THREE.LinearMipMapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    numberTex.push(t);
  }

  // ---- STEP BUTTONS (48 = 16 × 3 tracks) ----
  document.querySelectorAll(".step").forEach((stepEl) => {
    const p = htmlToRigLocal(stepEl);
    const track = stepEl.dataset.track;
    const idx = parseInt(stepEl.dataset.index, 10);
    const w = Math.max(8, p.w - 1);
    // on mobile, grow each step vertically (screen-Z) so finger taps catch
    // even when off-center. The 8px gap between sequencer rows caps how far
    // we can expand before visually colliding with the next track.
    const dPad = _isMobile ? 1.28 : 1.0;
    const d = Math.max(8, p.h * dPad - 1);
    const h = 6;

    const geom = new RoundedBoxGeometry(w, h, d, 2, 1.4);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xe8e0d0,
      roughness: 0.55,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.position.copy(rigLocalToWorld(p.x, p.y, 90 + h / 2));
    mesh.userData = {
      type: "step",
      track,
      idx,
      restY: mesh.position.y,
      mat,
    };
    controlsScene.add(mesh);
    controlMeshes.push(mesh);

    // Number label decal ON TOP of the step button — larger so it's legible
    const labelSize = Math.min(w, d) * 0.92;
    const labelGeom = new THREE.PlaneGeometry(labelSize, labelSize);
    const labelMat = new THREE.MeshBasicMaterial({
      map: numberTex[idx],
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
    });
    const label = new THREE.Mesh(labelGeom, labelMat);
    label.rotation.x = -Math.PI / 2;
    label.position.set(
      mesh.position.x,
      mesh.position.y + h / 2 + 0.15,
      mesh.position.z,
    );
    label.userData = { type: "stepLabel", idx, parent: mesh };
    controlsScene.add(label);
    mesh.userData.label = label;

    stepEl.dataset.mesh = idx + "-" + track;
    syncStepMesh(mesh);
    hideHtml(stepEl);
  });

  // ---- PHOTO PRINT (invisible hit-only mesh) ----
  // The visual stays as the HTML photo-print inside #css3d-host. This mesh
  // sits in controlsScene purely so the raycaster can route taps on the
  // print to the save handler without the 3D controls canvas swallowing them.
  const printEl = document.getElementById("photo-print");
  if (printEl) {
    const pp = htmlToRigLocal(printEl);
    const printGeom = new THREE.PlaneGeometry(pp.w, pp.h);
    const printMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const printMesh = new THREE.Mesh(printGeom, printMat);
    printMesh.rotation.x = -Math.PI / 2;
    // sit just above the table so it's hit before any background plane
    printMesh.position.copy(rigLocalToWorld(pp.x, pp.y, 92));
    printMesh.userData = { type: "photo" };
    controlsScene.add(printMesh);
    controlMeshes.push(printMesh);
  }
}

function syncStepMesh(mesh) {
  const { track, idx, mat, restY, label } = mesh.userData;
  let on = false;
  let color = 0xe8e0d0; // off
  let emissiveHex = 0x000000;
  let emissiveI = 0;
  if (track === "lead") {
    if (patterns.lead[idx] >= 0) {
      on = true;
      color = 0xff6b3d;
      emissiveHex = 0xff4a18; // illuminated glow on the lead row
      emissiveI = 0.9;
    }
  } else if (patterns[track][idx]) {
    on = true;
    color = 0x1a1a1a;
  }
  mat.color.setHex(color);
  mat.emissive.setHex(emissiveHex);
  mat.emissiveIntensity = emissiveI;
  mesh.position.y = restY - (on ? 2 : 0);
  mesh.userData.on = on;
  if (label) {
    label.position.y = mesh.position.y + 3.15;
  }
}

// ================ raycaster for 3D control interaction ================
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let activeControl = null;

function raycastAt(e) {
  pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, perspectiveCamera);
  const hits = raycaster.intersectObjects(controlMeshes, false);
  return hits[0] || null;
}

function animatePress(group, amount = 5) {
  const rest = group.userData.restY ?? group.position.y;
  group.userData.restY = rest;
  group.position.y = rest - amount;
  setTimeout(() => {
    group.position.y = rest;
  }, 120);
}

// paint state for step drag
let stepPaint = null;

function triggerStep3D(mesh) {
  const { track, idx } = mesh.userData;
  if (track === "lead") {
    let v = patterns.lead[idx] + 1;
    if (v >= SCALE.length) v = -1;
    patterns.lead[idx] = v;
    stepPaint = { track, value: v };
  } else {
    const next = !patterns[track][idx];
    patterns[track][idx] = next;
    stepPaint = { track, value: next };
  }
  syncStepMesh(mesh);
  animateStepPress(mesh);
}

function animateStepPress(mesh) {
  const rest = mesh.userData.restY - (mesh.userData.on ? 2 : 0);
  const label = mesh.userData.label;
  mesh.position.y = rest - 3;
  if (label) label.position.y = mesh.position.y + 3.15;
  setTimeout(() => {
    mesh.position.y = rest;
    if (label) label.position.y = mesh.position.y + 3.15;
  }, 100);
}

function paintStep3D(mesh) {
  if (!stepPaint) return;
  const { track, idx } = mesh.userData;
  if (track !== stepPaint.track) return;
  if (track === "lead") {
    if (patterns.lead[idx] === stepPaint.value) return;
    patterns.lead[idx] = stepPaint.value;
  } else {
    if (patterns[track][idx] === stepPaint.value) return;
    patterns[track][idx] = stepPaint.value;
  }
  syncStepMesh(mesh);
}

controlsRenderer.domElement.addEventListener("pointerdown", (e) => {
  const hit = raycastAt(e);
  if (!hit) return;
  const obj = hit.object;
  const data = obj.userData;

  if (data.type === "step") {
    e.preventDefault();
    triggerStep3D(obj);
    return;
  }

  if (data.type === "photo") {
    e.preventDefault();
    handleSaveTap();
    return;
  }

  const group = data.group;
  if (!group) return;
  const gdata = group.userData;

  if (gdata.type === "shutter") {
    e.preventDefault();
    animatePress(group);
    togglePlay();
  } else if (gdata.type === "bpm") {
    e.preventDefault();
    activeControl = {
      kind: "bpm",
      group,
      startY: e.clientY,
      startVal: bpmValue,
    };
  } else if (gdata.type === "screw") {
    e.preventDefault();
    const s = screwState[gdata.param];
    activeControl = {
      kind: "screw",
      group,
      param: gdata.param,
      startY: e.clientY,
      startVal: s.value,
    };
  }
});

controlsRenderer.domElement.addEventListener("pointermove", (e) => {
  if (!stepPaint) return;
  const hit = raycastAt(e);
  if (hit && hit.object.userData.type === "step") {
    paintStep3D(hit.object);
  }
});

window.addEventListener("pointerup", () => {
  stepPaint = null;
});
window.addEventListener("pointercancel", () => {
  stepPaint = null;
});

window.addEventListener("pointermove", (e) => {
  if (!activeControl) return;
  const dy = activeControl.startY - e.clientY;
  if (activeControl.kind === "bpm") {
    setBpm(activeControl.startVal + dy * 0.5);
    const rot =
      ((bpmValue - BPM_MIN) / (BPM_MAX - BPM_MIN)) * Math.PI * 1.5 -
      Math.PI * 0.75;
    activeControl.group.rotation.y = rot;
  } else if (activeControl.kind === "screw") {
    const s = screwState[activeControl.param];
    const range = s.max - s.min;
    const next = Math.max(
      s.min,
      Math.min(s.max, activeControl.startVal + (dy / 120) * range),
    );
    s.value = next;
    s.apply(next);
    const rot = ((next - s.min) / range) * Math.PI * 1.5 - Math.PI * 0.75;
    activeControl.group.rotation.y = rot;
  }
});

window.addEventListener("pointerup", () => (activeControl = null));
window.addEventListener("pointercancel", () => (activeControl = null));

// let non-control clicks pass through to the CSS3D layer (for step buttons)
controlsRenderer.domElement.addEventListener("click", (e) => {
  const hit = raycastAt(e);
  if (hit) return; // handled
  // otherwise do nothing — the pointerdown on steps already went through before this layer blocked
});

// when a clicked spot isn't a control, pass the event down to step buttons via elementsFromPoint
controlsRenderer.domElement.addEventListener(
  "pointerdown",
  (e) => {
    const hit = raycastAt(e);
    if (hit) return; // handled by 3D controls
    // forward to whichever step is under the cursor
    const under = document.elementsFromPoint(e.clientX, e.clientY);
    const step = under.find(
      (el) => el.classList && el.classList.contains("step"),
    );
    if (step) {
      // simulate a pointerdown on the step
      step.dispatchEvent(new PointerEvent("pointerdown", e));
    }
  },
  true,
);

// update shutter visuals when play state changes — watch DOM class on #play
const _origToggle = togglePlay;
window.__updateShutterVisual = function () {
  const shutterMesh = controlMeshes.find(
    (m) => m.userData.group && m.userData.group.userData.type === "shutter",
  );
  if (!shutterMesh) return;
  const d = shutterMesh.userData.group.userData;
  if (playing) {
    // translucent red case so the spinning vinyl at the floor is visible
    d.bodyMat.color.setHex(d.playingColor);
    d.bodyMat.transparent = true;
    d.bodyMat.opacity = 0.32;
    d.bodyMat.roughness = 0.1;
    d.bodyMat.metalness = 0.0;
    d.bodyMat.depthWrite = false;
    d.bodyMat.needsUpdate = true;
    d.body.renderOrder = 2;
    d.body.visible = true;
    d.vinyl.visible = true;
    d.vinyl.renderOrder = 1;
  } else {
    // restore the opaque leather finish
    d.bodyMat.color.setHex(d.baseColor);
    d.bodyMat.transparent = false;
    d.bodyMat.opacity = 1;
    d.bodyMat.roughness = 0.62;
    d.bodyMat.metalness = 0.06;
    d.bodyMat.depthWrite = true;
    d.bodyMat.needsUpdate = true;
    d.body.renderOrder = 0;
    d.body.visible = true;
    d.vinyl.visible = false;
  }
};

// camera sits still on the table — no cursor-driven tilt

// --- resize ---
function onResize() {
  perspectiveCamera.aspect = window.innerWidth / window.innerHeight;
  positionPerspCam();
  perspectiveCamera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  cssRenderer.setSize(window.innerWidth, window.innerHeight);
  controlsRenderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener("resize", onResize);

// --- time-of-day lighting ---
function lerpHex(a, b, t) {
  const ar = (a >> 16) & 0xff,
    ag = (a >> 8) & 0xff,
    ab = a & 0xff;
  const br = (b >> 16) & 0xff,
    bg = (b >> 8) & 0xff,
    bb = b & 0xff;
  return (
    (Math.round(ar + (br - ar) * t) << 16) |
    (Math.round(ag + (bg - ag) * t) << 8) |
    Math.round(ab + (bb - ab) * t)
  );
}

const dayStops = [
  { h: 0, sky: 0x050815, sun: 0x4060a0, sunI: 0.3, amb: 0x0a0f28, ambI: 0.2 },
  { h: 5, sky: 0x1a1540, sun: 0x5060a0, sunI: 0.4, amb: 0x15142a, ambI: 0.25 },
  {
    h: 6.5,
    sky: 0x8a5040,
    sun: 0xffa060,
    sunI: 0.75,
    amb: 0x3a2820,
    ambI: 0.4,
  },
  { h: 8, sky: 0xa0b0cc, sun: 0xffd88a, sunI: 1.0, amb: 0x6a7888, ambI: 0.55 },
  { h: 12, sky: 0x90c0ee, sun: 0xfff4d8, sunI: 1.25, amb: 0x8898a8, ambI: 0.7 },
  { h: 16, sky: 0x8ab8dd, sun: 0xffe0aa, sunI: 1.1, amb: 0x7888a0, ambI: 0.6 },
  {
    h: 18,
    sky: 0xff7a3d,
    sun: 0xff7a40,
    sunI: 0.85,
    amb: 0x503028,
    ambI: 0.45,
  },
  { h: 20, sky: 0x3a1850, sun: 0x8050a0, sunI: 0.5, amb: 0x1a0830, ambI: 0.3 },
  { h: 22, sky: 0x0a0820, sun: 0x3a4080, sunI: 0.35, amb: 0x0a0818, ambI: 0.2 },
  { h: 24, sky: 0x050815, sun: 0x4060a0, sunI: 0.3, amb: 0x0a0f28, ambI: 0.2 },
];

function getTimeLight() {
  const h =
    window.__timeOverride != null
      ? window.__timeOverride
      : new Date().getHours() + new Date().getMinutes() / 60;
  for (let i = 0; i < dayStops.length - 1; i++) {
    const a = dayStops[i],
      b = dayStops[i + 1];
    if (h >= a.h && h < b.h) {
      const t = (h - a.h) / (b.h - a.h);
      return {
        sky: lerpHex(a.sky, b.sky, t),
        sun: lerpHex(a.sun, b.sun, t),
        sunI: a.sunI + (b.sunI - a.sunI) * t,
        amb: lerpHex(a.amb, b.amb, t),
        ambI: a.ambI + (b.ambI - a.ambI) * t,
        hour: h,
      };
    }
  }
  return { ...dayStops[0], hour: h };
}

function applyTimeLight() {
  const l = getTimeLight();
  scene.background = new THREE.Color(l.sky);
  scene.fog = new THREE.Fog(l.sky, 1400, 3800);
  sun.color.setHex(l.sun);
  sun.intensity = l.sunI;
  ambient.color.setHex(l.amb);
  ambient.intensity = l.ambI;
  // tint the back wall with the sky color so it feels atmospheric
  wallMat.color.setHex(lerpHex(l.sky, 0xe8e8ec, 0.55));

  // Sun moves across the sky with the hour so shadows sweep realistically.
  // Use the clamped day fraction: 5am→sunrise east, 12pm→overhead, 10pm→sunset west.
  const hourClamp = Math.max(5, Math.min(22, l.hour));
  const dayProg = (hourClamp - 5) / 17; // 0 → 1 across the day
  const sunAngle = (dayProg - 0.5) * Math.PI; // -π/2 east → +π/2 west
  const sunDist = 1200;
  // altitude peaks at noon
  const sunY = Math.cos(sunAngle) * sunDist * 0.95 + 200;
  // east at dawn (+X), west at dusk (-X)
  const sunX = -Math.sin(sunAngle) * sunDist;
  // slightly offset forward so shadows fall toward the viewer
  const sunZ = 450;
  sun.position.set(sunX, sunY, sunZ);
  sun.target.position.set(0, -260, 0);
  sun.target.updateMatrixWorld();

  // the controls scene has its own lights — sync position AND colour so the
  // 3D dials / shutter / step buttons / lens feel lit by the same sun
  if (typeof ctrlSun !== "undefined") {
    ctrlSun.color.setHex(l.sun);
    ctrlSun.intensity = l.sunI;
    ctrlSun.position.set(sunX, sunY, sunZ);
    if (ctrlSun.target) {
      ctrlSun.target.position.set(0, -260, 0);
      ctrlSun.target.updateMatrixWorld();
    }
  }
  if (typeof ctrlAmbient !== "undefined") {
    ctrlAmbient.color.setHex(l.amb);
    // keep ambient a bit higher so readable from above even at night
    ctrlAmbient.intensity = Math.max(l.ambI, 0.35);
  }

  // The HTML camera face is rendered by CSS (CSS3DRenderer) so WebGL lights
  // don't reach it. Apply an equivalent brightness/warmth filter based on the
  // sun's color and intensity so the whole device responds to time-of-day.
  const cssCam = document.querySelector(".camera");
  if (cssCam) {
    const sr = ((l.sun >> 16) & 0xff) / 255;
    const sg = ((l.sun >> 8) & 0xff) / 255;
    const sb = (l.sun & 0xff) / 255;
    const brightness = 0.45 + l.sunI * 0.45;
    // warmth = red/green vs blue balance as a rough hue shift
    const warm = sr + sg - sb * 1.8;
    const hue = Math.max(-20, Math.min(20, warm * 18));
    const sat = 0.8 + l.sunI * 0.25;
    cssCam.style.filter = `brightness(${brightness.toFixed(2)}) saturate(${sat.toFixed(2)}) hue-rotate(${hue.toFixed(0)}deg)`;
  }

  if (typeof window.__syncGlareToSun === "function") window.__syncGlareToSun();
}
applyTimeLight();
setInterval(applyTimeLight, 30000);

// --- loop ---
let lastT = 0;
function animate(t) {
  const dt = (t - lastT) / 1000;
  lastT = t;

  // refresh the scope texture on the 3D lens glass
  if (window.__scopeTex) window.__scopeTex.needsUpdate = true;

  // spin the vinyl disc on the shutter when playing
  if (playing) {
    const shutterMesh = controlMeshes.find(
      (m) => m.userData.group && m.userData.group.userData.type === "shutter",
    );
    if (shutterMesh) {
      const v = shutterMesh.userData.group.userData.vinyl;
      if (v && v.visible) {
        const barsPerSec = bpmValue / 60 / 4; // one full rotation per bar
        v.rotation.y += dt * Math.PI * 2 * barsPerSec;
      }
    }
  }

  renderer.render(scene, perspectiveCamera);
  cssRenderer.render(cssScene, perspectiveCamera);
  controlsRenderer.render(controlsScene, perspectiveCamera);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
