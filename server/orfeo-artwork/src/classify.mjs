// Turns any provider failure into one of a few classes, and the class decides what happens next.
export const CLASSES = ['policy', 'quota', 'blocked', 'credit_limit', 'timeout', 'indeterminate', 'ui_changed',
  'upload_failed', 'consent_required', 'signed_out', 'invalid_params', 'unknown'];

export class ProviderError extends Error {
  constructor(cls, message, extra = {}) { super(message); this.cls = cls; Object.assign(this, extra); }
}

const RULES = [
  [/polic|safety|guideline|can.?t (help|create|make) (that|this)|not able to (help|create)|violat|sensitive|copyright|real (person|people)/i, 'policy'],
  [/\blimit|quota|too many|come back (later|tomorrow)|rate.?limit|exhausted|reached your/i, 'quota'],
  [/sign ?in|signed out|log ?in/i, 'signed_out'],
  [/timed? ?out|deadline|abort/i, 'timeout'],
  [/selector|not found|missing control|no element|\bui\b/i, 'ui_changed'],
];

export function classify(err) {
  if (err instanceof ProviderError) return err.cls;
  if (err?.cls && CLASSES.includes(err.cls)) return err.cls;
  const m = String(err?.message || err);
  for (const [re, cls] of RULES) if (re.test(m)) return cls;
  return 'unknown';
}

/** What the ladder does with a class. */
export function policyFor(cls) {
  switch (cls) {
    case 'policy': return { retrySame: false, nextAccount: false, rewrite: true };       // never resend as is
    case 'quota': return { retrySame: false, nextAccount: true, cooldown: true };
    case 'signed_out': case 'consent_required': return { retrySame: false, nextAccount: true, cooldown: true, alert: true };
    case 'blocked': return { retrySame: false, nextAccount: false, providerDown: true, alert: true, forever: true };
    case 'credit_limit': return { retrySame: false, nextAccount: true };
    case 'timeout': return { retrySame: true, nextAccount: true };
    case 'indeterminate': return { retrySame: false, nextAccount: false };                  // might have spent; move on
    case 'ui_changed': return { retrySame: false, nextAccount: false, uiError: true, alert: true };
    case 'upload_failed': case 'invalid_params': return { retrySame: false, nextAccount: false };
    default: return { retrySame: false, nextAccount: true, uiError: true };
  }
}
