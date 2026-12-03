// Remembers which providers and accounts are usable right now, in the queue DB so it survives restarts.
import { config } from './config.mjs';
import { policyFor } from './classify.mjs';
import { logger } from './log.mjs';

const log = logger('health');
const MIN = 60_000;

export class Health {
  constructor(queue) { this.q = queue; }

  providerUp(name) {
    const p = this.q.provider(name);
    return !p.down_until || p.down_until < Date.now();
  }

  accountReady(provider, account) {
    const a = this.q.account(provider, account);
    return !a.cooldown_until || a.cooldown_until < Date.now();
  }

  success(provider, account) {
    this.q.setProvider(provider, { ui_errors: 0, down_until: null, reason: null });
    if (account) {
      this.q.countUse(provider, account);
      this.q.setAccount(provider, account, { cooldown_until: null, last_error: null });
    }
  }

  /** Records a failure and applies the class's rule. Returns the rule so the ladder knows what to do next. */
  failure(provider, account, cls, message) {
    const rule = policyFor(cls);
    const msg = String(message).slice(0, 300);
    if (account) this.q.setAccount(provider, account, { last_error: `${cls}: ${msg}` });
    if (rule.cooldown && account) {
      this.q.setAccount(provider, account, { cooldown_until: Date.now() + config.quotaCooldownMinutes * MIN });
      log.warn(`${provider}/${account} cooling down`, cls);
    }
    if (rule.forever && account) {
      const a = this.q.account(provider, account);
      this.q.setAccount(provider, account, { blocks: (a.blocks || 0) + 1, cooldown_until: Date.now() + 30 * 24 * 60 * MIN });
    }
    if (rule.providerDown) this.down(provider, `${cls}: ${msg}`, rule.forever ? 30 * 24 * 60 : config.providerDownMinutes);
    if (rule.uiError) {
      const n = (this.q.provider(provider).ui_errors || 0) + 1;
      this.q.setProvider(provider, { ui_errors: n, reason: `${cls}: ${msg}` });
      if (n >= config.uiErrorsBeforeDown || cls === 'ui_changed') this.down(provider, `${cls}: ${msg}`, config.providerDownMinutes);
    }
    return rule;
  }

  down(provider, reason, minutes) {
    this.q.setProvider(provider, { down_until: Date.now() + minutes * MIN, reason, ui_errors: 0 });
    this.q.event(null, 'alert', `${provider} is down for ${minutes} min: ${reason}`);
    log.warn(`${provider} down`, reason);
  }

  /** For /status: [{name, state: up|down|cooldown, until, reason}] */
  summary(names) {
    const now = Date.now();
    return names.map((name) => {
      const p = this.q.provider(name);
      if (p.down_until > now) return { name, state: 'down', until: new Date(p.down_until).toISOString(), reason: p.reason };
      const accts = this.q.accounts().filter((a) => a.provider === name);
      if (accts.length && accts.every((a) => a.cooldown_until > now)) {
        const until = Math.min(...accts.map((a) => a.cooldown_until));
        return { name, state: 'cooldown', until: new Date(until).toISOString(), reason: accts[0].last_error };
      }
      return { name, state: 'up', until: null, reason: null };
    });
  }
}
