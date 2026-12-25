/* Голосовой чат за столом. Сначала звук идёт напрямую между телефонами (WebRTC);
   если сеть этого не пропускает, эта пара говорит через сервер игры. */
(function (root) {
'use strict';
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }], RATE = 16000, FRAME = 960, WAIT = 9000;
// µ-law: 16 кбайт в секунду, речи хватает
function enc(x) {
  let s = Math.max(-1, Math.min(1, x)) * 32635 | 0; const sign = s < 0 ? 128 : 0; if (s < 0) s = -s; s += 132;
  let e = 7; for (let m = 0x4000; !(s & m) && e > 0; m >>= 1) e--;
  return ~(sign | e << 4 | s >> e + 3 & 15) & 255;
}
function dec(b) { b = ~b & 255; const e = b >> 4 & 7, s = ((b & 15) << 3) + 132 << e; return (b & 128 ? 132 - s : s - 132) / 32768; }
const WORKLET = `registerProcessor('cap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(${FRAME}); this.n = 0; this.p = 0; this.s = 0; this.c = 0; }
  process(i) { const x = i[0][0]; if (x) for (const v of x) { this.s += v; this.c++; this.p += ${RATE} / sampleRate;
    if (this.p >= 1) { this.p -= 1; this.b[this.n++] = this.s / this.c; this.s = this.c = 0; if (this.n === ${FRAME}) { this.port.postMessage(this.b.slice()); this.n = 0; } } } return true; } });`;

