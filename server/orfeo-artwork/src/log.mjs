// One-line logs to stdout (journald keeps them). Never log tokens or passwords.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const min = LEVELS[process.env.ORFEO_ARTWORK_LOG || 'info'] ?? 20;

function line(level, scope, msg, extra) {
  if (LEVELS[level] < min) return;
  const tail = extra === undefined ? '' : ' ' + (typeof extra === 'string' ? extra : JSON.stringify(extra));
  process.stdout.write(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}${tail}\n`);
}

export const logger = (scope) => ({
  debug: (m, x) => line('debug', scope, m, x),
  info: (m, x) => line('info', scope, m, x),
  warn: (m, x) => line('warn', scope, m, x),
  error: (m, x) => line('error', scope, m, x),
});
