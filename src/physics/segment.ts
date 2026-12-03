// 정적/운동학(kinematic) 선분 충돌체 — 두께를 가진 캡슐.
// oneSided=true 이면 법선(nx, ny) 쪽이 '빈 공간'이며, 빠르게 떨어지는 알갱이가
// 얇은 벽을 관통(터널링)해 반대편으로 튀어나가지 않도록 한쪽으로만 밀어낸다.

export interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** 캡슐 반두께 */
  radius: number;
  /** (b - a) 와 그 제곱 길이 — setSegment 가 갱신 */
  dx: number;
  dy: number;
  len2: number;
  /** 한쪽 충돌 여부와 빈 공간 방향 법선 */
  oneSided: boolean;
  nx: number;
  ny: number;
  /** oneSided 일 때 뒤쪽에서 얼마나 깊이까지 '안쪽'으로 간주할지 */
  depth: number;
  /** 이번 스텝 동안 표면이 움직인 변위 — 움직이는 접시 위 마찰 계산용 */
  mx: number;
  my: number;
  friction: number;
  enabled: boolean;
  /** 디버그 표시용 이름 */
  tag?: string;
}

export interface SegmentOptions {
  radius?: number;
  oneSided?: boolean;
  /** true 면 a→b 진행 방향의 왼쪽(화면 좌표계 기준 (dy, -dx))을 빈 공간으로 본다 */
  flip?: boolean;
  depth?: number;
  friction?: number;
  tag?: string;
}

export function makeSegment(ax: number, ay: number, bx: number, by: number, opts: SegmentOptions = {}): Segment {
  const s: Segment = {
    ax,
    ay,
    bx,
    by,
    radius: opts.radius ?? 1.5,
    dx: 0,
    dy: 0,
    len2: 1,
    oneSided: opts.oneSided ?? false,
    nx: 0,
    ny: -1,
    depth: opts.depth ?? 14,
    mx: 0,
    my: 0,
    friction: opts.friction ?? 1,
    enabled: true,
    tag: opts.tag,
  };
  setSegment(s, ax, ay, bx, by, opts.flip ?? false);
  return s;
}

/** 선분 위치 갱신. 법선은 a→b 방향 벡터를 시계 반대로 90° 돌린 것(화면 좌표: (dy, -dx))이 기본. */
export function setSegment(s: Segment, ax: number, ay: number, bx: number, by: number, flip = false): void {
  s.ax = ax;
  s.ay = ay;
  s.bx = bx;
  s.by = by;
  s.dx = bx - ax;
  s.dy = by - ay;
  s.len2 = Math.max(1e-9, s.dx * s.dx + s.dy * s.dy);
  const len = Math.sqrt(s.len2);
  // (dy, -dx)/len : a→b 를 오른쪽으로 걷는 사람 기준 '왼쪽' (y 아래 방향 좌표계)
  let nx = s.dy / len;
  let ny = -s.dx / len;
  if (flip) {
    nx = -nx;
    ny = -ny;
  }
  s.nx = nx;
  s.ny = ny;
}

/** 운동학 선분을 평행 이동하고, 마찰 계산용 이동량을 기록한다. */
export function translateSegment(s: Segment, ddx: number, ddy: number): void {
  s.ax += ddx;
  s.ay += ddy;
  s.bx += ddx;
  s.by += ddy;
  s.mx = ddx;
  s.my = ddy;
}
