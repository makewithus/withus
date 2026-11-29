import type { PlatformConfig } from '../lib/types';

/**
 * V2 Platform Registry
 * Manages all supported platforms declaratively.
 */
export class PlatformRegistry {
  private configs: Map<string, PlatformConfig> = new Map();

  register(config: PlatformConfig) {
    this.configs.set(config.id, config);
  }

  getForHost(hostname: string): PlatformConfig | null {
    for (const config of this.configs.values()) {
      for (const domain of config.domains) {
        if (hostname === domain || hostname.endsWith(`.${domain}`)) {
          return config;
        }
      }
    }
    return null;
  }

  getAll(): PlatformConfig[] {
    return Array.from(this.configs.values());
  }
}

export const platformRegistry = new PlatformRegistry();

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Phase 2 Migrations Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

platformRegistry.register({
  id: 'GITHUB',
  name: 'GitHub',
  domains: ['github.com'],
  login: {
    url: 'https://github.com/login',
    usernameSelector: 'input[name="login"], input#login_field',
    passwordSelector: 'input[name="password"], input#password',
    submitSelector: 'input[name="commit"], input[type="submit"], button[type="submit"]',
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input#otp, input[name="otp"]',
    submitSelector: 'button[type="submit"]',
  },
  principalType: 'GITHUB_USERNAME',
  supportsDelegation: true,
  /**
   * Module-level UI restrictions for GitHub.
   *
   * GitHub's repository navigation uses stable data-tab-item attributes
   * that have been consistent across GitHub's design iterations.
   * These are confirmed from the live GitHub repository <nav> outerHTML.
   *
   * Selector strategy:
   *   a[data-tab-item="..."] — direct attribute match on the nav anchor.
   *   These are semantic, non-generated attributes and extremely stable.
   *
   * Scope: Repository-level navigation only (the top tab bar on repo pages).
   * Organisation-level restrictions (People, Org Settings, etc.) require
   * separate outerHTML inspection and will be added as a second step.
   */
  capabilityRestrictions: {
    'github.repo_actions': {
      hideElementsCSS: ['a[data-tab-item="actions"]'],
    },
    'github.repo_projects': {
      hideElementsCSS: ['a[data-tab-item="projects"]:not([href^="/orgs/"])'],
    },
    'github.repo_security': {
      hideElementsCSS: ['a[data-tab-item="security-and-quality"]'],
    },
    'github.repo_wiki': {
      hideElementsCSS: ['a[data-tab-item="wiki"]'],
    },
    'github.repo_insights': {
      hideElementsCSS: ['a[data-tab-item="insights"]'],
    },
    'github.repo_settings': {
      hideElementsCSS: ['a[data-tab-item="settings"]'],
    },
    'github.org_members': {
      hideElementsCSS: ['a[data-tab-item="people"]'],
    },
    'github.org_projects': {
      hideElementsCSS: ['a[data-tab-item="projects"][href^="/orgs/"]'],
    },
  },
});

platformRegistry.register({
  id: 'VERCEL',
  name: 'Vercel',
  domains: ['vercel.com'],
  login: {
    url: 'https://vercel.com/login',
    usernameSelector: 'input[type="email"], input[name="email"]',
    passwordSelector: 'input[type="password"], input[name="password"]',
    submitSelector: 'button[type="submit"]',
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input[autocomplete="one-time-code"], input[inputmode="numeric"], input[type="number"], input[name="code"], input[type="text"][maxlength="1"]',
  },
  principalType: 'EMAIL',
  supportsDelegation: true,
  capabilityRestrictions: {
    'vercel.domains': {
      hideElementsCSS: ['a[data-sidebar-link-key="Domains"]'],
    },
    'vercel.analytics': {
      hideElementsCSS: ['a[data-sidebar-link-key="Analytics"]'],
    },
    'vercel.env': {
      hideElementsCSS: ['a[data-sidebar-link-key="Environment Variables"]'],
    },
    'vercel.storage': {
      hideElementsCSS: ['a[data-sidebar-link-key="Storage"]'],
    },
    'vercel.integrations': {
      hideElementsCSS: ['a[data-sidebar-link-key="Integrations"]'],
    },
    'vercel.settings': {
      hideElementsCSS: ['a[data-sidebar-link-key="Settings"]'],
    },
  },
});

