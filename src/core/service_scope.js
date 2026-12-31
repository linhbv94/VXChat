'use strict';
const { httpsURL, externalWebURL } = require('./services');
const MESSENGER_HOSTS = ['facebook.com', 'www.facebook.com', 'web.facebook.com', 'messenger.com', 'www.messenger.com'];
const META_AUTH_HOSTS = ['auth.meta.com', 'accountscenter.facebook.com'];
const MESSENGER_CHAT_PATH = /^\/(?:messages|messenger_media)(?:\/|$)/;
const AUTH_PATH = /(?:^|\/)(?:login|signin|sign-in|auth|oauth|sso|checkpoint|recover|verify|authorize|two_step_verification|authentication|challenge)(?:\.php)?(?:\/|$)|^\/(?:account\/status|privacy\/consent|consent)(?:\/|$)/i;
function isMessengerLoginGate(url) {
  if (!url || url.port || !MESSENGER_HOSTS.includes(url.hostname)) return false;
  if (!['/', '/index.php'].includes(url.pathname)) return false;
  const next = url.searchParams.get('next');
  if (!next) return false;
  let target = null;
  if (next.startsWith('/') && !next.startsWith('//')) {
    try { target = httpsURL(new URL(next, url.origin).href); } catch { target = null; }
  } else {
    target = httpsURL(next);
  }
  if (!target || target.port || !MESSENGER_HOSTS.includes(target.hostname)) return false;
  return MESSENGER_CHAT_PATH.test(target.pathname)
    || AUTH_PATH.test(target.pathname)
    || target.hostname === 'messenger.com'
    || target.hostname === 'www.messenger.com';
}
function messengerRoute(value) {
  const url = httpsURL(value);
  if (!url || url.port) return 'outside';
  if (url.hostname === 'auth.meta.com') return 'auth';
  if (!MESSENGER_HOSTS.includes(url.hostname)) return 'outside';
  if (AUTH_PATH.test(url.pathname) || isMessengerLoginGate(url)) return 'auth';
  if (MESSENGER_CHAT_PATH.test(url.pathname)) return 'chat';
  if (/^\/(?:groupcall|call|calls|videocall)(?:\/|$)/i.test(url.pathname)) return 'call';
  return 'outside';
}
function meetRoute(value) {
  const url = httpsURL(value);
  return url && !url.port && url.hostname === 'meet.google.com' ? 'call' : 'outside';
}
function serviceScopeDecision(serviceID, value, { confirmed = false, purpose = 'primary', authFlow = false, redirected = false } = {}) {
  if (['gmail', 'gemini'].includes(serviceID) && meetRoute(value) === 'call') return purpose === 'call' ? 'allow' : 'external';
  if (serviceID !== 'messenger') return null;
  if (value === 'about:blank' && purpose !== 'primary') return 'allow';
  if (!externalWebURL(value)) return 'block';
  const url = httpsURL(value);
  if (url && !url.port && url.hostname === 'accountscenter.facebook.com' && (redirected || authFlow || !confirmed || AUTH_PATH.test(url.pathname))) {
    return 'allow';
  }
  const route = messengerRoute(value);
  if (route === 'auth' || route === 'chat') return 'allow';
  if (!confirmed || authFlow) return null; // Existing isolated onboarding/IdP policy.
  if (purpose === 'call' && route === 'call') return 'allow';
  return 'external';
}
function windowPurpose(serviceID, value, authFlow = false) {
  if (authFlow) return 'auth';
  if ((serviceID === 'messenger' && messengerRoute(value) === 'call') || (['gmail', 'gemini'].includes(serviceID) && meetRoute(value) === 'call')) return 'call';
  return 'auxiliary';
}
module.exports = { AUTH_PATH, MESSENGER_HOSTS, META_AUTH_HOSTS, MESSENGER_CHAT_PATH, isMessengerLoginGate, messengerRoute, meetRoute, serviceScopeDecision, windowPurpose };
