import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { demoWorkspace } from '../../src/application/demo';

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open demo workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Vision AI v2.4' })).toBeVisible();
  await expect(page.getByLabel('Current release decision')).toContainText('Release blocked');
}

test('walks through a failed release, retest, independent verification and human approval', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await openDemo(page);

  await page.getByRole('button', { name: /ARM NVR.*Artifact fingerprint mismatch/ }).click();
  const details = page.getByRole('dialog', { name: 'Detection accuracy' });
  await expect(details).toContainText('Artifact fingerprint mismatch');
  await details.getByText('V24-R1-arm-nvr-accuracy').click();
  await expect(details).toContainText('Expected model');
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  await page.getByRole('button', { name: 'Validation matrix' }).click();
  const matrix = page.getByRole('region', { name: 'Validation findings table' });
  await expect(matrix.getByRole('row')).toHaveCount(10);
  await page.getByLabel('Finding status').selectOption('violation');
  await expect(matrix.getByRole('row')).toHaveCount(2);
  await expect(matrix).toContainText('56.8 ms');

  await page.getByRole('button', { name: 'Evidence graph' }).click();
  await expect(page.getByRole('heading', { name: 'Evidence graph' })).toBeVisible();
  await page.getByLabel('Graph target profile').selectOption('jetson-edge');
  await expect(page.getByText('3 checks · 3 records')).toBeVisible();
  await page.getByRole('button', { name: 'Query plans' }).click();
  await expect(page.getByRole('region', { name: 'Candidate execution plans' }).getByRole('row')).toHaveCount(4);
  await expect(page.getByText('Reference scan row visits')).toBeVisible();

  await page.getByRole('button', { name: 'Retest planner' }).click();
  await page.getByLabel('Budget (minutes)').fill('1');
  await page.getByRole('button', { name: 'Recalculate' }).click();
  await expect(page.getByText('Mandatory coverage is infeasible')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview Jira tasks' })).toHaveCount(0);
  await page.getByLabel('Budget (minutes)').fill('45');
  await page.getByRole('button', { name: 'Recalculate' }).click();
  await expect(page.getByText('Mandatory coverage fits the budget')).toBeVisible();
  await page.getByRole('button', { name: 'Preview Jira tasks' }).click();
  const preview = page.getByRole('dialog', { name: 'Preview Jira tasks' });
  await expect(preview).toContainText('Parallel Jetson and gateway retest');
  await expect(preview.getByRole('button', { name: 'Create Jira tasks' })).toHaveCount(0);
  await preview.getByRole('button', { name: 'Close preview' }).click();

  await page.getByRole('button', { name: 'Apply sample retest evidence' }).click();
  await page.getByRole('button', { name: 'Apply and verify' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Ready for human approval');
  await page.getByRole('button', { name: 'Inspect decision' }).click();
  await expect(page.getByText('Reference evaluator agreed')).toBeVisible();
  await page.getByRole('button', { name: 'Record human approval' }).click();
  await page.getByRole('button', { name: 'Record approval' }).click();
  await expect(page.getByRole('status')).toContainText('Human approval recorded in the decision audit.');
  await page.reload();
  await page.getByRole('button', { name: 'Decision audit' }).click();
  await expect(page.getByRole('region', { name: 'Recorded decisions' })).toContainText('Recorded');
  expect(pageErrors).toEqual([]);
});

test('compares targets and protects existing evidence through import and reset', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Compare releases' }).click();
  await page.getByRole('button', { name: 'Run comparison' }).click();
  await expect(page.getByRole('heading', { name: 'Release comparison' })).toBeVisible();
  await expect(page.getByText('model, runtime, commit, policies')).toBeVisible();

  await page.getByLabel('Workspace JSON file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('valid JSON');
  await page.getByLabel('Workspace JSON file').setInputFiles({
    name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(demoWorkspace())),
  });
  await expect(page.getByRole('dialog', { name: 'Replace this workspace?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Release comparison' })).toBeVisible();

  await page.getByRole('button', { name: 'Workspace settings' }).click();
  await page.getByRole('button', { name: 'Reset workspace' }).click();
  await expect(page.getByRole('dialog', { name: 'Reset this workspace?' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset workspace' }).click();
  await expect(page.getByRole('button', { name: 'Open demo workspace' })).toBeVisible();
});

test('mobile workspace fits the viewport and key views pass automated accessibility rules', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDemo(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);

  const coverage = async () => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect((await coverage()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Validation matrix' }).click();
  await expect(page.getByRole('heading', { name: 'Validation matrix' })).toBeVisible();
  expect((await coverage()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Retest planner' }).click();
  expect((await coverage()).violations).toEqual([]);
});

test('imports the retained ONNX regression and attaches measured correction evidence', async ({ page }) => {
  const fixture = (name: string) => resolve('artifacts/inference', name);
  const summary = JSON.parse(await readFile(fixture('summary.json'), 'utf8'));
  await page.clock.setFixedTime(new Date(Date.parse(summary.observedAt) + 1));
  await page.goto('/');
  await page.getByLabel('Workspace JSON file').setInputFiles(fixture('workspace-before-retest.json'));
  await expect(page.getByRole('status')).toContainText('Workspace imported');

  const candidate = page.getByLabel('Release candidate');
  await candidate.selectOption({ label: 'Patch CNN 1.1 · redundant export' });
  await page.getByRole('button', { name: 'Run verification' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Release blocked');
  await expect(page.getByText('Artifact fingerprint mismatch')).toBeVisible();

  await candidate.selectOption({ label: 'Patch CNN 1.2 · corrected export' });
  await page.getByRole('button', { name: 'Run verification' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Retest required');
  await page.getByLabel('Evidence JSON file').setInputFiles(fixture('corrected-evidence.json'));
  await expect(page.getByRole('status')).toContainText('Evidence imported');
  await page.getByRole('button', { name: 'Run verification' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Ready for human approval');
});