platformRegistry.register({
  id: 'GODADDY',
  name: 'GoDaddy',
  domains: ['godaddy.com', 'sso.godaddy.com'],
  login: {
    url: 'https://sso.godaddy.com/',
    usernameSelector: '#username, input[name="username"], input[type="email"]',
    passwordSelector: '#password, input[name="password"], input[type="password"]',
    submitSelector: 'button#submitBtn, button[type="submit"], input[type="submit"]',
    requirePasswordOnDOM: true,
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input#verification-code-input, input[autocomplete="one-time-code"], input[placeholder*="6-digit code" i]',
    submitSelector: 'button#action-btn, button[data-eid*="verify_code"], button.ux-button-primary, button[type="submit"]',
  },
  hideElementsCSS: [
    'button[aria-label="Show password" i]',
    'button[aria-label="Hide password" i]',
    'button[aria-label*="password" i]',
    'button[data-eid*="password" i]',
    '[data-eid*="password_toggle" i]',
    '[data-eid*="show_password" i]',
    '[data-eid*="hide_password" i]',
    'button:has(svg[data-testid*="eye" i])',
    'button:has(svg[data-testid*="visibility" i])',
  ],
  principalType: 'EMAIL',
  supportsDelegation: true,
  capabilityRestrictions: {
    'godaddy.domain': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/domain.menu_item.click"]'],
    },
    'godaddy.website': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/website.menu_item.click"]'],
    },
    'godaddy.email': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/email.menu_item.click"]'],
    },
    'godaddy.store': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/store.menu_item.click"]'],
    },
    'godaddy.appointments': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/appointments.menu_item.click"]'],
    },
    'godaddy.marketing': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/marketing.menu_item.click"]'],
    },
    'godaddy.conversations': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/conversations.menu_item.click"]'],
    },
    'godaddy.customers': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/customers.menu_item.click"]'],
    },
    'godaddy.deals': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/deals.menu_item.click"]'],
    },
    'godaddy.users': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/users.menu_item.click"]'],
    },
    'godaddy.app_switcher': {
      hideElementsCSS: ['[data-testid="app-switcher-btn"]'],
    },
    'godaddy.my_products': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/my_products.menu_item.click"]'],
    },
    'godaddy.account_settings': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/account_settings.menu_item.click"]'],
    },
    'godaddy.billing': {
      hideElementsCSS: ['[data-eid*="billing.menu_item"], a[href*="billing"]'],
    },
    'godaddy.shop': {
      hideElementsCSS: ['[data-eid="pandc.vnext_dashboard.header/shop_godaddycom.menu_item.click"]'],
    },
  },
});

/**
 * LinkedIn Ã¢â‚¬â€ Deferred (known issue)
 *
 * Password autofill works. Email field exhibits platform-specific React
 * controlled-input DOM behaviour that causes the value to be cleared on blur.
 * Deferred indefinitely Ã¢â‚¬â€ not blocking the client's primary objectives.
 */
platformRegistry.register({
  id: 'LINKEDIN',
  name: 'LinkedIn',
  domains: ['linkedin.com', 'www.linkedin.com'],
  login: {
    url: 'https://www.linkedin.com/checkpoint/lg/login?trk=hb_signin',
    usernameSelector: 'input[name="session_key"], #session_key, input[autocomplete="username"], input[autocomplete="email"], input[type="email"], #username',
    passwordSelector: 'input[name="session_password"], #session_password, input[autocomplete="current-password"], input[type="password"], #password',
    submitSelector: 'button[type="submit"], button[aria-label="Sign in"], .login__form_action_container button',
  }
});

platformRegistry.register({
  id: 'SHOPIFY',
  name: 'Shopify',
  domains: ['shopify.com', 'accounts.shopify.com', 'admin.shopify.com'],
  login: {
    url: 'https://admin.shopify.com/login',
    usernameSelector: 'input[type="email"], input[autocomplete="username"], #account_email',
    passwordSelector: 'input[type="password"], input[autocomplete="current-password"], #account_password',
    submitSelector: 'button.primary.full-width[type="submit"], button[part="button"][type="submit"], button[type="submit"], button[name="commit"]',
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input#account_one_time_code, input[name="account[one_time_code]"], input[autocomplete="one-time-code"]',
    submitSelector: 'button.primary.full-width[type="submit"], button[part="button"][type="submit"], button.primary[type="submit"], button[type="submit"]',
  },
  hideElementsCSS: [
    'button.js-password-button',
    'button[aria-controls="account_password"]',
    // Never hide #account_password itself: autofill skips zero-size fields. Reveal is blocked in autofill.ts.
  ],
  capabilityRestrictions: {
    'shopify.orders': {
      hideElementsCSS: ['a[href$="/orders"]'],
    },
    'shopify.products': {
      hideElementsCSS: ['a[href$="/products"]'],
    },
    'shopify.customers': {
      hideElementsCSS: ['a[href$="/customers"]'],
    },
    'shopify.growth': {
      hideElementsCSS: ['a[href$="/growth"]'],
    },
    'shopify.discounts': {
      hideElementsCSS: ['a[href$="/discounts"]'],
    },
    'shopify.content': {
      hideElementsCSS: ['a[href*="/content"]'],
    },
    'shopify.markets': {
      hideElementsCSS: ['a[href$="/markets"]'],
    },
    'shopify.analytics': {
      hideElementsCSS: ['a[href$="/analytics"]'],
    },
    'shopify.sales_channels': {
      hideElementsCSS: ['a[href*="/themes"]', 'a[href*="/pages"]', 'a[href*="/blogs"]', 'a[href*="/menus"]', 'a[href*="/preferences"]'],
    },
    'shopify.apps': {
      hideElementsCSS: ['a[href*="/apps/"]'],
    },
    'shopify.settings': {
      hideElementsCSS: ['a[href$="/settings"]'],
    },
  },
});

