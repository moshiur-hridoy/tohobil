import { expect, test } from '@playwright/test';
import type { AccountBalance, MatrixResponse, MemberRow } from '../../apps/web/src/lib/types';
import { DESKTOP, activate, issueCode, newPage, resetTotp, stepUp, tr } from '../helpers';

test('dashboard and member home show the same total payable', async ({ browser }) => {
  const { context, page } = await newPage(browser, DESKTOP);
  await resetTotp('M01');
  await page.route('**/api/v1/members', async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { items: MemberRow[] };
    const items = data.items.map((member) => {
      if (member.code === 'M02') {
        return {
          ...member,
          overdue_paisa: '723200',
          outstanding_fines_paisa: '200000',
          open_paisa: '20000',
          owing: [
            { period: '2026-10', kind: 'monthly', paisa: '723200', late: true },
            { period: '2026-10', kind: 'levy', paisa: '20000', late: false },
            { period: '2026-10', kind: 'fine', paisa: '200000', late: true },
          ],
        };
      }
      if (member.code === 'M03') {
        return { ...member, overdue_paisa: '0', outstanding_fines_paisa: '0', open_paisa: '20000' };
      }
      return member;
    });
    await route.fulfill({ response, json: { ...data, items } });
  });

  await activate(page, 'M01', issueCode('M01'));
  await stepUp(page);
  await page.goto('/admin');

  const row = page.getByRole('row').filter({ hasText: 'M02' });
  await expect(row.getByText(tr('adminDash.payableTotal', { amount: '৳৯,৪৩২' }), { exact: true })).toBeVisible();
  const openOnly = page.getByRole('row').filter({ hasText: 'M03' });
  await expect(openOnly.getByText(tr('adminDash.payableTotal', { amount: '৳২০০' }), { exact: true })).toBeVisible();
  await expect(page.getByRole('row').getByText(tr('adminUi.members.openPart', { amount: '৳২০০' }), { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: new RegExp(tr('adminDash.filterOverdue')) }).click();
  await expect(row).toBeVisible();
  await expect(openOnly).toHaveCount(0);

  await page.route((url) => url.pathname === '/api/v1/matrix', async (route) => {
    const response = await route.fetch();
    const matrix = (await response.json()) as MatrixResponse;
    const paid = matrix.members.find((member) => member.member_code === 'M08');
    for (const cell of Object.values(paid?.cells ?? {})) {
      if (cell) Object.assign(cell, { status: 'paid', due_paisa: '2020000', paid_paisa: '2020000' });
    }
    await route.fulfill({ response, json: matrix });
  });
  await page.route('**/api/v1/accounts/balances', async (route) => {
    const response = await route.fetch();
    const balances = (await response.json()) as { items: AccountBalance[] };
    const levy = balances.items.find((account) => account.code === 'LEVY_CLEARING');
    if (levy) Object.assign(levy, { balance_paisa: '23000', natural_balance_paisa: '-23000' });
    await route.fulfill({ response, json: balances });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/home');
  const sadaqah = page.getByRole('heading', { name: tr('home.charityToDonate'), exact: true });
  await expect(sadaqah).toBeVisible();
  const levyAmount = page.getByRole('heading', { name: tr('accountName.LEVY_CLEARING'), exact: true }).locator('..').locator('p');
  await expect(levyAmount.locator('[aria-hidden="true"]')).toHaveText('৳-২৩০');
  await expect(levyAmount).toHaveClass(/\btext-bad\b/);
  const memberRows = page.getByRole('region', { name: tr('home.everyoneInMonth') }).getByRole('listitem');
  const memberRow = memberRows.filter({ has: page.getByText('M02', { exact: true }) });
  const formula = memberRow.getByText('অক্টোবর ২৬: চাঁদা ৳৭,২৩২ + লেভি ৳২০০ + জরিমানা ৳২,০০০ = ৳৯,৪৩২ বাকি', { exact: true });
  await expect(formula).toBeVisible();
  await expect(formula.getByText('৳৯,৪৩২ বাকি', { exact: true })).toHaveClass(/\btext-bad\b/);
  expect(await formula.evaluate((line) => line.scrollWidth <= line.clientWidth)).toBe(true);
  const paidRow = memberRows.filter({ has: page.getByText('M08', { exact: true }) });
  await expect(paidRow.getByText(tr('status.paid'))).toBeVisible();
  await expect(paidRow.getByText(tr('home.partPaid', { amount: '৳২০,২০০' }), { exact: true })).toHaveCount(0);
  await context.close();
});
