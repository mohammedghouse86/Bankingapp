/*
 * Browser test of the whole app, signing in and out through a real Keycloak.
 *
 * Needs: Keycloak with keycloak/kestrel-realm.json on :8080, the API on :4000
 * (OIDC_* set, see backend/.env.example) and the web app on :5173.
 */
import { chromium } from 'playwright-core';

const WEB = process.env.WEB_URL || 'http://localhost:5173/';
const API = process.env.API_URL || 'http://localhost:4000';
const USERS = {
  super_admin: ['admin@kestrelbank.test', 'Admin@Kestrel2026!'],
  manager: ['manager.downtown@kestrelbank.test', 'Manager@Kestrel1!'],
  teller: ['teller1.downtown@kestrelbank.test', 'Teller@Kestrel1!'],
  customer: ['samir.thompson1@example.com', 'Customer@Kestrel1!'],
};
const failures = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) failures.push(what); };

/** Waits until nothing on the page is loading (network-idle never fires with in-page document frames). */
const settle = (page) => page.waitForFunction(() => !document.querySelector('.loading-block, .skeleton'), null, { timeout: 15000 }).then(() => page.waitForTimeout(250));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const calls = new Set();
let total = 0;

async function keycloakLogin(page, [email, password]) {
  await page.getByRole('button', { name: 'Sign in with Keycloak SSO' }).click();
  await page.waitForSelector('#password');
  await page.fill('#username', email);
  await page.fill('#password', password);
  await page.click('#kc-login');
}

for (const [role, user] of Object.entries(USERS)) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push(`${role}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) failures.push(`${role} console: ${m.text()}`); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin !== API || r.request().method() === 'OPTIONS') return;
    total += 1;
    calls.add(`${r.request().method()} ${u.pathname.replace(/\/\d+/g, '/:id')}`);
    if (r.status() >= 400) failures.push(`${role}: ${r.status()} ${u.pathname}`);
  });
  const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${role}-${name}.png`, fullPage: true }); };
  const open = async (label) => { await page.locator('.sidebar').getByRole('link', { name: label }).click(); await settle(page); };

  await page.goto(WEB);
  await keycloakLogin(page, user);
  await page.waitForSelector('.sidebar');
  await settle(page);
  await page.frameLocator('iframe[title=Dashboard]').locator('.card').first().waitFor();
  ok(await page.frameLocator('iframe[title=Dashboard]').locator('.card').count() >= 5, `${role}: dashboard rendered by the server`);
  await shot('dashboard');
  await page.reload();
  await page.waitForSelector('.sidebar');
  ok(true, `${role}: still signed in after reload`);

  if (role !== 'customer') {
    await open('Customers');
    await page.locator('tr.clickable').first().click();
    await page.waitForSelector('text=Date of birth');
    await settle(page);
    ok(await page.locator('h1').innerText() !== '', `${role}: customer page`);
    await shot('customer');
    await open('Accounts');
    await page.locator('tr.clickable').first().click();
  } else {
    await open('Transfer money');
    await page.selectOption('#tr-from', { index: 1 });
    await page.selectOption('#tr-to', { index: 1 });
    await page.fill('#tr-amount', '5.25');
    await page.click('form button[type=submit]');
    await page.click('.modal button[type=submit]');
    await page.waitForSelector('text=Transfer complete');
    ok(true, 'customer: transfer');
    await page.click('text=View receipt');
    ok((await page.frameLocator('iframe').locator('.receipt').innerText()).includes('$5.25'), 'customer: receipt of the transfer');
    await shot('receipt');
    await open('My accounts');
    await page.locator('.acct-card').first().click();
  }
  await page.getByRole('tab', { name: 'Statement' }).click();
  ok((await page.frameLocator('iframe').locator('h1').innerText()) === 'Account statement', `${role}: statement`);
  await settle(page);
  await shot('statement');
  await open('Transactions');
  await page.locator('tr.clickable').first().click();
  await page.frameLocator('iframe').locator('.receipt').waitFor();
  ok(true, `${role}: receipt`);

  // Sign out: the token dies at once and Keycloak asks for the password again.
  const token = await page.evaluate(() => JSON.parse(sessionStorage.getItem('kestrel.session')).accessToken);
  await page.click('.user-chip');
  await page.click('text=Sign out');
  await page.waitForSelector('text=Sign in with Keycloak SSO');
  ok(await page.evaluate(() => sessionStorage.getItem('kestrel.session')) === null, `${role}: session cleared`);
  ok(await page.evaluate(() => localStorage.getItem('kestrel.sso.fresh')) === null, `${role}: Keycloak session ended by the API`);
  const old = await fetch(`${API}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  ok(old.status === 401, `${role}: old token refused after sign-out`);
  const next = USERS[role === 'customer' ? 'teller' : 'customer'];
  await keycloakLogin(page, next);
  await page.waitForSelector('.sidebar');
  await page.click('.user-chip');
  ok((await page.locator('.dropdown-menu').innerText()).includes(next[0]), `${role}: a different user can sign in after sign-out`);
  await ctx.close();
}
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(WEB);
  await keycloakLogin(page, ['nobody@example.com', 'Customer@Kestrel1!']);
  await page.waitForSelector('.alert');
  ok((await page.locator('.alert').innerText()).includes('No Kestrel Bank account'), 'unknown user refused');
}
await browser.close();
console.log([...calls].sort().join('\n'));
console.log(`\n${calls.size} different endpoints called in ${total} requests; ${checks - failures.length}/${checks} checks passed`);
failures.forEach((f) => console.log(`FAIL ${f}`));
process.exit(failures.length ? 1 : 0);
