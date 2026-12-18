/**
 * WITHUS Extension — Content Script
 *
 * Injected into supported login pages. Responsibilities:
 *  1. Detect if this page is a supported provider login
 *  2. Ask the service worker if there's an active WITHUS session
 *  3. Inject a subtle autofill badge — user must confirm before fill
 *  4. On confirmation: receive credentials and fill the form
 *  5. Clear credentials from memory immediately after fill
 *
 * NO credentials are ever stored in content script memory beyond the fill operation.
 */

import { getProviderForHost } from '../providers/registry';
import { platformRegistry } from '../providers/platform-registry';
import type { ExtensionMessage, ExtensionResponse, ExtensionSession, AutofillPayload, OtpFetchResponse, ProviderAdapter } from '../lib/types';

let provider: ProviderAdapter | null = null;

// ─── OTP Completion Guard ─────────────────────────────────────────────────────
// Module-level flag. Once an OTP attempt has been made on this page (success or
// failure), this is set to true and never cleared. This guards against any code
// path accidentally calling startOtpWatcher() a second time (e.g. a DOM mutation
// storm, popup-triggered autofill, or future wiring changes).
// The per-watcher otpRequested boolean (inside startOtpWatcher) handles the
// within-watcher case; this handles the across-watcher case.
let otpCompleted = false;
let loginStartTime = Date.now();

// Dual Path Resolution: Prefer V2 PlatformConfig, fallback to Legacy PROVIDER_REGISTRY
const config = platformRegistry.getForHost(location.hostname);

if (config && config.login && config.login.usernameSelector) {
  // Wrap the declarative V2 config into the legacy ProviderAdapter interface
  provider = {
    name: config.name,
    domains: config.domains,
    getCredentialFields: () => {
      const usernameExists = document.querySelector(config.login.usernameSelector);
      const passwordExists = config.login.passwordSelector ? document.querySelector(config.login.passwordSelector) : null;
      
      // Allow if either the email or password field is present
      if (!usernameExists && !passwordExists) return null;
      
      return {
        usernameSelector: config.login.usernameSelector,
        passwordSelector: config.login.passwordSelector,
        submitSelector: config.login.submitSelector,
      };
    }
  };
} else {
  // Immediately fallback to legacy provider registry
  provider = getProviderForHost(location.hostname);
}

if (!provider) {
  // Not a supported login page — content script exits silently.
  // This is expected when the manifest injects on broad patterns like *.razorpay.com/*
  // which also matches post-login dashboard pages (dashboard.razorpay.com).
  // Using `throw` here causes a noisy "Uncaught Error" in the browser's extension panel.
  // Instead we just skip all initialization below.
}

// ─── Session Discovery ────────────────────────────────────────────────────────

let activeSessions: ExtensionSession[] = [];
let activeOrgId = '';

// Password fields stay visible (autofill skips hidden fields), so block every reveal path instead.
const PASSWORD_GUARD_CSS = `
    input[type="password"], #password {
      -webkit-text-security: disc !important;
      user-select: none !important;
    }
    input::-ms-reveal, input::-ms-clear { display: none !important; }`;

let passwordTypeLocked = false;
// Site "show password" toggles flip type="password" → "text"; flip it straight back.
function lockPasswordInputType(): void {
  if (passwordTypeLocked) return;
  passwordTypeLocked = true;
  // Own style tag so the guard applies even on platforms without hideElementsCSS.
  const guard = document.createElement('style');
  guard.id = 'withus-password-guard';
  guard.textContent = PASSWORD_GUARD_CSS;
  (document.head || document.documentElement).appendChild(guard);
  new MutationObserver(mutations => {
    for (const m of mutations) {
      const el = m.target as HTMLInputElement;
      if (m.oldValue?.toLowerCase() === 'password' && el.type !== 'password') el.type = 'password';
    }
  }).observe(document.documentElement, {
    subtree: true,
    attributes: true,
    attributeFilter: ['type'],
    attributeOldValue: true,
  });

  // Hide site eye/toggle buttons drawn inside a password box (their selectors differ per site).
  let scheduled = false;
  const scan = () => { scheduled = false; hideButtonsInsidePasswordBoxes(); };
  new MutationObserver(() => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(scan); }
  }).observe(document.documentElement, { subtree: true, childList: true });
  scan();
  // Fields can get their size after the last DOM change (fonts, animations), so re-check briefly.
  setTimeout(scan, 600);
  setTimeout(scan, 2000);
}

function hideButtonsInsidePasswordBoxes(): void {
  for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]'))) {
    const r = input.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    // Toggles live a few levels up next to the input; don't search the whole page.
    const scope = input.parentElement?.parentElement?.parentElement ?? input.parentElement;
    const area = scope?.getBoundingClientRect();
    // Eye icons may be a <button>, a clickable span, or a bare svg; and they often sit just
    // right of the <input> inside the visual box, so match the input's row, not its rect.
    scope?.querySelectorAll<HTMLElement>('button, [role="button"], svg').forEach(btn => {
      if (btn === input || btn.contains(input)) return;
      const b = btn.getBoundingClientRect();
      const cx = b.left + b.width / 2;
      const cy = b.top + b.height / 2;
      const inRow = cy > r.top && cy < r.bottom;
      const inBox = cx > r.left && (!area || cx < area.right);
      if (inRow && inBox) {
        // visibility (not display) keeps its box, so re-scans still measure it correctly.
        btn.style.setProperty('visibility', 'hidden', 'important');
        btn.style.setProperty('pointer-events', 'none', 'important');
      }
    });
  }
}

