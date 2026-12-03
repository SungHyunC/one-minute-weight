// 토크 기반 천칭 저울 (3막)
// ------------------------------------------------------------
// 중앙 받침점(fulcrum) 기준 회전각 θ (양수 = 오른쪽 접시가 내려감), 각속도 ω.
//   τ_load    = g' · (m_R − m_L) · (L/2) · cos θ       — 두 접시 하중의 토크 차이
//   τ_restore = −K · sin θ                              — 저울대 무게중심이 받침점 아래 있어 생기는 복원 토크
//   τ_damp    = −C · ω                                  — 베어링 감쇠
//   I_eff     = I₀ + (m_L + m_R) · (L/2)²               — 하중이 클수록 느리게 출렁인다
// 평형: tan θ = K_LOAD · Δm. 접시는 끈에 매달려 항상 수평을 유지한다.
// 질량 단위는 '저울 위 모래 1알'(= secondsPerUnit 초). 상수들은 30초 기준으로 맞춘 값을 단위에 비례해 환산하므로
// 1알이 몇 초를 뜻하든 같은 시간(분)이면 같은 기울기·같은 출렁임이 된다.

export class BalanceBeam {
  theta = 0;
  omega = 0;
  /** 질량 단위: 모래 1알 = 1 (= secondsPerUnit 초) */
  massLeft = 0;
  massRight = 0;

  /** tanθ_eq = kLoad · Δm */
  readonly kLoad: number;
  /** 무부하 고유 진동수 (rad/s) */
  readonly omegaN = 3.4;
  /** 감쇠비 — 몇 번 출렁이다 균형을 찾을 정도 */
  readonly zeta = 0.17;
  /** 받침 멈춤쇠 각도 */
  readonly maxTheta = 0.3;
  /** 하중이 관성에 기여하는 정도 */
  readonly inertiaLoad: number;
  /** 충격 → 각속도 환산 계수 */
  private readonly impulseK: number;

  /** @param secondsPerUnit 질량 1(모래 1알)이 뜻하는 시간(초) */
  constructor(secondsPerUnit = 30) {
    const u = secondsPerUnit / 30;
    this.kLoad = 0.0027 * u;
    this.inertiaLoad = u / 380;
    this.impulseK = 9e-6 * u;
  }

  /** 디버그 표시용 최근 토크 성분 (정규화 단위) */
  tauLoad = 0;
  tauRestore = 0;
  tauDamp = 0;

  /** 접시에 무언가 떨어질 때의 충격 — 운동량(질량×속도)을 각운동량으로 전달 */
  impulse(side: -1 | 1, mass: number, speed: number): void {
    const scale = 1 + (this.massLeft + this.massRight) * this.inertiaLoad;
    this.omega += (side * mass * speed * this.impulseK) / scale;
  }

  equilibrium(): number {
    const t = Math.atan(this.kLoad * (this.massRight - this.massLeft));
    return Math.max(-this.maxTheta, Math.min(this.maxTheta, t));
  }

  step(dt: number): void {
    const wn2 = this.omegaN * this.omegaN;
    const dm = this.massRight - this.massLeft;
    const scale = 1 + (this.massLeft + this.massRight) * this.inertiaLoad;
    this.tauLoad = wn2 * this.kLoad * dm * Math.cos(this.theta);
    this.tauRestore = -wn2 * Math.sin(this.theta);
    this.tauDamp = -2 * this.zeta * this.omegaN * this.omega;
    const alpha = (this.tauLoad + this.tauRestore + this.tauDamp) / scale;
    // semi-implicit Euler
    this.omega += alpha * dt;
    this.theta += this.omega * dt;
    if (this.theta > this.maxTheta) {
      this.theta = this.maxTheta;
      if (this.omega > 0) this.omega *= -0.28;
    } else if (this.theta < -this.maxTheta) {
      this.theta = -this.maxTheta;
      if (this.omega < 0) this.omega *= -0.28;
    }
  }

  settleTo(theta: number): void {
    this.theta = theta;
    this.omega = 0;
  }

  isSettled(): boolean {
    return Math.abs(this.omega) < 0.002 && Math.abs(this.theta - this.equilibrium()) < 0.002;
  }
}
