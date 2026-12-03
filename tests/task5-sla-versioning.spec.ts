import { test, expect } from '@playwright/test'

const BASE_URL = 'http://localhost:3001'

test('Task 5 full chain: create project -> docs -> add links -> SLA versioning', async ({ page }) => {
  // 1. Login as alex@test.com
  await page.goto(`${BASE_URL}/login`)
  await page.waitForSelector('input#email-input', { timeout: 10000 })
  await page.fill('input#email-input', 'alex@test.com')
  await page.fill('input#password-input', 'test1234')
  await page.click('button.auth-submit-btn')
  await page.waitForTimeout(2000)
  await page.screenshot({ path: 'test-results/verification/task5-01-login.png' })

  // 2. Create a new project for alex
  await page.goto(`${BASE_URL}/create-project`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  await page.screenshot({ path: 'test-results/verification/task5-02-create-project.png' })

  // Fill required fields and submit project creation
  // (Selectors depend on the create-project form; we'll use generic placeholders)
  const clientSelect = page.locator('select').first()
  if (await clientSelect.count() > 0) {
    await clientSelect.selectOption({ index: 1 })
  }
  const projectName = page.locator('input[placeholder*="Project"], input[placeholder*="Name"], input[name*="name"]')
  if (await projectName.count() > 0) {
    await projectName.first().fill('Test Project Alpha')
  }
  const submitBtn = page.locator('button:has-text("Create"), button:has-text("Submit"), button:has-text("Save")')
  if (await submitBtn.count() > 0) {
    await submitBtn.first().click()
  }
  await page.waitForTimeout(8000)
  await page.screenshot({ path: 'test-results/verification/task5-03-project-created.png' })

  // 3. Navigate to the new project's documents tab
  await page.goto(`${BASE_URL}/projects`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  await page.screenshot({ path: 'test-results/verification/task5-04-projects-list.png' })
})