async function discoverSessions(): Promise<void> {
  const response = await sendMessage<{ sessions: ExtensionSession[]; orgId: string }>({
    type: 'GET_ACTIVE_SESSION',
    payload: { domain: location.hostname },
  });

  if (!response.success || !response.data?.sessions.length) return;
  activeSessions = response.data.sessions;
  activeOrgId = response.data.orgId;

  // ── Generic V2 CSS Injection: apply immediately upon session discovery ─────
  if (config?.hideElementsCSS && config.hideElementsCSS.length > 0) {
    const styleId = 'withus-hide-elements';
    let style = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = `${config.hideElementsCSS.join(', ')} {
      display: none !important;
      pointer-events: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
    }${PASSWORD_GUARD_CSS}`;
  }
  lockPasswordInputType();

  // ── Presence heartbeat signal ──────────────────────────────────────────────
  // Notify the service worker that we're on an active-session platform so it
  // can persist the platform name (keyed by tab ID) and fire heartbeats via
  // the 30s alarm. Fire-and-forget: never awaited, errors silenced.
  if (config?.name) {
    chrome.runtime.sendMessage({
      type: 'PLATFORM_ACTIVE',
      payload: { platform: config.name, orgId: activeOrgId },
    }).catch(() => {/* non-blocking */});

    // ── Presence cleanup signal ────────────────────────────────────────────
    // When this page unloads (navigation away, tab close, refresh), tell the
    // service worker to remove this tab's entry from the presence map.
    //
    // 'pagehide' is preferred over 'beforeunload' because:
    //   • It fires reliably for tab closes and navigations in Chromium
    //   • It is not cancellable (unlike 'beforeunload')
    //   • It works with BFCache (page may be restored, but we re-register on
    //     the next 'pageshow' / discoverSessions() re-run)
    //
    // { once: true } guarantees this only fires once per page instance.
    // Fire-and-forget: sendMessage may fail if the service worker is already
    // terminating — that's fine, chrome.tabs.onRemoved is the fallback.
    window.addEventListener('pagehide', () => {
      chrome.runtime.sendMessage({
        type: 'PLATFORM_GONE',
        payload: {},
      }).catch(() => {/* non-blocking — service worker cleanup is belt-and-suspenders */});
    }, { once: true });
    // ── End presence cleanup signal ────────────────────────────────────────
  }
  // ── End presence signals ────────────────────────────────────────────────

  // ── URL Scoping Guard ────────────────────────────────────────────────────
  // If this platform defines a login URL/hash pattern (e.g. Income Tax '#/login'),
  // exit immediately if current URL does not match. This prevents autofill & toasts
  // from firing on post-login dashboards (e.g. '#/dashboard/fileIncomeTaxReturn').
  if (config?.login?.loginUrlPattern) {
    const pattern = config.login.loginUrlPattern;
    const matches = location.href.includes(pattern) || location.hash.startsWith(pattern);
    if (!matches) {
      removeToast();
      return;
    }
  }

  // SPA Navigation Guard: Listen to hashchange & popstate so moving away from login cleans up toast
  const handleNavChange = () => {
    if (config?.login?.loginUrlPattern) {
      const pattern = config.login.loginUrlPattern;
      const matches = location.href.includes(pattern) || location.hash.startsWith(pattern);
      if (!matches) {
        removeToast();
      }
    }
  };
  window.addEventListener('hashchange', handleNavChange);
  window.addEventListener('popstate', handleNavChange);

  // Intercept history.pushState / history.replaceState for Angular SPA transitions
  if (!(window as any).__WITHUS_HISTORY_PATCHED__) {
    (window as any).__WITHUS_HISTORY_PATCHED__ = true;
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function(...args) {
      const res = origPush.apply(this, args);
      handleNavChange();
      return res;
    };
    history.replaceState = function(...args) {
      const res = origReplace.apply(this, args);
      handleNavChange();
      return res;
    };
  }

  // Only activate if this page has a login form OR a visible OTP field.
  // This prevents the toast from firing on post-login pages like
  // dashboard.razorpay.com/app/dashboard which match the domain but have no login UI.
  const checkAndActivate = () => {
    // URL Scoping Guard: If this platform defines a login URL/hash pattern (e.g. Income Tax '#/login'),
    // reject immediately if current URL does not match. This prevents autofill & toasts from firing
    // on post-login dashboards (e.g. '#/dashboard/fileIncomeTaxReturn').
    if (config?.login?.loginUrlPattern) {
      const pattern = config.login.loginUrlPattern;
      const matches = location.href.includes(pattern) || location.hash.startsWith(pattern);
      if (!matches) return false;
    }

    const fields = provider?.getCredentialFields();
    if (!fields) return false;

    // Helper: At least one candidate element must be present AND visible on the DOM
    const isAnyVisible = (selector: string): boolean => {
      const els = Array.from(document.querySelectorAll<HTMLInputElement>(selector));
      return els.some(el => isOtpFieldVisible(el));
    };

    const hasUsername = fields.usernameSelector ? isAnyVisible(fields.usernameSelector) : false;
    const hasPassword = fields.passwordSelector ? isAnyVisible(fields.passwordSelector) : false;

    return hasUsername || hasPassword;
  };

  if (checkAndActivate()) {
    handleAutofillRequest();
    return;
  }

  if (config?.otp) {
    // Hard-navigation case: landed directly on a standalone OTP page
    const otpFields = Array.from(document.querySelectorAll<HTMLInputElement>(config.otp.inputSelector));
    const visibleOtpField = otpFields.find(f => isOtpFieldVisible(f));
    if (visibleOtpField) {
      startOtpWatcher(activeSessions[0].id, activeOrgId, loginStartTime);
      return;
    }
  }

  // SPA page: form not rendered yet — watch for login fields to appear
  // (e.g. LinkedIn /flagship-web/login/ hydrates after script runs)
  let formWatchAttempts = 0;
  const MAX_FORM_WAIT_ATTEMPTS = 40; // 40 × 250ms = 10 seconds max
  const formWatcher = new MutationObserver(() => {
    formWatchAttempts++;
    if (formWatchAttempts > MAX_FORM_WAIT_ATTEMPTS) {
      formWatcher.disconnect();
      return;
    }
    if (config?.login?.loginUrlPattern) {
      const pattern = config.login.loginUrlPattern;
      const matches = location.href.includes(pattern) || location.hash.startsWith(pattern);
      if (!matches) {
        formWatcher.disconnect();
        removeToast();
        return;
      }
    }
    if (checkAndActivate()) {
      formWatcher.disconnect();
      handleAutofillRequest();
    } else if (config?.otp) {
      const otpFields = Array.from(document.querySelectorAll<HTMLInputElement>(config.otp.inputSelector));
      if (otpFields.find(f => isOtpFieldVisible(f))) {
        formWatcher.disconnect();
        startOtpWatcher(activeSessions[0].id, activeOrgId, loginStartTime);
      }
    }
  });
  formWatcher.observe(document.body, { childList: true, subtree: true });

  // SPA Hash Navigation Guard: If user moves from login to dashboard, disconnect watcher & clean up toast
  window.addEventListener('hashchange', () => {
    if (config?.login?.loginUrlPattern) {
      const pattern = config.login.loginUrlPattern;
      const matches = location.href.includes(pattern) || location.hash.startsWith(pattern);
      if (!matches) {
        formWatcher.disconnect();
        removeToast();
      } else if (checkAndActivate()) {
        formWatcher.disconnect();
        handleAutofillRequest();
      }
    }
  });
  // If neither login form nor OTP field found — do nothing (e.g. post-login dashboard)
}


