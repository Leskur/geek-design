import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './tooltip.css';

const SHOW_DELAY = 450;
const WARM_WINDOW = 400;
const GAP = 6;
const MARGIN = 8;

type Tip = { target: HTMLElement; text: string };

function truncated(el: Element) {
  return [el, ...el.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth + 1);
}

function tooltipText(el: HTMLElement) {
  const text = el.dataset.tooltip;
  if (!text) return '';
  if (el.hasAttribute('data-tooltip-overflow') && !truncated(el)) return '';
  return text;
}

function tooltipTarget(node: EventTarget | null) {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tooltip]') : null;
}

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    let current: HTMLElement | null = null;
    let visible = false;
    let warmUntil = 0;

    function hide() {
      window.clearTimeout(timer);
      if (visible) warmUntil = performance.now() + WARM_WINDOW;
      visible = false;
      current = null;
      setTip(null);
    }
    function enter(el: HTMLElement | null) {
      if (el === current) return;
      hide();
      if (!el) return;
      const text = tooltipText(el);
      if (!text) return;
      current = el;
      const open = () => {
        visible = true;
        setTip({ target: el, text });
      };
      if (performance.now() < warmUntil) open();
      else timer = window.setTimeout(open, SHOW_DELAY);
    }

    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') enter(tooltipTarget(e.target));
    };
    const onOut = (e: PointerEvent) => {
      if (current && !current.contains(e.relatedTarget as Node | null)) hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof HTMLElement && el.dataset.tooltip && el.matches(':focus-visible'))
        enter(el);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.target === current) hide();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && current) hide();
    };
    const onDismiss = () => {
      if (current) hide();
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', onDismiss, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', onDismiss, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('blur', onDismiss);
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!tip || !el) return;
    // Top layer keeps the tooltip above modal dialogs opened with showModal().
    if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) el.showPopover();
    let frame = 0;
    const place = () => {
      const target = tip.target;
      const text = target.isConnected ? target.dataset.tooltip : '';
      if (!text) return setTip(null);
      if (text !== tip.text) return setTip({ target, text });
      const r = target.getBoundingClientRect();
      const w = el.offsetWidth,
        h = el.offsetHeight;
      const below = r.bottom + GAP + h <= innerHeight - MARGIN || r.top - GAP - h < MARGIN;
      const x = Math.min(Math.max(r.left + r.width / 2 - w / 2, MARGIN), innerWidth - MARGIN - w);
      const y = below ? r.bottom + GAP : r.top - GAP - h;
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      el.style.visibility = 'visible';
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div
      ref={ref}
      className="gd-tooltip"
      role="tooltip"
      popover="manual"
      style={{ visibility: 'hidden' }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
