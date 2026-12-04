// 상단 바: 현재 막 인디케이터 + 명암 교차(밝은 석회지 ↔ 따뜻한 암부) 자동 적응 + 유틸리티 토글

import { $ } from '../core/util';

export function initActIndicator(): () => number {
  const topbar = $('#topbar');
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.act-nav a[data-act]'));
  const sections = Array.from(document.querySelectorAll<HTMLElement>('main > section.act'));
  let current = 1;
  let currentSurface = '';
  let ticking = false;

  const update = () => {
    ticking = false;
    const probe = window.innerHeight * 0.42;
    let active = 1;
    for (let k = 0; k < sections.length; k++) {
      const r = sections[k].getBoundingClientRect();
      if (r.top <= probe) active = k + 1;
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      active = sections.length;
    }

    // 상단 바 바로 아래(y=28px) 위치한 섹션의 명암(light / dark)에 맞춰 상단 바 색상을 자연스럽게 전환
    let topSurface = 'light';
    for (let k = 0; k < sections.length; k++) {
      const r = sections[k].getBoundingClientRect();
      if (r.top <= 28 && r.bottom > 28) {
        topSurface = sections[k].dataset.surface ?? 'light';
        break;
      }
    }
    if (topSurface !== currentSurface) {
      currentSurface = topSurface;
      topbar.dataset.surface = topSurface;
    }

    if (active !== current) {
      current = active;
      for (const a of links) {
        if (Number(a.dataset.act) === active) a.setAttribute('aria-current', 'step');
        else a.removeAttribute('aria-current');
      }
    }
    topbar.classList.toggle('is-scrolled', window.scrollY > 8);
  };

  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  update();
  return () => current;
}

export interface ToggleOptions {
  initial: boolean;
  labels?: [string, string];
  onChange: (on: boolean) => boolean | void | Promise<boolean | void>;
}

/** aria-pressed 토글 버튼 */
export function bindToggle(id: string, opts: ToggleOptions): (on: boolean) => void {
  const btn = $(`#${id}`) as HTMLButtonElement;
  const label = btn.querySelector('.util-label') ?? btn;
  const render = (on: boolean) => {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (opts.labels) label.textContent = on ? opts.labels[1] : opts.labels[0];
  };
  let state = opts.initial;
  render(state);
  btn.addEventListener('click', async () => {
    const next = !state;
    const res = await opts.onChange(next);
    state = res === false ? false : next;
    render(state);
  });
  return (on: boolean) => {
    state = on;
    render(on);
  };
}
