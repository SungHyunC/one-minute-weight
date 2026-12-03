// 상단 바: 현재 막 인디케이터 + 스크롤 상태 + 유틸리티 토글

import { $ } from '../core/util';

export function initActIndicator(): () => number {
  const topbar = $('#topbar');
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.act-nav a[data-act]'));
  const sections = Array.from(document.querySelectorAll<HTMLElement>('main > section.act'));
  // 모바일 상단 바의 현재 막 번호 (01 / 05)
  const countNow = document.getElementById('act-count-now');
  let current = 1;
  let ticking = false;

  const update = () => {
    ticking = false;
    const probe = window.innerHeight * 0.42;
    let active = 1;
    for (let k = 0; k < sections.length; k++) {
      const r = sections[k].getBoundingClientRect();
      if (r.top <= probe) active = k + 1;
    }
    // 페이지 맨 아래에 닿으면 마지막 막
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) active = sections.length;
    if (active !== current) {
      current = active;
      for (const a of links) {
        if (Number(a.dataset.act) === active) a.setAttribute('aria-current', 'step');
        else a.removeAttribute('aria-current');
      }
      if (countNow) countNow.textContent = String(active).padStart(2, '0');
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
  const label = btn.querySelector('.util-label');
  const render = (on: boolean) => {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (opts.labels && label) label.textContent = on ? opts.labels[1] : opts.labels[0];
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