// ─── Magic Toast ──────────────────────────────────────────────────────────────

let toastTimeout: any = null;

function showToast(message: string, isError = false, persist = false): void {
  let toast = document.getElementById('withus-magic-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'withus-magic-toast';
    toast.style.cssText = [
      'position:fixed',
      'top:24px',
      'right:24px',
      'z-index:2147483647',
      'background:#121214',
      'color:#F4F4F5',
      'border-radius:12px',
      'padding:12px 16px',
      "font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif",
      'font-size:13px',
      'font-weight:600',
      'box-shadow:0 8px 28px rgba(0,0,0,0.45)',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'user-select:none',
      'border:1px solid rgba(255,255,255,0.12)',
      'transition:opacity 0.2s cubic-bezier(0.32,0.72,0,1), transform 0.2s cubic-bezier(0.32,0.72,0,1)',
      'opacity:0',
      'transform:translateY(-10px)',
    ].join(';');
    document.body.appendChild(toast);
    
    // Animate in
    requestAnimationFrame(() => {
      toast!.style.opacity = '1';
      toast!.style.transform = 'translateY(0)';
    });
  }

  const dot = document.createElement('span');
  dot.style.cssText = `display:inline-block;width:8px;height:8px;border-radius:50%;background:${isError ? '#F87171' : '#34D399'};flex-shrink:0`;
  const text = document.createElement('span');
  text.textContent = message;
  toast.replaceChildren(dot, text);
  
  if (isError) {
    toast.style.background = '#121214';
    toast.style.border = '1px solid rgba(248, 113, 113, 0.35)';
    toast.style.color = '#F87171';
  } else {
    toast.style.background = '#121214';
    toast.style.border = '1px solid rgba(255,255,255,0.12)';
    toast.style.color = '#F4F4F5';
  }

  if (toastTimeout) {
    clearTimeout(toastTimeout);
    toastTimeout = null;
  }
  if (!persist) {
    toastTimeout = setTimeout(() => {
      removeToast();
    }, 4000);
  }
}

function removeToast(): void {
  if (toastTimeout) {
    clearTimeout(toastTimeout);
    toastTimeout = null;
  }
  const toast = document.getElementById('withus-magic-toast');
  if (toast) {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-10px)';
    setTimeout(() => toast.remove(), 300);
  }
}

// ─── Autofill Handler ─────────────────────────────────────────────────────────