platformRegistry.register({
  id: 'STRIPE',
  name: 'Stripe',
  domains: ['stripe.com', 'dashboard.stripe.com'],
  login: {
    url: 'https://dashboard.stripe.com/login',
    usernameSelector: 'input[type="email"], input[name="email"], input[autocomplete="username"]',
    passwordSelector: 'input[type="password"], input[name="password"], input[autocomplete="current-password"]',
    submitSelector: 'button[type="submit"], input[type="submit"], button[data-testid="login-button"]',
  },
  hideElementsCSS: [
    // Login password (Stripe gives it id="old-password") stays visible so autofill can fill it;
    // only its show/hide toggle is hidden. Reveal is blocked by the type lock in autofill.ts.
    'button[aria-label="Show password" i]',
    'button[aria-label="Hide password" i]',
    // Stripe's eye toggle: hashed classes, so match its fixed icon path; scoped to password forms
    // so the same eye icon elsewhere in the dashboard is untouched.
    'form:has(input[type="password"]) button:has(svg path[d^="M8 6a2 2 0 1 0 0 4"])',
    'form:has(input[type="password"]) svg:has(path[d^="M8 6a2 2 0 1 0 0 4"])',
  ],
  otp: {
    type: 'EMAIL',
    inputSelector: 'input[name="otp"], input[autocomplete="one-time-code"], input[name="verification_code"]',
    submitSelector: 'button[type="submit"]',
  },
  capabilityRestrictions: {
    'stripe.payments': {
      hideElementsCSS: ['li[data-testid="core-nav-item-payments"]', 'a[data-testid="toggle-workload-payments"]'],
    },
    'stripe.customers': {
      hideElementsCSS: ['li[data-testid="core-nav-item-customers"]'],
    },
    'stripe.products': {
      hideElementsCSS: ['li[data-testid="core-nav-item-products"]'],
    },
    'stripe.balance': {
      hideElementsCSS: ['li[data-testid="core-nav-item-balances"]'],
    },
    'stripe.billing': {
      hideElementsCSS: ['a[data-testid="toggle-workload-billing"]'],
    },
    'stripe.reports': {
      hideElementsCSS: ['a[data-testid="toggle-workload-reporting"]'],
    },
    'stripe.developers': {
      hideElementsCSS: ['section#developer-nav'],
    },
  },
});

platformRegistry.register({
  id: 'RAZORPAY',
  name: 'Razorpay',
  // Only accounts.razorpay.com is the login/auth subdomain.
  // dashboard.razorpay.com is the post-login dashboard, required here so capability enforcer runs on it.
  domains: ['accounts.razorpay.com', 'dashboard.razorpay.com'],
  login: {
    url: 'https://accounts.razorpay.com/auth',
    usernameSelector: 'input[type="email"], input[type="text"], input[type="tel"], input[autocomplete="username"], input[autocomplete="email"]',
    passwordSelector: 'input[type="password"], input[autocomplete="current-password"], input[placeholder*="password" i]',
    submitSelector: 'button[type="submit"], button#btn-login, #btn-login, button.btn-primary, button[data-testid="btn-submit"]',
  },
  hideElementsCSS: [
    'button[aria-label="Show password" i]',
    'button[data-blade-component="icon-button"] svg'
  ],
  capabilityRestrictions: {
    'razorpay.transactions': { hideElementsCSS: ['a[href="/app/payments"]'] },
    'razorpay.settlements': { hideElementsCSS: ['a[href="/app/settlements"]'] },
    'razorpay.reports': { hideElementsCSS: ['a[href="/app/reports"]'] },
    'razorpay.payment_links': { hideElementsCSS: ['a[href="/app/paymentlinks"]'] },
    'razorpay.payment_pages': { hideElementsCSS: ['a[href="/app/paymentpages"]'] },
    'razorpay.invoices': { hideElementsCSS: ['a[href="/app/invoices"]'] },
    'razorpay.payment_button': { hideElementsCSS: ['a[href="/app/paymentbuttons"]'] },
    'razorpay.subscriptions': { hideElementsCSS: ['a[href="/app/subscriptions"]'] },
    'razorpay.smart_collect': { hideElementsCSS: ['a[href="/app/smartcollect/virtualaccounts"]'] },
    'razorpay.optimizer': { hideElementsCSS: ['a[href="/app/optimizer"]'] },
    'razorpay.account_settings': { hideElementsCSS: ['a[href="/app/account-settings"]'] },
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input[name="otp"], input[autocomplete="one-time-code"], input[inputmode="numeric"][maxlength="1"], input[type="number"][maxlength="1"]',
    // Specific selectors first. button[type="submit"] is the safe fallback since
    // after all 6 digits are filled, the only submit-type button on this page is Verify.
    // We deliberately removed button:not([disabled]) as it matched Resend/Back first.
    submitSelector: 'button[data-testid="btn-verify"], button[data-testid="verify-btn"], button[type="submit"]',
  }
});

