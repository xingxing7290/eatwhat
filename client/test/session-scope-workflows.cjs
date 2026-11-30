const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const base = process.env.EATWHAT_TEST_URL || 'http://127.0.0.1:5179'
if (!/^http:\/\/127\.0\.0\.1:(5178|5179)$/.test(base)) throw new Error('Session checks require a local server')

async function main () {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const first = await context.newPage()
    let release; let requestStarted
    const started = new Promise(resolve => { requestStarted = resolve })
    const blocked = new Promise(resolve => { release = resolve })
    let writes = 0; let sentAuthorization = ''
    await context.route('**/api/**', async route => {
      const req = route.request(); const path = new URL(req.url()).pathname
      if (path === '/api/auth/household-scope') return route.fulfill({ json: { supportsHouseholdScope: true, householdId: req.headers()['x-eatwhat-household'] } })
      if (path === '/api/dashboard/summary') {
        sentAuthorization = req.headers().authorization || ''
        requestStarted(); await blocked
        return route.fulfill({ json: { privateValue: 'old-account-data' } })
      }
      if (path === '/api/meals' && req.method() === 'POST') writes++
      return route.fulfill({ json: {} })
    })
    await first.goto(`${base}/login`)
    await first.evaluate(() => { localStorage.setItem('token', 'account-a'); localStorage.setItem('user', JSON.stringify({ id: 'a', username: 'a', householdId: 'home-a' })) })
    await first.goto(`${base}/meals/editor`)
    await first.getByRole('heading', { name: '创建菜品' }).waitFor()
    await first.getByPlaceholder('给这道菜起个名字').fill('需要保留的草稿')
    await first.evaluate(async () => { const { default: api } = await import('/src/services/api.js'); window.pendingResult = api.dashboard.summary().then(() => ({ success: true }), error => ({ code: error.code, requestSent: error.requestSent })) })
    await started
    const second = await context.newPage()
    await second.goto(`${base}/login`)
    await second.evaluate(() => { localStorage.setItem('token', 'account-b'); localStorage.setItem('user', JSON.stringify({ id: 'b', username: 'b' })) })
    await first.locator('.session-warning').getByText('账号或小家已变化').waitFor()
    release()
    assert.deepEqual(await first.evaluate(() => window.pendingResult), { code: 'SESSION_CHANGED', requestSent: true })
    assert.equal(sentAuthorization, 'Bearer account-a', 'in-flight request must keep its original account')
    await first.getByRole('button', { name: '保存', exact: true }).click()
    await first.getByText('本次请求未发送', { exact: false }).first().waitFor()
    assert.equal(writes, 0, 'draft must not be submitted under the new account')
    assert.equal(await first.getByPlaceholder('给这道菜起个名字').inputValue(), '需要保留的草稿')
    await second.evaluate(() => localStorage.setItem('token', 'account-a'))
    assert.equal(await first.locator('.session-warning').count(), 1, 'reverting a token must not silently unlock the stale page')
    await first.getByRole('button', { name: '重新加载', exact: true }).click()
    await first.getByRole('button', { name: '继续保留草稿' }).click()
    assert.equal(await first.getByPlaceholder('给这道菜起个名字').inputValue(), '需要保留的草稿')
    await context.close()

    const householdContext = await browser.newContext()
    const householdPage = await householdContext.newPage()
    await householdContext.route('**/api/**', route => route.fulfill({ json: route.request().url().endsWith('/auth/household-scope') ? { supportsHouseholdScope: true, householdId: route.request().headers()['x-eatwhat-household'] } : {} }))
    await householdPage.goto(`${base}/login`)
    await householdPage.evaluate(() => { localStorage.setItem('token', 'same-account'); localStorage.setItem('user', JSON.stringify({ id: 'same-user', householdId: 'home-a', displayName: '原昵称' })) })
    await householdPage.goto(`${base}/meals/editor`)
    await householdPage.getByPlaceholder('给这道菜起个名字').fill('家庭草稿')
    const householdOtherTab = await householdContext.newPage()
    await householdOtherTab.goto(`${base}/login`)
    await householdOtherTab.evaluate(() => { const user = JSON.parse(localStorage.getItem('user')); user.displayName = '新昵称'; localStorage.setItem('user', JSON.stringify(user)) })
    await householdPage.waitForTimeout(150)
    assert.equal(await householdPage.locator('.session-warning').count(), 0, 'profile-only changes must not lock the page')
    await householdOtherTab.evaluate(() => { const user = JSON.parse(localStorage.getItem('user')); user.householdId = 'home-b'; localStorage.setItem('user', JSON.stringify(user)) })
    await householdPage.locator('.session-warning').getByText('账号或小家已变化').waitFor()
    const rejected = await householdPage.evaluate(async () => { const { default: api } = await import('/src/services/api.js'); return api.meal.createMeal({}).then(() => null, error => ({ code: error.code, requestSent: error.requestSent })) })
    assert.deepEqual(rejected, { code: 'SESSION_CHANGED', requestSent: false })
    assert.equal(await householdPage.getByPlaceholder('给这道菜起个名字').inputValue(), '家庭草稿')
    await householdContext.close()

    const logoutContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await logoutContext.route('**/api/**', route => route.fulfill({ json: route.request().url().endsWith('/auth/household-scope') ? { supportsHouseholdScope: true, householdId: route.request().headers()['x-eatwhat-household'] } : {} }))
    const logoutPage = await logoutContext.newPage()
    await logoutPage.goto(`${base}/login`)
    await logoutPage.evaluate(() => { localStorage.setItem('token', 'logout-a'); localStorage.setItem('user', JSON.stringify({ id: 'a', householdId: 'home-a' })) })
    await logoutPage.goto(`${base}/meals/editor`)
    await logoutPage.getByPlaceholder('给这道菜起个名字').fill('退出时的草稿')
    await logoutPage.getByRole('button', { name: '打开导航菜单' }).click()
    await logoutPage.locator('.mobile-nav').getByRole('button', { name: '退出登录' }).click()
    const logoutConfirm = logoutPage.getByRole('dialog', { name: '放弃未保存的修改？' })
    await logoutConfirm.waitFor()
    const logoutOther = await logoutContext.newPage()
    await logoutOther.goto(`${base}/login`)
    await logoutOther.evaluate(() => { localStorage.setItem('token', 'logout-b'); localStorage.setItem('user', JSON.stringify({ id: 'b', householdId: 'home-b' })) })
    await logoutPage.locator('.session-warning').getByText('账号或小家已变化').waitFor()
    await logoutConfirm.getByRole('button', { name: '放弃并离开' }).click()
    await logoutPage.waitForURL('**/login')
    assert.equal(await logoutPage.evaluate(() => localStorage.getItem('token')), 'logout-b', 'a stale logout must not clear the new account')
    assert.equal(await logoutPage.evaluate(() => JSON.parse(localStorage.getItem('user')).householdId), 'home-b')
    await logoutContext.close()

    const loginContext = await browser.newContext()
    const page = await loginContext.newPage()
    let dashboardAuth = ''
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/household-scope') return route.fulfill({ json: { supportsHouseholdScope: true, householdId: route.request().headers()['x-eatwhat-household'] } })
      if (path === '/api/auth/login') return route.fulfill({ json: { token: 'login-token', user: { id: 'c', username: 'c', householdId: 'home-c' } } })
      if (path === '/api/dashboard/summary') dashboardAuth = route.request().headers().authorization || ''
      return route.fulfill({ json: {} })
    })
    await page.goto(`${base}/login`)
    await page.getByPlaceholder('请输入用户名').fill('c')
    await page.getByPlaceholder('请输入密码').fill('test-only')
    await page.getByRole('button', { name: '立即登录' }).click()
    await page.waitForURL('**/dashboard')
    await page.waitForFunction(() => document.title.includes('小家仪表盘'))
    await page.waitForTimeout(300)
    assert.equal(dashboardAuth, 'Bearer login-token', 'normal same-tab login must bind its new token')
    assert.equal(await page.locator('.session-warning').count(), 0)
    await loginContext.close()
    const raceContext = await browser.newContext()
    const slowLogin = await raceContext.newPage()
    let releaseLogin; let announceLogin
    const loginStarted = new Promise(resolve => { announceLogin = resolve })
    await raceContext.route('**/api/**', async route => {
      if (new URL(route.request().url()).pathname === '/api/auth/login') {
        announceLogin(); await new Promise(resolve => { releaseLogin = resolve })
        return route.fulfill({ json: { token: 'slow-token', user: { id: 'slow', username: 'slow', householdId: 'home-slow' } } })
      }
      return route.fulfill({ json: {} })
    })
    await slowLogin.goto(`${base}/login`)
    await slowLogin.getByPlaceholder('请输入用户名').fill('slow')
    await slowLogin.getByPlaceholder('请输入密码').fill('test-only')
    await slowLogin.getByRole('button', { name: '立即登录' }).click()
    await loginStarted
    const otherLogin = await raceContext.newPage()
    await otherLogin.goto(`${base}/login`)
    await otherLogin.evaluate(() => { localStorage.setItem('token', 'newer-token'); localStorage.setItem('user', JSON.stringify({ id: 'newer', householdId: 'home-newer' })) })
    releaseLogin()
    await slowLogin.getByRole('alert').getByText('登录期间其他标签页切换了账号或小家', { exact: false }).waitFor()
    assert.equal(await slowLogin.evaluate(() => localStorage.getItem('token')), 'newer-token', 'a late login must not overwrite the newer session')
    assert.equal(await slowLogin.evaluate(() => JSON.parse(localStorage.getItem('user')).householdId), 'home-newer')
    assert.equal(new URL(slowLogin.url()).pathname, '/login')
    await raceContext.close()
    console.log('Session checks passed: cross-tab switch, pending response, draft safety and normal login')
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
