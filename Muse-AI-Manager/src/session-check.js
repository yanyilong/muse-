'use strict';

function isMuseCookieDomain(domain) {
  const host = String(domain || '').replace(/^\./, '').toLowerCase();
  return host === 'muse.ai' || host.endsWith('.muse.ai');
}

/**
 * Inspect Electron session cookies for an active, unexpired Muse login (`hatch_sess`).
 * Returns strictly non-secret metadata (never returns cookie values).
 */
function inspectMuseSessionCookies(cookies, nowSec = Date.now() / 1000) {
  const list = Array.isArray(cookies) ? cookies : [];
  const museCookies = list.filter(c => c && isMuseCookieDomain(c.domain));
  const sess = museCookies.find(c => c.name === 'hatch_sess' && typeof c.value === 'string' && c.value.trim().length > 0);
  const vml = museCookies.find(c => c.name === 'hatch_vml' && typeof c.value === 'string' && c.value.trim().length > 0);

  if (!sess) {
    return {
      loggedIn: false,
      hasHatchSess: false,
      expired: false,
      expiresAt: null,
      museCookieCount: museCookies.length
    };
  }

  const sessExpired = typeof sess.expirationDate === 'number' && sess.expirationDate > 0 && sess.expirationDate <= nowSec;
  const vmlExpired = vml && typeof vml.expirationDate === 'number' && vml.expirationDate > 0 && vml.expirationDate <= nowSec;
  const expired = Boolean(sessExpired || vmlExpired);

  const expCandidates = [sess.expirationDate, vml?.expirationDate]
    .filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const earliestExp = expCandidates.length ? Math.min(...expCandidates) : null;

  return {
    loggedIn: !expired,
    hasHatchSess: true,
    expired,
    expiresAt: earliestExp ? new Date(earliestExp * 1000).toISOString() : null,
    museCookieCount: museCookies.length
  };
}

module.exports = { inspectMuseSessionCookies, isMuseCookieDomain };