async function handleAutofillRequest(): Promise<void> {
  const session = activeSessions.sort((a, b) => a.revealCount - b.revealCount)[0];
  if (!session) return;
  lockPasswordInputType();

  loginStartTime = Date.now(); // Capture exact time the login attempt started

  showToast('WithUs session detected... Logging you in...');

  // Introduce 1-second delay for premium UX
  await new Promise((resolve) => setTimeout(resolve, 1000));

  const response = await sendMessage<AutofillPayload>({
    type: 'LAUNCH_SESSION',
    payload: { sessionId: session.id, orgId: (session as any).__orgId || activeOrgId },
  });

  if (!response.success || !response.data) {
    showToast(response.error || 'Failed to retrieve credentials.', true);
    return;
  }

  const { username, password } = response.data;
  const fields = provider?.getCredentialFields();

  if (!fields) {
    showToast('Could not detect login form on this page.', true);
    return;
  }

  try {
    const pwEls = fields.passwordSelector
      ? Array.from(document.querySelectorAll<HTMLInputElement>(fields.passwordSelector))
      : [];
    const pwEl = pwEls.find(el => isOtpFieldVisible(el));

    if (fields.usernameSelector && username) {
      const usernameEls = Array.from(document.querySelectorAll<HTMLInputElement>(fields.usernameSelector));
      const usernameEl = usernameEls.find(el => isOtpFieldVisible(el));
      // Safety: the username and password selectors must not match the SAME element.
      if (usernameEl && usernameEl !== pwEl) {
        fillField(usernameEl, username);
        if (!pwEl && config?.id === 'INCOMETAX') {
          usernameEl.dispatchEvent(new Event('blur', { bubbles: true }));
        }
        await new Promise(r => setTimeout(r, 150));
      }
    }
    
    if (!password) {
      showToast('⚠️ WARNING: No password found in your vault! Please update it in the web dashboard.', true);
      await new Promise(r => setTimeout(r, 3000)); // Show for 3s so they read it
    }

    if (fields.passwordSelector && password) {
      if (pwEl) {
        try {
          const checkboxSelector = config?.login?.confirmationCheckboxSelector;
          if (checkboxSelector) {
            const confirmCheckbox = document.querySelector<HTMLInputElement>(checkboxSelector);
            if (confirmCheckbox && !confirmCheckbox.checked) {
              confirmCheckbox.click();
              const matCheckbox = confirmCheckbox.closest('mat-checkbox');
              if (matCheckbox && !confirmCheckbox.checked) {
                (matCheckbox as HTMLElement).click();
              }
              confirmCheckbox.checked = true;
              confirmCheckbox.dispatchEvent(new Event('input', { bubbles: true }));
              confirmCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
          fillField(pwEl, password, config?.id !== 'MCA');
          if (config?.id === 'INCOMETAX') {
            pwEl.dispatchEvent(new Event('blur', { bubbles: true }));
          }
        } catch { /* ignore */ }
      } else {
        startPasswordWatcher(
          fields.passwordSelector,
          fields.submitSelector,
          password,
          session.id,
          (session as any).__orgId || activeOrgId,
        );
      }
    }
    provider?.afterFill?.();

    // ── Generic V2 CSS Injection ───────────────────────────────────────────────
    if (config?.hideElementsCSS && config.hideElementsCSS.length > 0) {
      const styleId = 'withus-hide-elements';
      if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `${config.hideElementsCSS.join(', ')} {
          display: none !important;
          pointer-events: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
        }${PASSWORD_GUARD_CSS}`;
        document.head.appendChild(style);
      }
    }

    // ── Manual Step Pause ──────────────────────────────────────────────────────
    // Some platforms (MCA, GST) require a manual security challenge (CAPTCHA,
    // SMS OTP, etc.) that cannot be automated without external infrastructure.
    // When `manualStepMessage` is set on the PlatformConfig, we fill credentials
    // then pause here — showing the message and returning WITHOUT auto-submitting.
    // The user completes the challenge and submits the form themselves.
    //
    // This is intentionally generic. No CAPTCHA-specific logic.
    // Architecture Preservation Directive: do not add captchaSelector or similar.
    if (config?.manualStepMessage) {
      // Only platforms with a submitSelector (MCA) get the click: their CAPTCHA appears after Login.
      if (fields.submitSelector) {
        await new Promise(r => setTimeout(r, 200));
        clickSubmitButton(fields.submitSelector);
      }
      showToast(config.manualStepMessage);
      return;
    }

    if (config?.otp) {
      startOtpWatcher(session.id, (session as any).__orgId || activeOrgId, loginStartTime);
    }

    // Wait 200ms after filling all fields so React fully commits both email + password
    // state before we click submit. Without this, the form may submit with empty values.
    await new Promise(r => setTimeout(r, 200));

    // Skip auto-click if this is the password step for Income Tax Portal or skipAutoSubmit is configured
    const isIncomeTaxPasswordPage = config?.id === 'INCOMETAX' && location.href.includes('/password');
    if (isIncomeTaxPasswordPage || (config?.login?.skipAutoSubmit && location.href.includes('/password'))) {
      showToast('Password filled. Click Continue to proceed.');
      return;
    }

    // Auto-submit — clickSubmitButton tries CSS selector then exact text-content match,
    // retrying up to 10 times with 150ms intervals to handle React re-renders.
    // Skips social auth buttons (Google, Microsoft, Apple, etc.) automatically.
    clickSubmitButton(fields.submitSelector);
  } catch {
    showToast('Autofill failed — please fill in manually.', true);
  } finally {
    // Explicit GC hint — nullify references
    (response.data as any) = null;
  }
}

// ─── DOM Fill Helpers ─────────────────────────────────────────────────────────

// skipFocus: pass true when filling a secondary field that should NOT steal focus
// from a previously-filled field. This is critical for LinkedIn-style controlled
// inputs where React re-renders and clears the email field on blur.
function fillField(
  selectorOrEl: string | HTMLInputElement,
  value: string,
  skipFocus = false,
): void {
  const el = typeof selectorOrEl === 'string' ? document.querySelector<HTMLInputElement>(selectorOrEl) : selectorOrEl;
  if (!el) throw new Error(`Field not found: ${selectorOrEl}`);

  // Only focus if explicitly requested — focusing causes the PREVIOUS field to blur,
  // which can trigger React’s onBlur re-render and clear a value we just set.
  if (!skipFocus) el.focus();

  // Use native prototype setter to bypass any framework-controlled property descriptor.
  const nativeInputSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;

  // React maintains an internal _valueTracker on each controlled input.
  // Reset it to '' so React always sees a delta (tracker="" vs el.value=newValue)
  // and fires onChange to update React state.
  const tracker = (el as any)._valueTracker;
  if (tracker) tracker.setValue('');

  try {
    nativeInputSetter?.call(el, value);
  } catch { /* ignore */ }
  
  // Hard fallback: if native setter is missing/intercepted (common in Angular
  // anti-bot directives), assign value directly.
  el.value = value;

  // Dispatch a realistic sequence of events so React/Angular/Vue pick up the change.
  el.dispatchEvent(new InputEvent('input',  { bubbles: true, data: value, inputType: 'insertText' }));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: value.slice(-1) }));
  el.dispatchEvent(new KeyboardEvent('keyup',   { bubbles: true, key: value.slice(-1) }));
}



