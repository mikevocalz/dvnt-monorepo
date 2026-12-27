/** Signals contain no identity or credentials. Another tab can only invalidate. */
export const SESSION_BOUNDARY_KEY = 'dvnt-session-boundary-v1';

// Browsers can emit focus and visibilitychange in separate tasks for the
// same return. Suppress only the matching second signal, not a later check.
const RESUME_PAIR_MS = 200;
export function installSessionCrossTab(options: {
  target: Window;
  subscribe: (listener: () => void) => () => void;
  invalidate: () => void;
  revalidate: () => void;
  now?: () => number;
}) {
  let receiving = false;
  let sequence = 0;
  const now = options.now ?? (() => performance.now());
  type ResumeSignal = 'focus' | 'visibility';
  let recent: { source: ResumeSignal; at: number } | undefined;
  const resetResume = () => { recent = undefined; };
  const reconcile = () => {
    resetResume();
    receiving = true;
    try { options.invalidate(); } finally { receiving = false; }
  };
  const unsubscribe = options.subscribe(() => {
    resetResume();
    if (receiving) return;
    try { options.target.localStorage.setItem(SESSION_BOUNDARY_KEY, `${Date.now()}:${++sequence}:${Math.random()}`); } catch { /* private mode */ }
  });
  const storage = (event: StorageEvent) => {
    if (event.key === SESSION_BOUNDARY_KEY || event.key === null) reconcile();
  };
  const resume = (source: ResumeSignal) => {
    if (options.target.document.visibilityState !== 'visible') return;
    const at = now();
    if (recent && recent.source !== source && at - recent.at < RESUME_PAIR_MS) {
      resetResume();
      return;
    }
    recent = { source, at };
    // The first check is immediate. No session data is cached by this gate.
    options.revalidate();
  };
  const focus = () => resume('focus');
  const visibility = () => {
    if (options.target.document.visibilityState === 'visible') resume('visibility');
    else resetResume();
  };
  options.target.addEventListener('storage', storage);
  options.target.addEventListener('focus', focus);
  options.target.addEventListener('blur', resetResume);
  options.target.document.addEventListener('visibilitychange', visibility);
  return () => {
    unsubscribe();
    options.target.removeEventListener('storage', storage);
    options.target.removeEventListener('focus', focus);
    options.target.removeEventListener('blur', resetResume);
    options.target.document.removeEventListener('visibilitychange', visibility);
  };
}
