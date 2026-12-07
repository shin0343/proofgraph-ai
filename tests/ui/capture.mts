import { chromium, expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const directory = fileURLToPath(new URL('../../artifacts/ui/', import.meta.url));
const url = process.env.PROOFGRAPH_PREVIEW_URL ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ executablePath: process.env.PROOFGRAPH_CHROME });
await mkdir(directory, { recursive: true });

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce',
    recordVideo: process.env.PROOFGRAPH_RECORD === '1' ? { dir: directory, size: { width: 1440, height: 900 } } : undefined,
  });
  const page = await context.newPage();
  const video = page.video();
  const capture = async (name: string, pauseMs = 2200) => {
    await page.screenshot({ path: directory + name + '.png', fullPage: true });
    if (video) await setTimeout(pauseMs);
  };
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Every release. Every decision. Proven.' })).toBeVisible();
  await capture('onboarding');
  await page.getByRole('button', { name: 'Open demo workspace' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Release blocked');
  await capture('overview', 3400);

  await page.getByRole('button', { name: /ARM NVR.*Artifact fingerprint mismatch/ }).click();
  const evidence = page.getByRole('dialog', { name: 'Detection accuracy' });
  await evidence.getByText('V24-R1-arm-nvr-accuracy').click();
  await expect(evidence).toContainText('Expected model');
  await capture('stale-evidence', 3000);
  await page.keyboard.press('Escape');

  await openView(page, 'Validation matrix', 'Validation matrix');
  await capture('validation-matrix');
  await openView(page, 'Evidence graph', 'Evidence graph');
  await capture('evidence-graph');
  await openView(page, 'Query plans', 'Query plan explorer');
  await capture('query-plans', 3100);
  await openView(page, 'Retest planner', 'Retest planner');
  await capture('retest-plan', 3100);
  await page.getByRole('button', { name: 'Apply sample retest evidence' }).click();
  if (video) await setTimeout(1700);
  await page.getByRole('button', { name: 'Apply and verify' }).click();
  await expect(page.getByLabel('Current release decision')).toContainText('Ready for human approval');
  await capture('ready', 3400);
  await page.getByRole('button', { name: 'Inspect decision' }).click();
  await expect(page.getByText('Reference evaluator agreed')).toBeVisible();
  await capture('decision-audit', 3400);
  await context.close();
  if (video) {
    const path = await video.path();
    await video.saveAs(directory + 'local-walkthrough.webm');
    if (path !== directory + 'local-walkthrough.webm') await video.delete();
  }

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const mobilePage = await mobile.newPage();
  await mobilePage.goto(url);
  await mobilePage.getByRole('button', { name: 'Open demo workspace' }).click();
  await expect(mobilePage.getByLabel('Current release decision')).toContainText('Release blocked');
  await mobilePage.screenshot({ path: directory + 'overview-mobile.png', fullPage: true });
  await mobile.close();
} finally {
  await browser.close();
}

async function openView(page: Page, button: string, heading: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
}