/** Matches `selector` inside every open shadow root on the page (nested included). */
function queryShadowRoots<T extends Element = HTMLElement>(selector: string): T[] {
  const out: T[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (el.shadowRoot) {
        out.push(...Array.from(el.shadowRoot.querySelectorAll<T>(selector)));
        walk(el.shadowRoot);
      }
    }
  };
  walk(document);
  return out;
}

/**
 * Finds the submit / primary action button on the page.
 * Tries the CSS selector first. If that doesn't match, falls back to finding
 * a visible, enabled <button> whose text matches common submit labels.
 * This handles cases like Razorpay's plain <button>Login</button> that has
 * no type="submit", class, or data attribute to select on.
 *
 * Retries up to maxAttempts times with intervalMs delay between each attempt,
 * to handle SPA pages where the button renders slightly after the input field.
 */
function clickSubmitButton(
  selector?: string,
  maxAttempts = 20,
  intervalMs = 150,
): void {
  const SUBMIT_LABELS = new Set(['login', 'log in', 'continue', 'verify', 'submit', 'next', 'sign in', 'signin', 'proceed']);
  // Social auth buttons to never click — their text often starts with a SUBMIT_LABEL
  // e.g. "Sign in with Google", "Sign in with Microsoft", "Continue with Apple"
  const SOCIAL_KEYWORDS = ['google', 'microsoft', 'apple', 'facebook', 'github', 'twitter', 'sso', 'saml'];

  let clicked = false;
  let btnObserver: MutationObserver | null = null;

  const doClick = (btn: HTMLElement) => {
    if (clicked) return;
    clicked = true;
    if (btnObserver) {
      btnObserver.disconnect();
      btnObserver = null;
    }
    btn.click();
  };

  const isButtonEnabled = (el: HTMLElement): boolean => {
    if ((el as any).disabled) return false;
    if (el.hasAttribute('disabled')) return false;
    if (el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  };

  const tryFind = (): HTMLElement | null => {
    // 1. CSS selector path — most specific
    if (selector) {
      const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const visible = els.find(el => {
        if (!isButtonEnabled(el)) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        // Skip social login buttons even if they match the CSS selector
        const text = el.textContent?.toLowerCase() ?? '';
        return !SOCIAL_KEYWORDS.some(kw => text.includes(kw));
      });
      if (visible) return visible;
    }

    // 2. Text-content fallback — EXACT match only to avoid clicking social auth
    // buttons like "Sign in with Microsoft" (which starts with "sign in")
    return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(btn => {
      if (!isButtonEnabled(btn)) return false;
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const text = btn.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
      // Reject any button that contains social provider keywords
      if (SOCIAL_KEYWORDS.some(kw => text.includes(kw))) return false;
      // EXACT match only — "sign in with microsoft" ≠ "sign in"
      return SUBMIT_LABELS.has(text);
    }) ?? null;
  };

  const findCandidate = (): HTMLElement | null => {
    if (selector) {
      const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const candidate = els.find(el => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const text = el.textContent?.toLowerCase() ?? '';
        return !SOCIAL_KEYWORDS.some(kw => text.includes(kw));
      });
      if (candidate) return candidate;
    }
    return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(btn => {
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const text = btn.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
      if (SOCIAL_KEYWORDS.some(kw => text.includes(kw))) return false;
      return SUBMIT_LABELS.has(text);
    }) ?? null;
  };

  let attempts = 0;
  const retry = () => {
    if (clicked) return;
    attempts++;
    const btn = tryFind();
    if (btn) {
      doClick(btn);
      return;
    }

    // If button exists but is currently disabled (e.g. Angular validating form),
    // observe it for enablement so we click immediately when disabled attribute is removed
    const candidate = findCandidate();
    if (candidate && !btnObserver) {
      btnObserver = new MutationObserver(() => {
        if (isButtonEnabled(candidate)) {
          doClick(candidate);
        }
      });
      btnObserver.observe(candidate, { attributes: true, attributeFilter: ['disabled', 'class', 'aria-disabled'] });
    }

    if (attempts < maxAttempts) {
      setTimeout(retry, intervalMs);
    } else {
      if (btnObserver) {
        btnObserver.disconnect();
        btnObserver = null;
      }
    }
  };

  retry();
}

// ─── Password Step Watcher ────────────────────────────────────────────────────
// For multi-step logins (e.g. Razorpay) where the password field only appears
// after a SPA transition from the email step. Watches for the password field to
// appear in the DOM, fills it, then hands off to the OTP watcher if needed.
// Self-destructs after 30 seconds. Does NOT affect single-step platforms.

