// Web Audio API 절차적 사운드 — 외부 음원 파일 없음, 기본 음소거(OFF)
// ------------------------------------------------------------
// - 모래 마찰음: 루프 화이트 노이즈 → 대역 통과 필터 → 활동량에 따라 아주 작게
//   + 드문드문 튀는 알갱이 '틱' 성분(희소 임펄스 버퍼)
// - 블록 치우기: 짧은 노이즈 버스트(종이) + 낮은 사인 감쇠(나무)
// - 1분 완료: 비화성 배음을 가진 잔잔한 차임 두 음
// - 뒤집기: 저역 통과 필터가 열렸다 닫히는 바람 소리
// 사용자가 [소리 켬]을 누르기 전에는 AudioContext 조차 만들지 않는다.

type Ctx = AudioContext;

class SandAudio {
  enabled = false;
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private hissGain: GainNode | null = null;
  private tickGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private activity = 0;

  private ensure(): Ctx | null {
    if (this.ctx) return this.ctx;
    const AC: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    // 2초짜리 화이트 노이즈
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;

    // 연속 모래 마찰음
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 5200;
    bp.Q.value = 0.6;
    const hs = ctx.createBiquadFilter();
    hs.type = 'highshelf';
    hs.frequency.value = 8000;
    hs.gain.value = -8;
    const hiss = ctx.createGain();
    hiss.gain.value = 0;
    src.connect(bp).connect(hs).connect(hiss).connect(master);
    src.start();
    this.hissGain = hiss;

    // 희소 임펄스 (알갱이 하나하나 떨어지는 소리)
    const tlen = ctx.sampleRate * 3;
    const tbuf = ctx.createBuffer(1, tlen, ctx.sampleRate);
    const td = tbuf.getChannelData(0);
    const density = 70 / ctx.sampleRate;
    for (let i = 0; i < tlen; i++) {
      if (Math.random() < density) {
        const amp = 0.3 + Math.random() * 0.7;
        const n = 40 + Math.floor(Math.random() * 60);
        for (let k = 0; k < n && i + k < tlen; k++) td[i + k] += amp * (Math.random() * 2 - 1) * Math.exp(-k / 12);
      }
    }
    const tsrc = ctx.createBufferSource();
    tsrc.buffer = tbuf;
    tsrc.loop = true;
    const tbp = ctx.createBiquadFilter();
    tbp.type = 'bandpass';
    tbp.frequency.value = 3800;
    tbp.Q.value = 0.9;
    const tick = ctx.createGain();
    tick.gain.value = 0;
    tsrc.connect(tbp).connect(tick).connect(master);
    tsrc.start();
    this.tickGain = tick;
    return ctx;
  }

  async setEnabled(on: boolean): Promise<boolean> {
    if (on) {
      const ctx = this.ensure();
      if (!ctx || !this.master) return false;
      try {
        await ctx.resume();
      } catch {
        return false;
      }
      this.enabled = true;
      this.master.gain.cancelScheduledValues(ctx.currentTime);
      this.master.gain.setTargetAtTime(0.9, ctx.currentTime, 0.15);
      return true;
    }
    this.enabled = false;
    if (this.ctx && this.master) {
      const ctx = this.ctx;
      this.master.gain.cancelScheduledValues(ctx.currentTime);
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      window.setTimeout(() => {
        if (!this.enabled && ctx.state === 'running') void ctx.suspend();
      }, 400);
    }
    return false;
  }

  /** 페이지가 숨겨지면 잠시 멈춤 */
  pause(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.enabled && this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** 모래 활동량 0..1 → 마찰음 크기 */
  setActivity(a: number): void {
    if (!this.enabled || !this.ctx || !this.hissGain || !this.tickGain) return;
    this.activity += (a - this.activity) * 0.15;
    const t = this.ctx.currentTime;
    const v = Math.min(1, this.activity);
    this.hissGain.gain.setTargetAtTime(v * 0.05, t, 0.12);
    this.tickGain.gain.setTargetAtTime(v * 0.11, t, 0.12);
  }

  /** 종이/나무 블록이 치워지는 소리 */
  knock(strength = 1, low = false): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noise) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // 종이 마찰 (노이즈 버스트)
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = low ? 700 : 1500;
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12 * strength, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5, 0.2);
    // 나무 울림 (낮은 사인, 음높이가 살짝 떨어짐)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(low ? 150 : 230, t);
    osc.frequency.exponentialRampToValueAtTime(low ? 95 : 140, t + 0.12);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.09 * strength, t + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0005, t + 0.2);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  /** 뒤집기 — 바람 소리 */
  whoosh(duration = 1.4): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noise) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(250, t);
    lp.frequency.exponentialRampToValueAtTime(1600, t + duration * 0.5);
    lp.frequency.exponentialRampToValueAtTime(260, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + duration * 0.45);
    g.gain.linearRampToValueAtTime(0, t + duration);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.05);
  }

  /** 1분 완료 — 잔잔한 두 음 차임 */
  chime(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.02;
    const notes = [
      { f: 659.25, at: 0 },
      { f: 987.77, at: 0.22 },
    ];
    for (const n of notes) {
      const partials = [
        { r: 1, g: 0.13, d: 2.6 },
        { r: 2.0, g: 0.04, d: 1.5 },
        { r: 2.76, g: 0.025, d: 0.9 },
      ];
      for (const p of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = n.f * p.r;
        const g = ctx.createGain();
        const t = t0 + n.at;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(p.g, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + p.d);
        osc.connect(g).connect(this.master);
        osc.start(t);
        osc.stop(t + p.d + 0.05);
      }
    }
  }
}

export const sandAudio = new SandAudio();
