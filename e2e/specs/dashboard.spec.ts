import { expect, test } from '@playwright/test';
import type { MemberRow } from '../../apps/web/src/lib/types';
import { DESKTOP, activate, issueCode, newPage, resetTotp, stepUp, tr } from '../helpers';

test('dashboard shows the total payable while the overdue filter uses actual arrears', async ({ browser }) => {
  const { context, page } = await newPage(browser, DESKTOP);
  await resetTotp('M01');
  await page.route('**/api/v1/members', async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { items: MemberRow[] };
    const items = data.items.map((member) => {
      if (member.code === 'M02') {
        return { ...member, overdue_paisa: '900000', outstanding_fines_paisa: '23200', open_paisa: '20000' };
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
  await expect(row.getByText(tr('adminUi.members.openPart', { amount: '৳২০০' }), { exact: true })).toBeVisible();
  const openOnly = page.getByRole('row').filter({ hasText: 'M03' });
  await expect(openOnly.getByText(tr('adminDash.payableTotal', { amount: '৳২০০' }), { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: new RegExp(tr('adminDash.filterOverdue')) }).click();
  await expect(row).toBeVisible();
  await expect(openOnly).toHaveCount(0);
  await context.close();
});