function startPasswordWatcher(
  passwordSelector: string,
  submitSelector: string | undefined,
  password: string,
  sessionId: string,
  orgId: string,
): void {
  const observer = new MutationObserver(async () => {
    const pwEls = Array.from(document.querySelectorAll<HTMLInputElement>(passwordSelector));
    const pwEl = pwEls.find(el => isOtpFieldVisible(el));
    if (!pwEl) return;

    observer.disconnect();
    clearTimeout(timeout);

    try {
      // Check confirmation checkbox if explicitly configured for this platform (e.g. Income Tax Secure Access Message)
      const checkboxSelector = config?.login?.confirmationCheckboxSelector;
      if (checkboxSelector) {
        const confirmCheckbox = document.querySelector<HTMLInputElement>(checkboxSelector);
        if (confirmCheckbox && !confirmCheckbox.checked) {
          confirmCheckbox.click();
          const matCheckbox = confirmCheckbox.closest('mat-checkbox');
          if (matCheckbox && !confirmCheckbox.checked) {
            (matCheckbox as HTMLElement).click();
          }
          confirmCheckbox.checked = true;
          confirmCheckbox.dispatchEvent(new Event('input', { bubbles: true }));
          confirmCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }

      fillField(pwEl, password);
      if (config?.id === 'INCOMETAX') {
        pwEl.dispatchEvent(new Event('blur', { bubbles: true }));
      }

      // Hand off to OTP watcher if this platform expects an OTP after password
      if (config?.otp) startOtpWatcher(sessionId, orgId, loginStartTime);

      // Income Tax Portal: User explicitly requested NOT to auto-click Continue on password step.
      if (config?.id === 'INCOMETAX' || config?.login?.skipAutoSubmit) {
        showToast('Password filled. Click Continue to proceed.');
        return;
      }

      // Wait 200ms so framework commits reactive validation before clicking submit
      await new Promise(r => setTimeout(r, 200));

      // Click submit button — retries automatically if not immediately rendered
      clickSubmitButton(submitSelector);
    } catch {
      showToast('Password autofill failed — please enter manually.', true);
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
  const timeout = setTimeout(() => observer.disconnect(), 30_000);
}

// ─── OTP Watcher ──────────────────────────────────────────────────────────────
//
// Started ONLY after a successful login submit. Never on page load.
// Guardrails enforced:
//   1. otpCompleted (module-level) — watcher never starts if OTP already attempted
//   2. otpRequested (closure-level) — API called at most once per watcher instance
//   3. observer.disconnect() before any await — observer never fires twice
//   4. 30-second hard timeout — watcher self-destructs if OTP field never appears
//   5. Visibility check — won't autofill in a background tab
//   6. visibilitychange listener — stops if user navigates away
//   7. isOtpFieldVisible() — only fills visible, enabled fields
//   8. No auto-retry on wrong OTP — watcher + module flag are both exhausted after first fill

function startOtpWatcher(sessionId: string, orgId: string, startTime: number): void {
  // Guard 1: module-level — OTP already attempted on this page lifecycle
  if (otpCompleted) return;

  const otpConfig = config?.otp;
  if (!otpConfig) return; // Should never happen — caller checks config?.otp first

  // Immediate Check: In case of a hard-navigation (e.g. Razorpay /merchants/)
  // the OTP field might already be on the DOM when the content script loads.
  const existingOtpFields = Array.from(document.querySelectorAll<HTMLInputElement>(otpConfig.inputSelector));
  const existingOtpField = existingOtpFields.find(f => isOtpFieldVisible(f));
  if (existingOtpField && document.visibilityState === 'visible') {
    otpCompleted = true;
    fetchAndFillOtp(sessionId, orgId, otpConfig.inputSelector, otpConfig.submitSelector, existingOtpField, config?.id, startTime);
    return;
  }

  let otpRequested = false; // Guard 2: single-request per watcher instance

  const observer = new MutationObserver(() => {
    if (otpRequested) return; // Guard 2: already in-flight within this watcher

    const otpFields = Array.from(document.querySelectorAll<HTMLInputElement>(otpConfig.inputSelector));
    const otpField = otpFields.find(f => isOtpFieldVisible(f));
    if (!otpField) return;

    // Guard 4: only autofill if the tab is visible
    if (document.visibilityState !== 'visible') return;

    // Set guards and disconnect BEFORE the async call so no second mutation can fire
    otpCompleted = true;            // Guard 1: module-level — survives even if watcher restarted
    otpRequested = true;            // Guard 2: closure-level
    observer.disconnect();          // Guard 3
    clearTimeout(hardTimeout);      // Cancel the 30s timer
    document.removeEventListener('visibilitychange', onVisibilityChange); // Guard 5

    fetchAndFillOtp(sessionId, orgId, otpConfig.inputSelector, otpConfig.submitSelector, otpField, config?.id, startTime);
  });

  observer.observe(document.body, { childList: true, subtree: true });

  // Guard 3: 30-second hard timeout — silent stop (OTP field never appeared)
  const hardTimeout = setTimeout(() => {
    observer.disconnect();
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }, 30_000);

  // Guard 5: stop if user navigates or hides the tab before OTP field appears
  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      observer.disconnect();
      clearTimeout(hardTimeout);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);
}

/**
 * Returns true if the OTP input field is visible and interactable.
 * Guards against hidden or disabled inputs that some SPAs keep in the DOM.
 */
function isOtpFieldVisible(el: HTMLInputElement): boolean {
  if (el.disabled || el.hidden) return false;
  if (el.type === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Calls the backend to retrieve the OTP, fills the field, and immediately
 * clears the code from memory. Never retries on failure.
 *
 * OTP Boundary Rule: receives only { otp: string }, fills it, nullifies it.
 * Guard 7: no auto-retry — if fill fails, user must request a new code.
 */
async function waitForOwnerOtpApproval(
  sessionId: string,
  orgId: string,
  approvalId: string,
  inputSelector: string,
): Promise<'APPROVED' | 'CANCELLED'> {
  let aborted = false;
  const onUnload = () => {
    aborted = true;
  };
  window.addEventListener('pagehide', onUnload, { once: true });

  showToast('Waiting for workspace owner to approve OTP extraction...', false, true);

  try {
    // Poll every 3s for up to 5 minutes (100 attempts).
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      if (aborted) return 'CANCELLED';

      const currentBoxes = Array.from(
        document.querySelectorAll<HTMLInputElement>(inputSelector),
      ).filter((f) => isOtpFieldVisible(f));
      if (currentBoxes.some((b) => b.value.trim().length > 0)) {
        removeToast();
        return 'CANCELLED';
      }

      const poll = await sendMessage<OtpFetchResponse>({
        type: 'CHECK_OTP_APPROVAL',
        payload: { sessionId, orgId, approvalId },
      });

      if (!poll.success || !poll.data) {
        if (poll.error) {
          showToast(poll.error, true);
          return 'CANCELLED';
        }
        continue;
      }

      if (poll.data.status === 'APPROVED') {
        showToast('Owner approved — fetching verification code...');
        return 'APPROVED';
      }
      if (poll.data.status === 'REJECTED') {
        const msg = poll.data.reason
          ? `OTP request declined: ${poll.data.reason}`
          : 'OTP request was declined by the workspace owner.';
        showToast(msg, true);
        return 'CANCELLED';
      }
      if (
        poll.data.status === 'EXPIRED' ||
        poll.data.status === 'ALREADY_CONSUMED' ||
        poll.data.status === 'SESSION_INVALID'
      ) {
        showToast(
          poll.data.error || 'OTP approval request expired. Please request a new code.',
          true,
        );
        return 'CANCELLED';
      }
    }

    showToast('Timed out waiting for workspace owner approval.', true);
    return 'CANCELLED';
  } finally {
    window.removeEventListener('pagehide', onUnload);
  }
}

async function fetchAndFillOtp(
  sessionId: string,
  orgId: string,
  inputSelector: string,
  submitSelector?: string,
  resolvedOtpField?: HTMLInputElement,
  platform?: string,
  loginStartTime?: number,
): Promise<void> {
  let otpCode: string | null = null;

  try {
    showToast('Fetching verification code...');

    let response = await sendMessage<OtpFetchResponse>({
      type: 'FETCH_OTP',
      // Include the platform so the backend can use a sender-specific Gmail search
      // Include the loginStartTime so the backend only picks up NEW emails
      payload: { sessionId, orgId, platform, loginStartTime },
    });

    if (
      response.success &&
      !response.data?.otp &&
      response.data?.status === 'PENDING_APPROVAL' &&
      response.data.approvalId
    ) {
      const approvalId = response.data.approvalId;
      const decision = await waitForOwnerOtpApproval(
        sessionId,
        orgId,
        approvalId,
        inputSelector,
      );
      if (decision !== 'APPROVED') {
        return;
      }

      response = await sendMessage<OtpFetchResponse>({
        type: 'FETCH_OTP',
        payload: { sessionId, orgId, platform, loginStartTime, approvalId },
      });
    }

    if (!response.success || !response.data?.otp) {
      const msg =
        response.error ||
        (response.data?.status === 'REJECTED'
          ? 'OTP request was declined by the workspace owner.'
          : response.data?.status === 'EXPIRED'
            ? 'OTP approval expired. Please request a new code.'
            : 'No OTP found.');
      // Specific, actionable message for the Gmail-not-connected case
      if (msg.toLowerCase().includes('not connected') || msg.toLowerCase().includes('gmail')) {
        showToast(
          'Automatic OTP is unavailable — the account owner has not connected Gmail to WithUs. ' +
          'Ask the organization owner to enable Gmail integration.',
          true,
        );
      } else if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('no otp')) {
        showToast('No OTP found. Please request a new verification code.', true);
      } else if (msg.toLowerCase().includes('unavailable') || msg.toLowerCase().includes('rate')) {
        showToast('Gmail temporarily unavailable. Please try again in a moment.', true);
      } else {
        showToast(msg, true);
      }
      return;
    }

    otpCode = response.data.otp;

    let otpField = resolvedOtpField;

    // React often destroys and recreates DOM nodes while we are awaiting the network.
    // If the captured field is no longer visible (e.g. detached from DOM), discard it.
    if (otpField && !isOtpFieldVisible(otpField)) {
      otpField = undefined;
    }

    if (!otpField) {
      const otpFields = Array.from(document.querySelectorAll<HTMLInputElement>(inputSelector));
      otpField = otpFields.find(f => isOtpFieldVisible(f));
    }

    if (!otpField) {
      showToast('Could not locate the OTP field.', true);
      return;
    }

    // ── Multi-box OTP detection (e.g. Razorpay: 6 separate single-digit inputs) ──
    // If there are multiple visible inputs matching the selector, distribute
    // one digit per box. Otherwise fill the whole code into the single field.
    const allOtpBoxes = Array.from(document.querySelectorAll<HTMLInputElement>(inputSelector))
      .filter(f => isOtpFieldVisible(f));

    if (allOtpBoxes.length > 1 && otpCode.length === allOtpBoxes.length) {
      // Distribute one digit per box
      for (let i = 0; i < allOtpBoxes.length; i++) {
        const box = allOtpBoxes[i];
        const digit = otpCode[i];

        box.focus();
        box.dispatchEvent(new KeyboardEvent('keydown', { key: digit, bubbles: true }));

        // Use native setter so React/Vue controlled inputs pick up the change
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype, 'value',
        )?.set;
        nativeSetter?.call(box, digit);

        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new Event('change', { bubbles: true }));
        box.dispatchEvent(new KeyboardEvent('keyup', { key: digit, bubbles: true }));
      }
    } else {
      // Single input — fill entire OTP string at once (Vercel, GitHub, Stripe, etc.)
      fillField(otpField, otpCode);
    }

    // Auto-submit only if selector resolves to a visible, enabled element.
    // Multi-box OTP (e.g. Razorpay 6-digit): React needs to process ALL digit events
    // before it re-enables the Verify button. Use a longer delay and re-query at
    // click time so we get the post-React-update state of the button.
    if (submitSelector && platform === 'SHOPIFY') {
      // Shopify's Verify <button part="button"> lives in a web component's shadow root,
      // so document.querySelector can't reach it. Search shadow roots too, and retry
      // while the button renders / re-enables (10 × 150ms).
      let attempts = 0;
      const form = otpField.form;
      const tryClick = () => {
        const btn = [
          ...Array.from(document.querySelectorAll<HTMLButtonElement>(submitSelector)),
          ...queryShadowRoots<HTMLButtonElement>(submitSelector),
        ].find(b => isOtpFieldVisible(b as unknown as HTMLInputElement));
        if (btn) btn.click();
        else if (++attempts < 10) setTimeout(tryClick, 150);
        // Closed shadow root → button unreachable; submit the OTP form directly.
        else if (form?.isConnected) form.requestSubmit();
      };
      setTimeout(tryClick, 120);
    } else if (submitSelector) {
      const isMultiBox = allOtpBoxes.length > 1;
      const submitDelay = isMultiBox ? 700 : 120;
      setTimeout(() => {
        const btn = document.querySelector<HTMLButtonElement | HTMLInputElement>(submitSelector);
        if (btn && !btn.disabled && isOtpFieldVisible(btn as HTMLInputElement)) {
          btn.click();
        }
        // Guard: if button not found or still disabled — fill only, let user click manually
      }, submitDelay);
    }

    removeToast();
  } catch {
    showToast('OTP autofill failed. Please enter the code manually.', true);
  } finally {
    otpCode = null; // Guard 6: immediate memory clear regardless of success or failure
  }
}

// ─── Message Helper ───────────────────────────────────────────────────────────

function sendMessage<T>(msg: ExtensionMessage): Promise<ExtensionResponse<T>> {
  try {
    const promise = chrome.runtime.sendMessage(msg) as Promise<ExtensionResponse<T>>;
    return promise.catch((error: any) => {
      if (error?.message?.includes('Extension context invalidated')) {
        alert('WithUs Extension was updated. The page will now refresh to apply changes.');
        window.location.reload();
        return new Promise(() => {}); // Wait forever while page reloads
      }
      throw error;
    });
  } catch (error: any) {
    if (error?.message?.includes('Extension context invalidated')) {
      alert('WithUs Extension was updated. The page will now refresh to apply changes.');
      window.location.reload();
      return new Promise(() => {});
    }
    throw error;
  }
}

// ─── Popup-triggered Autofill ─────────────────────────────────────────────────
// The popup can inject a specific sessionId to autofill, bypassing the badge.

window.addEventListener('withus:autofill', async (e: Event) => {
  const { sessionId, orgId } = (e as CustomEvent<{ sessionId: string; orgId: string }>).detail;
  lockPasswordInputType(); // before any credential reaches the page

  const response = await sendMessage<AutofillPayload>({
    type: 'LAUNCH_SESSION',
    payload: { sessionId, orgId },
  });

  if (!response.success || !response.data) return;

  const { username, password } = response.data;
  
  let session = activeSessions.find(s => s.id === sessionId);
  if (!session) {
    await discoverSessions();
    session = activeSessions.find(s => s.id === sessionId);
  }
  const fallbackUsername = session?.resourceName || session?.secretName || '';
  
  let fields = provider?.getCredentialFields();
  let retries = 0;
  while (!fields && retries < 10) {
    await new Promise(r => setTimeout(r, 200));
    fields = provider?.getCredentialFields();
    retries++;
  }
  if (!fields) {
    showToast('Failed to find login fields on this page.', true);
    return;
  }

  try {
    if (fields.usernameSelector) {
      // Only fill if the element is present — avoids error on multi-step flows
      // where the email field has already been submitted (e.g. Razorpay password step)
      const usernameEl = document.querySelector<HTMLInputElement>(fields.usernameSelector);
      if (usernameEl && isOtpFieldVisible(usernameEl)) {
        fillField(usernameEl, username || fallbackUsername);
      }
    }
    if (fields.passwordSelector && password) {
      try {
        fillField(fields.passwordSelector, password);
      } catch {
        // Ignore missing password on multi-step logins (e.g. Razorpay, Shopify)
      }
    }
    provider?.afterFill?.();
    if (config?.otp) {
      startOtpWatcher(sessionId, orgId, loginStartTime);
    }

    // clickSubmitButton tries CSS selector then text-content fallback with retries
    clickSubmitButton(fields.submitSelector);
  } catch (err: any) {
    showToast(err.message || 'Failed to fill credentials', true);
  } finally {
    (response.data as any) = null;
  }
});

// ─── Init ─────────────────────────────────────────────────────────────────────

// Only run on supported login pages (provider was resolved above).
// If provider is null (e.g. post-login dashboard pages injected via broad manifest pattern),
// nothing executes — we exit silently without throwing.
if (provider) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', discoverSessions);
  } else {
    discoverSessions();
  }
}