platformRegistry.register({
  id: 'LINKEDIN',
  name: 'LinkedIn',
  domains: ['linkedin.com', 'www.linkedin.com'],
  login: {
    url: 'https://www.linkedin.com/login',
    usernameSelector: 'input[name="session_key"], input#username, input[type="text"]:not([placeholder*="Search" i]):not(.search-global-typeahead__input), input[type="email"]',
    passwordSelector: 'input[name="session_password"], input#password, input[type="password"]',
    submitSelector: 'button[type="submit"], input[type="submit"], button[data-litms-control-urn="login-submit"]',
  },
  otp: {
    type: 'EMAIL',
    inputSelector: 'input#input__email_verification_pin, input[name="pin"], input.input_verification_pin',
    submitSelector: 'button#pin-submit-button, button[type="submit"]',
  },
  hideElementsCSS: [
    'button[aria-label="Show password" i]',
    'button:has(svg#visibility-small)',
    '#password-visibility-toggle',
    '.button__password-visibility',
    'span#password-visibility-toggle',
    '[id="password-visibility-toggle"]',
    'button[data-id="sign-in-form__password-visibility-toggle"]',
    'input#newPassword',
    '#newPassword',
    'input[name="newPassword"]',
    'div:has(> input#newPassword)',
    'div:has(> #newPassword)',
    '.form__input--floating:has(#newPassword)',
    '.form__input--floating:has(input[name="newPassword"])'
  ],
  capabilityRestrictions: {
    'linkedin.my_network': {
      hideElementsCSS: ['a[href^="https://www.linkedin.com/mynetwork"]'],
    },
    'linkedin.jobs': {
      hideElementsCSS: ['a[href^="https://www.linkedin.com/jobs"]'], // Inferred from pattern
    },
    'linkedin.messaging': {
      hideElementsCSS: ['a[href^="https://www.linkedin.com/messaging"]'],
    },
    'linkedin.notifications': {
      hideElementsCSS: ['a[href^="https://www.linkedin.com/notifications"]'],
    },
    'linkedin.page_dashboard': {
      hideElementsCSS: ['[data-test-org-menu-item="HOME"]'],
    },
    'linkedin.page_posts': {
      hideElementsCSS: ['[data-test-org-menu-item="POSTS"]'],
    },
    'linkedin.page_analytics': {
      hideElementsCSS: ['[data-test-org-menu-item="ANALYTICS"]'],
    },
    'linkedin.page_feed': {
      hideElementsCSS: ['[data-test-org-menu-item="FEED"]'],
    },
    'linkedin.page_activity': {
      hideElementsCSS: ['[data-test-org-menu-item="ACTIVITY"]'],
    },
    'linkedin.page_inbox': {
      hideElementsCSS: ['[data-test-org-menu-item="INBOX"]'],
    },
    'linkedin.page_services': {
      hideElementsCSS: ['[data-test-org-menu-item="SERVICES"]'],
    },
    'linkedin.page_posted_jobs': {
      hideElementsCSS: ['[data-test-org-menu-item="POSTED_JOBS"]'],
    },
    'linkedin.page_edit': {
      hideElementsCSS: ['[data-test-org-menu-item="EDIT"]'],
    },
    'linkedin.page_settings': {
      hideElementsCSS: ['[data-test-org-menu-item="SETTINGS"]'],
    },
    'linkedin.page_advertise': {
      hideElementsCSS: ['[data-test-org-menu-item="ADVERTISE"]'],
    },
  },
});

// ─── Phase 3: Government Portals ──────────────────────────────────────────────────────────────
//
// Architecture Preservation Directive:
//   These portals require CAPTCHA and/or SMS OTP which cannot be automated
//   without external infrastructure the client has not requested.
//
//   Strategy: fill username + password ➔ pause ➔ toast ➔ user completes manually.
//   This is implemented via the generic `manualStepMessage` field.
//   No platform-specific logic. No captchaSelector. No new framework code.

/**
 * MCA Portal (Ministry of Corporate Affairs) Ã¢â‚¬â€ Partial Support
 *
 * Authentication flow:
 *   User ID Ã¢â€ â€™ Password Ã¢â€ â€™ CAPTCHA (manual) Ã¢â€ â€™ OTP (manual)
 *
 * What we automate:
 *   Ã¢Å“â€¦ Fill User ID (CIN/LLPIN/FCRN for companies, or email for individuals)
 *   Ã¢Å“â€¦ Fill password
 *   Ã¢ÂÂ¸  Pause Ã¢â‚¬â€ toast asks user to complete CAPTCHA
 *   Ã¢Å“â€¹  User solves CAPTCHA and submits manually
 *
 * CAPTCHA: alphanumeric image CAPTCHA Ã¢â‚¬â€ intentionally not automated.
 * OTP: sent to registered mobile Ã¢â‚¬â€ outside Gmail OTP pipeline.
 *
 * Selector notes (confirmed from portal DOM at foportal/fologin.html):
 *   User ID field is input[type="text"], NOT input[type="email"]
 *   Password field is input[type="password"]
 */
platformRegistry.register({
  id: 'MCA',
  name: 'MCA Portal',
  domains: ['www.mca.gov.in', 'mca.gov.in'],
  login: {
    url: 'https://www.mca.gov.in/content/mca/global/en/foportal/fologin.html',
    // User ID: accepts CIN/LLPIN/FCRN for companies or email for other users.
    // NOTE: input[type="text"] or form-based fallbacks are BANNED here.
    // The MCA header contains a search bar form that appears before the login
    // form in the DOM, so generic fallbacks will match the search bar.
    usernameSelector: [
      'input[name="userID" i]',    // exact match from DOM (case-insensitive)
      'input[name="userId" i]',
      'input[name="loginid" i]',
      '.userID input',             // wrapper class from DOM
      '.user-id-input input',      // wrapper class from DOM
    ].join(', '),
    passwordSelector: [
      'input[type="password"]',
      'input[name="password"]',
      'input[id="password"]',
    ].join(', '),
    // MCA asks for CAPTCHA in a popup only AFTER Login is clicked, so we click it.
    // name is stable; the id contains an AEM-generated panel number that can change.
    submitSelector: 'button[name="loginBtn"]',
  },
  manualStepMessage: 'WithUs Vault: Credentials filled. Please enter the CAPTCHA and click Submit.',
  capabilityRestrictions: {
    'mca.master_data': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/master-data.html"])'] },
    'mca.llp_efiling': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/llp-e-filling.html"])'] },
    'mca.fo_services': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/fo-llp-services.html"])'] },
    'mca.dsc_services': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/dsc-services-v3.html"])'] },
    'mca.company_efiling': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/e-filing.html"])'] },
    'mca.complaints': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/complaints.html"])'] },
    'mca.document_related_services': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/document-related-services.html"])'] },
    'mca.payment_services': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/fee-and-payment-services.html"])'] },
    'mca.id_databank': { hideElementsCSS: ['li.level-1:has(> a[href$="/mca/id-databank-services.html"])'] },
  },
});

