// Run: node --test scripts/test-site-analytics.mjs
// Checks how a visit is credited to a channel before sign-up and transfer-request events
// are sent to Vercel Web Analytics. Pure functions only: no network, no browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, test } from 'node:test';
import ts from 'typescript';

const projectRoot = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, projectRoot), 'utf8');
const compiled = { exports: {} };
const js = ts.transpileModule(read('lib/analytics/attribution.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInThisContext(`(function(module,exports){${js}\n})`, {
  filename: fileURLToPath(new URL('lib/analytics/attribution.ts', projectRoot)),
})(compiled, compiled.exports);
const a = compiled.exports;

describe('sourceFromReferrer', () => {
  const cases = [
    ['https://www.google.com/', 'google'],
    ['https://www.google.com.au/', 'google'],
    ['https://gemini.google.com/', 'ai'],
    ['https://chatgpt.com/', 'ai'],
    ['https://www.bing.com/', 'bing'],
    ['https://l.instagram.com/', 'instagram'],
    ['android-app://com.instagram.android/', 'instagram'],
    ['https://m.facebook.com/', 'facebook'],
    ['https://t.me/', 'telegram'],
    ['android-app://org.telegram.messenger/', 'telegram'],
    ['https://l.wl.co/', 'whatsapp'],
    ['android-app://com.google.android.gm/', 'email'],
    ['https://someblog.example/', 'referral'],
  ];
  for (const [referrer, expected] of cases) {
    test(`${referrer} -> ${expected}`, () => assert.equal(a.sourceFromReferrer(referrer), expected));
  }

  test('the site itself and sign-in pages are not sources', () => {
    for (const referrer of ['https://www.zarman.com.au/fa', 'https://zarman.com.au/', 'https://zarman-website.vercel.app/',
      'https://accounts.google.com/', 'https://abc.supabase.co/auth/v1/callback', '', null, 'not a url']) {
      assert.equal(a.sourceFromReferrer(referrer), null, String(referrer));
    }
  });
});

describe('attributionFromVisit', () => {
  test('utm_source wins over the referrer and is cleaned', () => {
    assert.deepEqual({ ...a.attributionFromVisit('?utm_source=Telegram&utm_campaign=Fee 2027', 'https://www.google.com/') },
      { source: 'telegram', campaign: 'fee_2027' });
  });
  test('utm_medium stands in for a missing campaign', () => {
    assert.deepEqual({ ...a.attributionFromVisit('?utm_source=instagram&utm_medium=bio', '') }, { source: 'instagram', campaign: 'bio' });
  });
  test('a direct or internal visit returns null so the stored source stays', () => {
    assert.equal(a.attributionFromVisit('', ''), null);
    assert.equal(a.attributionFromVisit('?next=/fa/dashboard', 'https://www.zarman.com.au/fa/login'), null);
  });
});

describe('cookie value', () => {
  test('round-trips and rejects junk', () => {
    assert.equal(a.serializeAttribution({ source: 'telegram', campaign: 'fee_2027' }), 'telegram|fee_2027');
    assert.deepEqual({ ...a.parseAttribution('telegram|fee_2027') }, { source: 'telegram', campaign: 'fee_2027' });
    assert.deepEqual({ ...a.parseAttribution('google') }, { source: 'google', campaign: null });
    assert.equal(a.parseAttribution(''), null);
    assert.equal(a.parseAttribution('|x'), null);
  });
  test('readCookie finds one cookie among many', () => {
    assert.equal(a.readCookie('a=1; zx_src=instagram%7Cbio; b=2', 'zx_src'), 'instagram|bio');
    assert.equal(a.readCookie('a=1', 'zx_src'), null);
  });
  test('labels are short and safe', () => {
    assert.equal(a.cleanLabel('  <script>alert(1)</script> '), 'script_alert_1_script');
    assert.equal(a.cleanLabel('x'.repeat(80)).length, 40);
    assert.equal(a.cleanLabel('***'), null);
  });
});

describe('contact links and pages', () => {
  test('WhatsApp and Telegram support links count, the notification bot link does not', () => {
    assert.equal(a.contactChannel('https://wa.me/61497851631?text=hi'), 'whatsapp');
    assert.equal(a.contactChannel('https://api.whatsapp.com/send?phone=1'), 'whatsapp');
    assert.equal(a.contactChannel('https://t.me/zarman_ex'), 'telegram');
    assert.equal(a.contactChannel('https://t.me/ZarmanBot?start=abc'), null);
    assert.equal(a.contactChannel('/fa/register'), null);
  });
  test('request ids are folded out of page paths', () => {
    assert.equal(a.pageGroup('/fa/dashboard/requests/4b4dfd4b-b18e-497b-b0b7-91beb0fc43dd'), '/fa/dashboard/requests/:id');
  });
});

describe('isFreshSignup', () => {
  const now = Date.parse('2026-12-23T02:00:00Z');
  test('an account made minutes ago is new, an old one is not', () => {
    assert.equal(a.isFreshSignup('2026-12-23T01:58:00Z', now), true);
    assert.equal(a.isFreshSignup('2026-12-23T01:40:00Z', now), false);
    assert.equal(a.isFreshSignup('2026-06-01T00:00:00Z', now), false);
    assert.equal(a.isFreshSignup(null, now), false);
  });
});
