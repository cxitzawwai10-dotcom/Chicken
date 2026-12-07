export interface ZoomLockTarget {
  addEventListener: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => void;
  removeEventListener: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ) => void;
}

const TEXT_EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }
  if (TEXT_EDITABLE_TAGS.has(target.tagName)) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function isZoomKeyShortcut(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'key'>): boolean {
  if (!event.ctrlKey && !event.metaKey) return false;
  return (
    event.key === '+' ||
    event.key === '=' ||
    event.key === '-' ||
    event.key === '_' ||
    event.key === '0'
  );
}

export function installViewportZoomLock(
  doc: ZoomLockTarget | undefined = typeof document !== 'undefined' ? document : undefined,
  win: ZoomLockTarget | undefined = typeof window !== 'undefined' ? window : undefined
): () => void {
  if (!doc || !win) {
    return () => {};
  }

  let lastTouchEndMs = 0;

  const handleTouchStart = (ev: Event) => {
    const touchEv = ev as TouchEvent;
    if (touchEv.touches && touchEv.touches.length > 1) {
      touchEv.preventDefault();
    }
  };

  const handleTouchMove = (ev: Event) => {
    const touchEv = ev as TouchEvent;
    if (touchEv.touches && touchEv.touches.length > 1) {
      touchEv.preventDefault();
    }
  };

  const handleTouchEnd = (ev: Event) => {
    const touchEv = ev as TouchEvent;
    if (touchEv.touches && touchEv.touches.length > 0) return;
    if (isEditableElement(ev.target)) {
      lastTouchEndMs = Date.now();
      return;
    }
    const now = Date.now();
    if (now - lastTouchEndMs > 0 && now - lastTouchEndMs < 300) {
      ev.preventDefault();
    }
    lastTouchEndMs = now;
  };

  const handleGesture = (ev: Event) => {
    ev.preventDefault();
  };

  const handleWheel = (ev: Event) => {
    const wheelEv = ev as WheelEvent;
    if (wheelEv.ctrlKey || wheelEv.metaKey) {
      wheelEv.preventDefault();
    }
  };

  const handleKeyDown = (ev: Event) => {
    const keyEv = ev as KeyboardEvent;
    if (isZoomKeyShortcut(keyEv)) {
      keyEv.preventDefault();
    }
  };

  doc.addEventListener('touchstart', handleTouchStart, { passive: false });
  doc.addEventListener('touchmove', handleTouchMove, { passive: false });
  doc.addEventListener('touchend', handleTouchEnd, { passive: false });
  doc.addEventListener('gesturestart', handleGesture, { passive: false });
  doc.addEventListener('gesturechange', handleGesture, { passive: false });
  doc.addEventListener('gestureend', handleGesture, { passive: false });
  win.addEventListener('wheel', handleWheel, { passive: false });
  win.addEventListener('keydown', handleKeyDown);

  return () => {
    doc.removeEventListener('touchstart', handleTouchStart, { passive: false } as EventListenerOptions);
    doc.removeEventListener('touchmove', handleTouchMove, { passive: false } as EventListenerOptions);
    doc.removeEventListener('touchend', handleTouchEnd, { passive: false } as EventListenerOptions);
    doc.removeEventListener('gesturestart', handleGesture, { passive: false } as EventListenerOptions);
    doc.removeEventListener('gesturechange', handleGesture, { passive: false } as EventListenerOptions);
    doc.removeEventListener('gestureend', handleGesture, { passive: false } as EventListenerOptions);
    win.removeEventListener('wheel', handleWheel, { passive: false } as EventListenerOptions);
    win.removeEventListener('keydown', handleKeyDown);
  };
}