/**
 * GST Portal — Partial Support
 *
 * Authentication flow:
 *   Username (GSTIN) Ã¢â€ â€™ Password Ã¢â€ â€™ CAPTCHA (manual) Ã¢â€ â€™ 2FA OTP (manual, mobile)
 *
 * What we automate:
 *   Ã¢Å“â€¦ Fill username (GSTIN or registered user ID)
 *   Ã¢Å“â€¦ Fill password
 *   Ã¢ÂÂ¸  Pause Ã¢â‚¬â€ toast asks user to complete CAPTCHA + OTP
 *   Ã¢Å“â€¹  User solves CAPTCHA and enters OTP manually
 *
 * CAPTCHA: alphanumeric visual CAPTCHA Ã¢â‚¬â€ intentionally not automated.
 * 2FA OTP: mandatory since April 2023, sent to mobile Ã¢â‚¬â€ outside Gmail pipeline.
 *
 * Selector notes (confirmed from portal DOM at services.gst.gov.in/services/login):
 *   Username: <input name="user_name" id="user_name" type="text">
 *   Password: <input name="user_pass" id="user_pass" type="password">
 *   CAPTCHA:  another input[type="text"] Ã¢â‚¬â€ must NOT match username selector
 *   Ã¢â€ â€™ input[type="text"] intentionally excluded from usernameSelector
 */
platformRegistry.register({
  id: 'GST',
  name: 'GST Portal',
  domains: ['gst.gov.in', 'services.gst.gov.in'],
  login: {
    url: 'https://services.gst.gov.in/services/login',
    // Specific name/id selectors only Ã¢â‚¬â€ intentionally exclude input[type="text"]
    // to prevent matching the CAPTCHA field which is also type=text on this page.
    usernameSelector: [
      '#user_name',
      'input[name="user_name"]',
      'input[id="user_name"]',
      'input[name="username"]',
      'input[id="username"]',
    ].join(', '),
    passwordSelector: [
      '#user_pass',                // Exact ID match based on DOM snippet
      'input[name="user_pass"]',   // GST-specific: confirmed from portal DOM
      'input[id="user_pass"]',
      'input[type="password"]',    // standard fallback
      'input[name="password"]',
    ].join(', '),
    // No submitSelector — manualStepMessage prevents auto-submit
  },
  capabilityRestrictions: {
    'gst.registration': {
      hideElementsCSS: ['a[href*="/services/auth/quicklinks/registration"]'],
    },
    'gst.ledgers': {
      hideElementsCSS: ['a[href*="/services/auth/quicklinks/ledgers"]'],
    },
    'gst.returns': {
      hideElementsCSS: ['a[href*="/services/auth/quicklinks/returns"]'],
    },
    'gst.payments': {
      hideElementsCSS: ['a[href*="/services/auth/quicklinks/payments"]'],
    },
    'gst.refunds': {
      hideElementsCSS: ['a[href*="/services/auth/quicklinks/refunds"]'],
    },
  },
  manualStepMessage: 'Credentials filled. Please complete the CAPTCHA and OTP verification to continue.',
});

/**
 * Udyam Portal Ã¢â‚¬â€  Partial Support
 *
 * Authentication flow:
 *   Udyam Registration Number Ã¢â€ â€™ Mobile Number Ã¢â€ â€™ "Validate & Generate OTP" Ã¢â€ â€™ SMS OTP Ã¢â€ â€™ Login
 *
 * This is NOT a username + password flow. It is OTP-based with no password field.
 *
 * What we automate:
 *   Ã¢Å“â€¦ Fill Udyam Registration Number (19-digit, e.g. UDYAM-MH-10-0000001)
 *   Ã¢ÂÂ¸  Pause Ã¢â‚¬â€ toast instructs user to fill mobile number and request OTP
 *   Ã¢Å“â€¹  User enters mobile number, clicks "Validate & Generate OTP", enters SMS OTP
 *
 * Why we don't fill the mobile number:
 *   - Architecture Preservation Directive: do not use passwordSelector for non-password fields
 *   - Mobile number is easy to type; Registration Number (19 chars) is the hard credential
 *   - SMS OTP infrastructure is outside our Gmail OTP pipeline
 *
 * Vault credential format:
 *   Store the Udyam Registration Number as the sole credential.
 *   Example: "UDYAM-MH-10-0000001"
 */
platformRegistry.register({
  id: 'UDYAM',
  name: 'Udyam Portal',
  domains: ['udyamregistration.gov.in'],
  login: {
    url: 'https://udyamregistration.gov.in',
    usernameSelector: [
      'input[name="udyam_no"]',
      'input[id="udyam_no"]',
      'input[name="Udyam_No"]',
      'input[name="udyamNo"]',
      'input[placeholder*="Udyam" i]',
      'input[placeholder*="Registration Number" i]',
      'input[maxlength="19"]',   // Registration numbers are exactly 19 chars
    ].join(', '),
    // No passwordSelector — mobile number is NOT represented here.
    // Architecture Preservation Directive: do not overload passwordSelector semantics.
  },
  manualStepMessage: 'Udyam Registration Number filled. Please enter your mobile number and click "Validate & Generate OTP" to receive your OTP.',
  capabilityRestrictions: {
    'udyam.cancellation': {
      hideElementsCSS: ['a[href="Udyam_Cancellation.aspx"]'],
    },
    'udyam.print_certificate': {
      hideElementsCSS: ['#ctl00_ContentPlaceHolder1_btnPrintC'],
    },
    'udyam.edit_details': {
      hideElementsCSS: ['#ctl00_ContentPlaceHolder1_btnEdit'],
    },
  },
});

