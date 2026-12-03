// 종이 결 노이즈 — 외부 이미지 없이 캔버스로 생성한 2~3% 농도의 미세 입자 타일

export function applyPaperNoise(): void {
  try {
    const size = 180;
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const g = cv.getContext('2d');
    if (!g) return;
    const img = g.createImageData(size, size);
    const d = img.data;
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < d.length; i += 4) {
      const v = rnd();
      // 밝은 점과 어두운 점을 아주 옅게 섞는다
      const dark = v < 0.5;
      d[i] = dark ? 60 : 255;
      d[i + 1] = dark ? 50 : 252;
      d[i + 2] = dark ? 35 : 245;
      d[i + 3] = Math.round((dark ? 0.03 : 0.05) * 255 * rnd());
    }
    g.putImageData(img, 0, 0);
    // 섬유 같은 가는 결 몇 가닥
    g.strokeStyle = 'rgba(120, 100, 70, 0.025)';
    g.lineWidth = 0.6;
    for (let k = 0; k < 26; k++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const a = rnd() * Math.PI;
      const l = 6 + rnd() * 16;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    document.documentElement.style.setProperty('--paper-noise', `url(${cv.toDataURL('image/png')})`);
  } catch {
    /* 노이즈는 장식이므로 실패해도 무시 */
  }
}
