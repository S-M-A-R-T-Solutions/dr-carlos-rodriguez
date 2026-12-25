import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

// Run npm run build, then node --test tests/theme-preference.test.mjs.
// Exercise the two inline scripts emitted to the actual page, in document order.
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
const bootstrap = scripts.find((script) => script.includes('const storageKey = "clinic-theme"'));
const header = scripts.find((script) => script.includes('const themeButton = document.querySelector'));
assert.ok(bootstrap && header);
assert.ok(scripts.indexOf(bootstrap) < scripts.indexOf(header));

function setup({ dark = false, saved = null, denyRead = false, denyWrite = false } = {}) {
  const document = new EventTarget();
  const classes = new Set(['other-class']);
  const button = new EventTarget();
  const attributes = new Map();
  const preference = Object.assign(new EventTarget(), { matches: dark });
  const writes = [];
  document.documentElement = {
    dataset: {},
    classList: { remove: (...values) => values.forEach((value) => classes.delete(value)), add: (value) => classes.add(value) },
  };
  button.setAttribute = (name, value) => attributes.set(name, value);
  const meta = { setAttribute: (name, value) => attributes.set('meta:' + name, value) };
  document.querySelector = (selector) => selector === '[data-theme-toggle]' ? button : meta;
  const localStorage = {
    getItem() {
      if (denyRead) throw new Error('storage blocked');
      return saved;
    },
    setItem(key, value) {
      if (denyWrite) throw new Error('storage blocked');
      assert.equal(key, 'clinic-theme');
      writes.push(value);
      saved = value;
    },
  };
  const window = { matchMedia: () => preference };
  const sandbox = { window, document, localStorage, Event };
  runInNewContext(bootstrap, sandbox);
  runInNewContext(header, sandbox);
  return {
    writes,
    stored: () => saved,
    click: () => button.dispatchEvent(new Event('click')),
    system: (matches) => {
      preference.matches = matches;
      preference.dispatchEvent(new Event('change'));
    },
    expect(theme) {
      const isDark = theme === 'dark';
      assert.equal(document.documentElement.dataset.theme, theme);
      assert.equal(window.__getPreferredTheme(), theme);
      assert.deepEqual([...classes], ['other-class', theme]);
      assert.equal(attributes.get('meta:content'), isDark ? '#09151c' : '#f6f9fa');
      assert.equal(attributes.get('aria-label'), isDark ? 'Switch to light mode' : 'Switch to dark mode');
    },
  };
}

for (const dark of [true, false]) {
  test(`first visit follows the system (${dark ? 'dark' : 'light'}) without saving it`, () => {
    const page = setup({ dark });
    page.expect(dark ? 'dark' : 'light');
    page.system(!dark);
    page.expect(dark ? 'light' : 'dark');
    page.system(dark);
    page.expect(dark ? 'dark' : 'light');
    assert.deepEqual(page.writes, []);
  });
}

test('explicit selection wins over later system changes and survives reload', () => {
  const page = setup({ dark: true });
  page.click();
  page.expect('light');
  page.system(false);
  page.system(true);
  page.expect('light');
  const reloaded = setup({ dark: true, saved: page.stored() });
  reloaded.expect('light');
  reloaded.click();
  reloaded.expect('dark');
  assert.deepEqual(reloaded.writes, ['dark']);
});

test('unrecognized saved preference falls back to the system', () => {
  const page = setup({ dark: true, saved: 'invalid' });
  page.expect('dark');
  page.system(false);
  page.expect('light');
  assert.deepEqual(page.writes, []);
});

test('blocked storage reads and writes still support system and manual changes', () => {
  const page = setup({ dark: true, denyRead: true, denyWrite: true });
  page.expect('dark');
  page.system(false);
  page.expect('light');
  page.click();
  page.expect('dark');
  page.system(true);
  page.system(false);
  page.expect('dark');
  page.click();
  page.expect('light');
});

test('a write-only failure preserves the manual choice for the page', () => {
  const page = setup({ dark: false, denyWrite: true });
  page.click();
  page.expect('dark');
  page.system(true);
  page.system(false);
  page.expect('dark');
});