/**
 * Gmail — Extension-Based Credential Delegation
 *
 * Delegation model (identical to GoDaddy):
 *   Admin stores company Gmail credentials in a WITHUS Vault secret.
 *   Member receives a Delegated Session tied to that vault secret.
 *   Extension detects mail.google.com / accounts.google.com and autofills
 *   the stored credentials. The password is never exposed to the member.
 *
 * IMPORTANT — Architecture Separation:
 *   This registration is ONLY for vault-credential-based delegation sessions.
 *   It has zero overlap with GmailAdapter (gmail.adapter.ts) and GmailOtpService
 *   (gmail-otp.service.ts), which handle OAuth token management and OTP extraction
 *   for the grantor's inbox. Those systems are completely untouched.
 *
 * Domain note:
 *   accounts.google.com is registered here (before Google Ads in the registry)
 *   because Gmail login-phase autofill requires it. Google Ads uses accounts.google.com
 *   only as a passthrough redirect and already uses manualStepMessage for manual completion.
 *
 * Known limitation — Google 2-Step Verification:
 *   Google's login may present a 2-Step Verification challenge after email+password fill,
 *   especially on first login from a new browser or device. This is Google's security policy
 *   and MUST NOT be bypassed. The member completes 2FA manually on first login.
 *   Subsequent logins on the same device are typically session-remembered by Google.
 *   This limitation is identical to Google Ads and is accepted by the client.
 *
 * Selector notes (confirmed from accounts.google.com DOM):
 *   Email:    input#identifierId — stable Google-assigned ID, consistent across years.
 *   Password: input[name="Passwd"] — Google-specific name attribute; type=password fallback.
 *   Submit:   Google uses div wrappers around buttons for both steps — target inner button.
 */
platformRegistry.register({
  id: 'GMAIL',
  name: 'Gmail',
  domains: ['mail.google.com', 'accounts.google.com'],
  login: {
    url: 'https://mail.google.com',
    usernameSelector: 'input#identifierId, input[name="identifier"], input[type="email"]',
    passwordSelector: 'input[name="Passwd"], input[name="password"], input[type="password"]',
    submitSelector: 'div#identifierNext button, div#passwordNext button, button[type="submit"]',
  },
  // Only hide the "Show password" row — never hide the actual password input.
  // Hiding input[type="password"] creates a black box (display:none kills the bullets).
  // Hiding div:has(> input[type="password"]) accidentally matches on page 1 too because
  // Google pre-renders a hidden password field in the DOM on the email step.
  //
  // Show password selectors confirmed from live DOM:
  //   div[jsname="wQNmvb"] — the entire "Show password" checkbox row (new Google UI)
  //   button[jsname="M1Kmfa"] — legacy eye-icon button (fallback for older Google UI)
  hideElementsCSS: [
    'div[jsname="wQNmvb"]',        // "Show password" checkbox row — new Google UI
    'button[jsname="M1Kmfa"]',     // "Show password" eye icon — legacy Google UI fallback
  ],
  // No manualStepMessage for Gmail.
  // Email and password are on two separate Google-hosted pages (hard navigations).
  // The content script auto-fills and auto-submits each step in sequence:
  //   Page 1 (identifier): fill email → click div#identifierNext button
  //   Page 2 (challenge):  fill password → click div#passwordNext button
  // If Google then shows 2-Step Verification, the user completes it manually.
  // Adding manualStepMessage would block auto-submit on BOTH steps, leaving the
  // member stuck with a filled-but-unsubmitted form — worse UX than letting it flow.
  capabilityRestrictions: {
    'gmail.compose': {
      // Gmail Compose button — [gh="cm"] is the most stable attribute, but we also include 
      // class names and wrapper selectors to ensure the button and its container are fully hidden.
      hideElementsCSS: ['div[gh="cm"]', '.T-I-KE', 'div[jscontroller="eIu7Db"]', 'div:has(> div[gh="cm"])'],
    },
    'gmail.inbox': {
      hideElementsCSS: ['a[href*="#inbox"]', 'div.aim:has(a[href*="#inbox"])'],
    },
    'gmail.starred': {
      hideElementsCSS: ['a[href*="#starred"]', 'div.aim:has(a[href*="#starred"])'],
    },
    'gmail.snoozed': {
      hideElementsCSS: ['a[href*="#snoozed"]', 'div.aim:has(a[href*="#snoozed"])'],
    },
    'gmail.sent': {
      // Gmail sidebar Sent folder link.
      hideElementsCSS: ['a[href*="#sent"]', 'div.aim[data-tooltip*="Sent" i]', 'div.aim:has(a[href*="#sent"])'],
    },
    'gmail.drafts': {
      hideElementsCSS: ['a[href*="#drafts"]', 'div.aim:has(a[href*="#drafts"])'],
    },
    'gmail.purchases': {
      hideElementsCSS: ['a[href*="#category/purchases"]', 'div.aim:has(a[href*="#category/purchases"])'],
    },
    'gmail.important': {
      hideElementsCSS: ['a[href*="#imp"]', 'div.aim:has(a[href*="#imp"])'],
    },
    'gmail.scheduled': {
      hideElementsCSS: ['a[href*="#scheduled"]', 'div.aim:has(a[href*="#scheduled"])'],
    },
    'gmail.all_mail': {
      hideElementsCSS: ['a[href*="#all"]', 'div.aim:has(a[href*="#all"])'],
    },
    'gmail.spam': {
      hideElementsCSS: ['a[href*="#spam"]', 'div.aim:has(a[href*="#spam"])'],
    },
    'gmail.trash': {
      // Gmail sidebar Trash/Bin folder link.
      hideElementsCSS: ['a[href*="#trash"]', 'div.aim[data-tooltip*="Trash" i]', 'div.aim[data-tooltip*="Bin" i]', 'div.aim:has(a[href*="#trash"])'],
    },
    'gmail.labels': {
      // Label and subscription management menu in Gmail sidebar.
      hideElementsCSS: ['a[href*="#settings/labels"]', 'a[href*="#subscriptions"]', 'div.aim:has(a[href*="#settings/labels"])', 'div.aim:has(a[href*="#subscriptions"])'],
    },
    'gmail.settings': {
      // Gmail settings gear icon (top-right of inbox).
      hideElementsCSS: ['div[data-tooltip*="Settings" i].FH', 'div[aria-label*="Settings" i].FH'],
    },
    'gmail.contacts': {
      // Google Contacts link in Gmail's apps/sidebar.
      hideElementsCSS: ['a[href*="contacts.google.com"]'],
    },
  },
});