class Voice {
  constructor({ send, bin, change, note }) {
    Object.assign(this, { send, bin, change, note, on: false, muted: false, talk: false, peers: new Map(), talking: new Set(), listeners: 0, vid: null, st: null });
  }
  async join() {
    if (this.on || this.busy) return; this.busy = true;
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      this.ctx = new AC(); this.ctx.resume(); // обязательно внутри нажатия, иначе iPhone не включит звук
      try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
      await this.mic();
      this.on = true; this.muted = !this.real;
      if (!this.real) this.note('Нет доступа к микрофону. Вы слышите других, но вас не слышно');
      this.timer = setInterval(() => this.level(), 80);
    } finally { this.busy = false; }
    this.change(); this.sync(this.st);
  }
  async mic() {
    this.real = null;
    try { this.real = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch {}
    this.stream = this.real || this.ctx.createMediaStreamDestination().stream; // без микрофона отправляем тишину
    this.track = this.stream.getAudioTracks()[0]; this.track.enabled = !this.muted;
    if (this.src) this.src.disconnect();
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 1024; this.src.connect(this.an);
    if (this.cap) this.src.connect(this.cap);
    for (const p of this.peers.values()) p.pc && p.pc.getSenders().forEach(s => s.replaceTrack(this.track).catch(() => {}));
  }
  leave(quiet) {
    if (!this.on) return;
    this.on = false; this.muted = false; clearInterval(this.timer);
    [...this.peers.keys()].forEach(v => this.drop(v));
    this.stream.getTracks().forEach(t => t.stop()); this.ctx.close().catch(() => {});
    this.cap = this.src = null; this.vid = null; this.talk = false; this.talking.clear(); this.listeners = 0;
    if (!quiet) this.send({ t: 'voice', v: 0 });
    try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch {}
    this.change();
  }
  async mute() {
    if (!this.on) return;
    if (this.muted && !this.real) { await this.mic(); if (!this.real) return this.note('Разрешите микрофон для этого сайта в настройках браузера'); }
    this.muted = !this.muted; this.track.enabled = !this.muted; this.setTalk(false);
    this.send({ t: 'voice', v: this.muted ? 2 : 1 }); this.change();
  }
  async wake() { // вернулись в приложение: телефон мог остановить звук и микрофон
    if (!this.on) return;
    this.ctx.resume().catch(() => {});
    this.peers.forEach(p => p.el && p.el.play().catch(() => {}));
    if (this.real && this.track.readyState === 'ended') await this.mic();
  }
  setTalk(v) { if (v !== this.talk) { this.talk = v; this.send({ t: 'talk', on: v }); this.change(); } }
  level() {
    if (this.muted) return;
    const b = this.buf ||= new Float32Array(1024); this.an.getFloatTimeDomainData(b);
    let s = 0; for (const x of b) s += x * x; s = Math.sqrt(s / b.length);
    if (s > .012) { this.loud = Date.now(); this.setTalk(true); } else if (Date.now() - (this.loud || 0) > 500) this.setTalk(false);
  }
  sync(st) { // вызывается на каждое состояние стола
    this.st = st; if (!this.on || !st) return;
    const me = st.seats[st.seat]; if (!me || !me.vid) return;
    if (me.vid !== this.vid) { [...this.peers.keys()].forEach(v => this.drop(v)); this.vid = me.vid; this.listeners = 0; }
    const want = this.muted ? 2 : 1;
    if (me.v !== want) { if (this.sent !== me.vid + want) { this.sent = me.vid + want; this.send({ t: 'voice', v: want }); } if (!me.v) return; } else this.sent = null;
    const live = new Set(st.seats.filter(s => s && s.v && s.vid !== this.vid).map(s => s.vid));
    [...this.peers.keys()].forEach(v => { if (!live.has(v)) this.drop(v); });
    live.forEach(v => { if (!this.peers.has(v)) this.open(v); });
  }
  open(vid) {
    const p = { vid, pc: null, relay: false, ice: [], next: 0 }; this.peers.set(vid, p);
    if (!root.RTCPeerConnection) { this.viaServer(p, true); return p; }
    const pc = p.pc = new RTCPeerConnection({ iceServers: ICE });
    pc.addTrack(this.track, this.stream);
    pc.onicecandidate = e => e.candidate && this.send({ t: 'sig', to: vid, d: { ice: e.candidate.toJSON() } });
    pc.ontrack = e => {
      const el = p.el ||= document.createElement('audio'); el.autoplay = true; el.setAttribute('playsinline', '');
      el.srcObject = e.streams[0] || new MediaStream([e.track]); el.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') clearTimeout(p.t); if (pc.connectionState === 'failed') this.viaServer(p, true); };
    p.t = setTimeout(() => this.viaServer(p, true), WAIT);
    if (this.vid < vid) pc.createOffer().then(o => pc.setLocalDescription(o)).then(() => this.send({ t: 'sig', to: vid, d: { sdp: pc.localDescription } })).catch(() => this.viaServer(p, true));
    return p;
  }
  async signal(from, d) {
    if (!this.on || !d) return;
    const p = this.peers.get(from) || this.open(from), pc = p.pc;
    if (d.relay) return this.viaServer(p, false);
    if (!pc) return;
    try {
      if (d.sdp) {
        await pc.setRemoteDescription(d.sdp);
        if (d.sdp.type === 'offer') { await pc.setLocalDescription(await pc.createAnswer()); this.send({ t: 'sig', to: from, d: { sdp: pc.localDescription } }); }
        for (const i of p.ice.splice(0)) await pc.addIceCandidate(i).catch(() => {});
      } else if (d.ice) pc.remoteDescription ? await pc.addIceCandidate(d.ice) : p.ice.push(d.ice);
    } catch (e) { console.warn('voice', e); }
  }
  viaServer(p, tell) {
    if (p.relay || this.peers.get(p.vid) !== p) return;
    p.relay = true; clearTimeout(p.t); if (p.pc) { p.pc.close(); p.pc = null; } if (p.el) { p.el.srcObject = null; p.el = null; }
    this.send({ t: 'relay', from: p.vid }); if (tell) this.send({ t: 'sig', to: p.vid, d: { relay: 1 } });
  }
  drop(vid) { const p = this.peers.get(vid); if (!p) return; this.peers.delete(vid); clearTimeout(p.t); if (p.pc) p.pc.close(); if (p.el) p.el.srcObject = null; }
  async heard(n) { // сколько человек слушают нас через сервер
    this.listeners = n; if (!n || this.cap || !this.on || this.loading) return;
    this.loading = true;
    try {
      const u = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await this.ctx.audioWorklet.addModule(u); URL.revokeObjectURL(u);
      if (!this.on) return;
      const old = []; this.cap = new AudioWorkletNode(this.ctx, 'cap', { numberOfInputs: 1, numberOfOutputs: 1 });
      this.cap.port.onmessage = e => {
        if (!this.listeners || this.muted) { old.length = 0; return; }
        old.push(Uint8Array.from(e.data, enc));
        if (this.talk) old.splice(0).forEach(f => this.bin(f)); else while (old.length > 3) old.shift(); // хвост, чтобы не терять начало слова
      };
      this.src.connect(this.cap); this.cap.connect(this.ctx.destination); // узел молчит, но без вывода Safari его не запускает
    } catch (e) { console.warn('voice', e); } finally { this.loading = false; }
  }
  frame(buf) { // первый байт — место говорящего
    const a = new Uint8Array(buf), s = this.st && this.st.seats[a[0]], p = s && this.peers.get(s.vid);
    if (!this.on || !p || !p.relay || a.length < 2) return;
    const b = this.ctx.createBuffer(1, a.length - 1, RATE), ch = b.getChannelData(0); for (let i = 1; i < a.length; i++) ch[i - 1] = dec(a[i]);
    const now = this.ctx.currentTime; if (p.next < now) p.next = now + .15; if (p.next > now + .7) return;
    const n = this.ctx.createBufferSource(); n.buffer = b; n.connect(this.ctx.destination); n.start(p.next); p.next += b.duration; p.got = (p.got || 0) + 1;
  }
}
const api = { Voice, enc, dec };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.JokerVoice = api;
})(globalThis);
