export const cardWheel = new WeakMap<HTMLElement, (direction: number) => boolean>();

/** Enhance the ordered HTML emitted by LianMarkup in both article views. */
export function enhanceCards(root: ParentNode): void {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  for (const group of root.querySelectorAll<HTMLElement>('.lm-cards:not([data-lm-done])')) {
    group.dataset.lmDone = '1';
    const cards = [...group.querySelectorAll<HTMLElement>(':scope > .lm-card')];
    if (cards.length < 2) continue;

    const header = document.createElement('div');
    header.className = 'lm-cards-head';
    const title = group.querySelector(':scope > .lm-cards-title');
    if (title) header.append(title);
    const controls = document.createElement('div');
    controls.className = 'lm-cards-controls';
    const count = document.createElement('output');
    controls.append(count);
    header.append(controls);
    const track = document.createElement('div');
    track.className = 'lm-cards-track';
    track.append(...cards);
    group.prepend(header, track);

    const autoplay = group.dataset.autoplay === 'true';
    let playing = autoplay && !reducedMotion.matches;
    let index = 0;

    function button(text: string, label: string, action: () => void): HTMLButtonElement {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = text;
      control.setAttribute('aria-label', label);
      control.title = label;
      control.onclick = action;
      controls.append(control);
      return control;
    }

    function move(direction: number): void {
      cards[index].hidden = true;
      index = (index + direction + cards.length) % cards.length;
      const card = cards[index];
      card.hidden = false;
      if (!reducedMotion.matches) {
        card.animate([
          { transform: `translateX(${direction * 10}%)`, opacity: .4 },
          { transform: 'none', opacity: 1 },
        ], { duration: 220, easing: 'ease-out' });
      }
      update();
    }

    let lastWheel = -Infinity;
    cardWheel.set(group, direction => {
      const now = performance.now();
      if (now - lastWheel < 280) return true;
      if (index + direction < 0 || index + direction >= cards.length) return false;
      lastWheel = now;
      move(direction);
      return true;
    });
    button('‹', '上一张', () => move(-1));
    button('›', '下一张', () => move(1));
    function update(): void {
      count.textContent = `${index + 1} / ${cards.length}`;
    }
    cards.slice(1).forEach(card => { card.hidden = true; });
    update();

    if (autoplay) {
      const toggle = button('', '控制自动播放', () => {
        playing = !playing;
        updateToggle();
      });
      function updateToggle(): void {
        toggle.textContent = playing ? 'Ⅱ' : '▶';
        const label = playing ? '暂停自动播放' : '开始自动播放';
        toggle.setAttribute('aria-label', label);
        toggle.title = label;
      }
      updateToggle();

      let previousMotionPreference = reducedMotion.matches;
      const timer = window.setInterval(() => {
        if (!group.isConnected) {
          window.clearInterval(timer);
          return;
        }
        if (reducedMotion.matches && !previousMotionPreference) {
          playing = false;
          updateToggle();
        }
        previousMotionPreference = reducedMotion.matches;
        if (playing && !document.hidden && !group.matches(':hover, :focus-within') &&
            group.getClientRects().length) move(1);
      }, 2800);
    }
  }
}