/**
 * Google Ads — Partial Support
 *
 * Authentication flow:
 *   Google accounts use a two-step flow (email -> password) and often enforce passkeys,
 *   risk engine prompts, and account choosers.
 *
 * What we automate:
 *   ✅ Fill email field on the initial login screen.
 *   ⏸  Pause — instruct user to complete remaining steps (password/passkey/etc) manually.
 */
platformRegistry.register({
  id: 'GOOGLE_ADS',
  name: 'Google Ads',
  domains: ['ads.google.com', 'accounts.google.com'],
  login: {
    url: 'https://ads.google.com/',
    usernameSelector: 'input[type="email"], input[name="identifier"], input#identifierId',
    // Deliberately omitting passwordSelector to respect the frozen architecture
    // and prevent breaking on Google's two-step flow and passkey mandates.
  },
  manualStepMessage: 'Email filled. Google requires manual sign-in due to passkey / 2FA / account chooser. Click "Next" and continue manually.',
});

/**
 * Income Tax e-Filing Portal — Partial Support (Government of India)
 *
 * Authentication flow:
 *   PAN / Aadhaar / Other User ID → "Continue" → Manual step (Password / Aadhaar OTP)
 *
 * What we automate:
 *   ✅ Fill PAN/Aadhaar/User ID in the identifier field
 *   ⏸  Pause: Show toast instructing user to click Continue and complete authentication manually
 */
