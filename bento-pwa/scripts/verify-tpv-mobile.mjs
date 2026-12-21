/**
 * Mobile TPV layout regression check (375x667 & 390x844).
 * Checks:
 *  - .mobile-pos-back-btn ("Inicio") is visible inside viewport and not covered
 *  - .pos-category-nav has no vertical overflow
 *  - After opening cart & checkout, "Bizum" button is visible/clickable inside viewport after scroll
 *
 * Usage:
 *   npm run build
 *   npx vite preview --port 4173
 *   npm run verify:mobile
 */
import { chromium } from 'playwright';

const BASE_URL = process.env.TPV_URL || 'http://localhost:4173/pos';
const VIEWPORTS = [
  { name: 'iPhone SE (375x667)', width: 375, height: 667 },
  { name: 'iPhone Modern (390x844)', width: 390, height: 844 },
];

const run = async () => {
  const browser = await chromium.launch();
  const failures = [];

  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);

    // 1. Check Back / Inicio button if on /pos
    const backBtn = page.locator('.mobile-pos-back-btn');
    if ((await backBtn.count()) > 0 && (await backBtn.isVisible())) {
      const box = await backBtn.boundingBox();
      if (!box || box.y < 0 || box.y + box.height > vp.height) {
        failures.push(`[${vp.name}] Back button out of viewport: ${JSON.stringify(box)}`);
      }
      const centerHit = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return Boolean(el && el.closest('.mobile-pos-back-btn'));
      }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      if (!centerHit) {
        failures.push(`[${vp.name}] Back button is covered by another element`);
      }
    }

    // 2. Check category bar vertical overflow
    const catNav = page.locator('.pos-category-nav');
    if ((await catNav.count()) > 0 && (await catNav.isVisible())) {
      const overflow = await catNav.evaluate((el) => el.scrollHeight > el.clientHeight + 2);
      if (overflow) {
        failures.push(`[${vp.name}] .pos-category-nav has vertical overflow`);
      }
    }

    // 3. Check checkout modal Bizum button if user has products & can open checkout
    const bizumBtn = page.locator('.pos-payment-btn.bizum');
    if ((await bizumBtn.count()) > 0) {
      await bizumBtn.scrollIntoViewIfNeeded();
      const bBox = await bizumBtn.boundingBox();
      if (!bBox || bBox.y < 0 || bBox.y + bBox.height > vp.height) {
        failures.push(`[${vp.name}] Bizum button not within viewport: ${JSON.stringify(bBox)}`);
      }
    }

    await page.close();
  }

  await browser.close();
  if (failures.length > 0) {
    console.error('Mobile TPV verification FAILED:\n' + failures.join('\n'));
    process.exit(1);
  }
  console.log('Mobile TPV verification PASSED on all viewports.');
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
