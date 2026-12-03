import { test, expect } from '@playwright/test'

const BASE_URL = 'http://localhost:3001'

test('03-messages-page - compose UI visible (Task 9)', async ({ page }) => {
  // Login first
  await page.goto(`${BASE_URL}/login`)
  await page.waitForSelector('input#email-input', { timeout: 10000 })
  await page.fill('input#email-input', 'alex@test.com')
  await page.fill('input#password-input', 'test1234')
  await page.click('button.auth-submit-btn')
  // Wait for redirect to dashboard
  await page.waitForURL(`${BASE_URL}/`, { timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(2000)
  // Navigate to messages
  await page.goto(`${BASE_URL}/messages`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  // Assert compose UI is visible
  await expect(page.locator('textarea[placeholder="Type your message..."]')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('button:has-text("Send")')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('select')).toBeVisible({ timeout: 10000 })
  await page.screenshot({ path: 'test-results/verification/03-messages-page.png' })
})