platformRegistry.register({
  id: 'INCOMETAX',
  name: 'Income Tax Portal',
  domains: ['incometax.gov.in', 'eportal.incometax.gov.in'],
  login: {
    url: 'https://eportal.incometax.gov.in/iec/foservices/#/login',
    loginUrlPattern: '#/login',
    usernameSelector: [
      '#panAdhaarUserId',
      'input#panAdhaarUserId',
      'input[name="panAdhaarUserId"]',
      'input[placeholder*="PAN/ Aadhaar" i]',
      'input[placeholder*="User ID" i]',
    ].join(', '),
    passwordSelector: [
      '#loginPasswordField',
      'input#loginPasswordField',
      'input[name="loginPasswordField"]',
    ].join(', '),
    submitSelector: 'button.large-button-primary, button.large-buttonprimary, button.primary-button, button[type="submit"]',
    confirmationCheckboxSelector: 'mat-checkbox input[type="checkbox"], mat-checkbox',
    skipAutoSubmit: true,
  },
  hideElementsCSS: [
    '.mat-mdc-form-field-icon-suffix button',
    'button[aria-label*="password" i]',
    'button[aria-label*="visibility" i]',
  ],
  capabilityRestrictions: {
    'incometax.efile': {
      hideElementsCSS: [
        '[id="e-File"]',
        'a[id="e-File"]',
        '#e-File',
        '[name="e-File" i]',
        'button[name*="e-File" i]',
        'a[href*="fileIncomeTaxReturn" i]',
        'a[href*="/efile" i]',
        'li:has(> [id="e-File"])',
        'li:has(> a[id="e-File"])',
      ],
    },
    'incometax.authorised_partners': {
      hideElementsCSS: [
        '[id="Authorised Partners"]',
        'a[id="Authorised Partners"]',
        '[id*="Authorised" i]',
        '[name*="Authorised" i]',
        'button[name*="Authorised" i]',
        'a[href*="authorised-partner" i]',
        'li:has(> [id="Authorised Partners"])',
        'li:has(> [id*="Authorised" i])',
      ],
    },
    'incometax.services': {
      hideElementsCSS: [
        '[id="Services"]',
        '#Services',
        'a[id="Services"]',
        '[name="Services" i]',
        '[name*="Services" i]',
        'button[name*="Services" i]',
        'a[href*="/services" i]',
        'li:has(> [id="Services"])',
        'li:has(> a[id="Services"])',
      ],
    },
    'incometax.ais': {
      hideElementsCSS: [
        '[id="AIS"]',
        '#AIS',
        'a[id="AIS"]',
        '[name="AIS" i]',
        'a[name="AIS" i]',
        'button[name="AIS" i]',
        'a[href*="ais" i]',
        'li:has(> [id="AIS"])',
        'li:has(> a[id="AIS"])',
      ],
    },
    'incometax.pending_actions': {
      hideElementsCSS: [
        '[id="Pending Actions"]',
        'a[id="Pending Actions"]',
        '[id*="Pending" i]',
        '[name*="Pending Actions" i]',
        'button[name*="Pending" i]',
        'a[href*="pending" i]',
        'li:has(> [id="Pending Actions"])',
        'li:has(> [id*="Pending" i])',
      ],
    },
    'incometax.grievances': {
      hideElementsCSS: [
        '[id="Grievances"]',
        '#Grievances',
        'a[id="Grievances"]',
        '[name="Grievances" i]',
        '[name*="Grievances" i]',
        'button[name*="Grievances" i]',
        'a[href*="grievance" i]',
        'li:has(> [id="Grievances"])',
        'li:has(> a[id="Grievances"])',
      ],
    },
    'incometax.help': {
      hideElementsCSS: [
        '[id="Help"]',
        '#Help',
        'a[id="Help"]',
        '[name="Help" i]',
        'a[name="Help" i]',
        'button[name*="Help" i]',
        'a[href*="/help" i]',
        '[id="navBar- 6"]',
        '[id*="navBar- 6"]',
        '[id="navBar- 7"]',
        '[id*="navBar- 7"]',
        'li#main-menu-link-content58936a37-0c06-47c6-b3e1-a8066ceb875b',
        'a[href*="/help"]',
        'li:has(> [id="Help"])',
        'li:has(> a[id="Help"])',
      ],
    },
    'incometax.individual_huf': {
      hideElementsCSS: [
        '[id="e-File"]',
        'a[id="e-File"]',
        '#e-File',
        '[name*="Individual" i]',
        'button[name*="Individual" i]',
        'a[href*="individual" i]',
        'a[href*="/tax-payer/individual" i]',
        '[name*="e-File" i]',
        'button[name*="e-File" i]',
        'a[href*="fileIncomeTaxReturn" i]',
        'a[href*="/efile" i]',
        '[id="navBar- 1"]',
        '[id*="navBar- 1"]',
        'li#main-menu-link-contentdff00481-de9a-4454-bcb4-af07db0c91d9',
        'li:has(> a[href*="individual"])',
        'li:has(> [id="e-File"])',
        'li:has(> a[id="e-File"])',
      ],
    },
    'incometax.company': {
      hideElementsCSS: [
        '[id="Authorised Partners"]',
        'a[id="Authorised Partners"]',
        '[id*="Authorised" i]',
        '[name="Company" i]',
        'button[name="Company" i]',
        '[name*="Company" i]:not([name*="Non-Company" i])',
        'a[href*="company" i]:not([href*="non-company" i])',
        '[name*="Authorised" i]',
        'button[name*="Authorised" i]',
        '[id="navBar- 2"]',
        '[id*="navBar- 2"]',
        'li#main-menu-link-contente4f61e62-3f3d-4fb4-af4b-39b2a7e7f049',
        'li:has(> a[href*="company"])',
        'li:has(> [id="Authorised Partners"])',
      ],
    },
    'incometax.non_company': {
      hideElementsCSS: [
        '[id="Pending Actions"]',
        'a[id="Pending Actions"]',
        '[id*="Pending" i]',
        '[name*="Non-Company" i]',
        'button[name*="Non-Company" i]',
        'a[href*="non-company" i]',
        '[name*="Pending Actions" i]',
        'button[name*="Pending Actions" i]',
        '#Pending\\ Actions',
        '[id="Pending Actions"]',
        '[id="navBar- 3"]',
        '[id*="navBar- 3"]',
        '[id="navBar- 5"]',
        '[id*="navBar- 5"]',
        'li#main-menu-link-content686055ee-7e73-4a80-9fd0-b84d8f9c61e1',
        'li:has(> a[href*="non-company"])',
        'li:has(> [id="Pending Actions"])',
      ],
    },
    'incometax.tax_professionals': {
      hideElementsCSS: [
        '[id="Services"]',
        '#Services',
        'a[id="Services"]',
        '[name*="Tax Professional" i]',
        'button[name*="Tax Professional" i]',
        'a[href*="tax-professional" i]',
        'a[href*="/ca/" i]',
        '[name*="Services" i]',
        'button[name*="Services" i]',
        '[id="navBar- 3"]',
        '[id*="navBar- 3"]',
        '[id="navBar- 4"]',
        '[id*="navBar- 4"]',
        'li#main-menu-link-content5a66f6c5-fe40-4870-8e29-fb492d6a725e',
        'li:has(> a[href*="tax-professional"])',
        'li:has(> a[href*="/ca/"])',
        'li:has(> [id="Services"])',
      ],
    },
    'incometax.downloads': {
      hideElementsCSS: [
        '[id="AIS"]',
        '#AIS',
        'a[id="AIS"]',
        '[name="AIS" i]',
        'a[name="AIS" i]',
        '[name*="Downloads" i]',
        'button[name*="Downloads" i]',
        'a[href*="/downloads" i]',
        'button[name="AIS" i]',
        '[id="navBar- 4"]',
        '[id*="navBar- 4"]',
        '[id="navBar- 5"]',
        '[id*="navBar- 5"]',
        'li#main-menu-link-content7b4e468a-3402-4016-b566-dce3b57caebf',
        'a[href*="/downloads"]',
        'li:has(> [id="AIS"])',
      ],
    },
  },
});
