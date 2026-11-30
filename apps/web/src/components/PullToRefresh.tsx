import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const THRESHOLD = 70; // how far (px) the page must be pulled before letting go refreshes
const MAX_PULL = 110;
const HOLD = 52; // height of the spinner row while refreshing
const SIZE = 28;
const R = 11;
const CIRC = 2 * Math.PI * R;
const COOLDOWN_MS = 5000; // a second pull this soon only shows the circle: the data is seconds old

/**
 * What a pull refreshes: the data on screen, not the pictures. Files (`['file', ...]`: member photos,
 * receipts) never change once stored, each one is a request of its own and a viewed receipt is audited,
 * so refetching them on every pull spent the member's request allowance (120 a minute) in a few pulls
 * and every page then answered "too many attempts". Pulls closer together than the cooldown do nothing.
 */
export function useRefreshData(): () => Promise<unknown> {
  const qc = useQueryClient();
  const last = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - last.current < COOLDOWN_MS) return new Promise((resolve) => setTimeout(resolve, 500));
    last.current = now;
    return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'file' && q.queryKey[0] !== 'ledger-verify' });
  }, [qc]);
}

/** True when the touch began inside a box that scrolls on its own and is not at its top: that pull is a scroll. */
function insideScrolledBox(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Pull-to-refresh for mobile lists (spec 8), the Twitter/Facebook way: pull down from the top and a
 * circle follows your finger, filling as you go; let go past the mark and it spins while `onRefresh`
 * refetches. Only starts when the page is scrolled to the top. The touch handlers are native and
 * non-passive so the page itself does not scroll or reload underneath the pull.
 */
export function PullToRefresh({ onRefresh, children }: { onRefresh: () => Promise<unknown>; children: ReactNode }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const busyRef = useRef(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let startY: number | null = null;
    let startX = 0;
    let current = 0;
    let pulling = false;

    const set = (v: number) => {
      current = v;
      setPull(v);
    };
    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      startY = window.scrollY <= 0 && !busyRef.current && touch && !insideScrolledBox(e.target, el) ? touch.clientY : null;
      startX = touch?.clientX ?? 0;
      pulling = false;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dy = touch.clientY - startY;
      if (!pulling) {
        if (dy <= 6) return; // not a downward pull (yet)
        if (Math.abs(touch.clientX - startX) > dy) {
          startY = null; // mostly sideways: leave it to the page
          return;
        }
        pulling = true;
        setDragging(true);
      }
      if (window.scrollY > 0) return;
      if (e.cancelable) e.preventDefault();
      // The further you pull, the heavier it gets.
      set(Math.min(MAX_PULL, dy * 0.55));
    };
    const onEnd = () => {
      const armed = pulling && current >= THRESHOLD;
      startY = null;
      pulling = false;
      setDragging(false);
      if (armed && !busyRef.current) {
        busyRef.current = true;
        setBusy(true);
        set(HOLD);
        void Promise.resolve(refresh.current())
          .catch(() => undefined)
          .finally(() => {
            busyRef.current = false;
            setBusy(false);
            set(0);
          });
      } else if (!busyRef.current) {
        set(0);
      }
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  const progress = Math.min(1, pull / THRESHOLD);
  const visible = pull > 0 || busy;

  return (
    <div ref={box}>
      <div
        className="flex items-center justify-center overflow-hidden"
        style={{ height: pull, transition: dragging ? 'none' : 'height 200ms ease-out' }}
        {...(visible ? { role: 'status', 'aria-label': busy ? t('common.refreshing') : t('common.pulling') } : { 'aria-hidden': true })}
      >
        <span
          className="grid place-items-center rounded-full bg-card shadow-card"
          style={{ width: SIZE + 12, height: SIZE + 12, opacity: busy ? 1 : progress, transform: `scale(${busy ? 1 : 0.6 + 0.4 * progress})` }}
        >
          <svg
            width={SIZE}
            height={SIZE}
            viewBox="0 0 28 28"
            fill="none"
            className={busy ? 'animate-spin motion-reduce:animate-none' : ''}
            style={busy ? undefined : { transform: `rotate(${progress * 270}deg)` }}
            aria-hidden="true"
          >
            <circle cx="14" cy="14" r={R} stroke="currentColor" strokeWidth="2.5" className="text-input" />
            <circle
              cx="14"
              cy="14"
              r={R}
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={CIRC}
              strokeDashoffset={busy ? CIRC * 0.7 : CIRC * (1 - progress * 0.85)}
              transform="rotate(-90 14 14)"
              className="text-accent"
            />
          </svg>
        </span>
      </div>
      {children}
    </div>
  );
}
