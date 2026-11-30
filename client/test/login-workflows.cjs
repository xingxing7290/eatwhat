const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { contrast } = require('./contrast-helpers.cjs')
const base = process.env.EATWHAT_TEST_URL || 'http://127.0.0.1:5179'
if (!/^http:\/\/127\.0\.0\.1:(5178|5179)$/.test(base)) throw new Error('Login tests require a local server')

async function main () {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 760 } })
    let mode = 'wrong'; let calls = 0
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/login') {
        calls++
        if (mode === 'wrong') return route.fulfill({ status: 401, json: { error: '用户名或密码错误' } })
        if (mode === 'network') return route.abort('failed')
        if (mode === 'malformed') return route.fulfill({ json: { token: 'x' } })
        if (mode === 'missing-scope') return route.fulfill({ json: { token: 'x', user: { id: 'u1' } } })
        if (mode === 'mismatched-scope') return route.fulfill({ json: { token: 'x', user: { id: 'u1', householdId: 'home-a', household: { id: 'home-b' } } } })
        if (mode === 'missing-user-id') return route.fulfill({ json: { token: 'x', user: { householdId: 'home-a' } } })
        if (mode === 'wrong-user') return route.fulfill({ json: { token: 'x', user: { id: 'u1', username: 'someone-else', householdId: 'home-a' } } })
        if (mode === 'wrong-top-home') return route.fulfill({ json: { token: 'x', user: { id: 'u1', username: 'test', householdId: 'home-a' }, household: { id: 'home-b' } } })
        return route.fulfill({ json: { token: 'token', user: { id: 'u1', householdId: 'home-a', username: 'test' } } })
      }
      if (path === '/api/auth/household-scope') return route.fulfill({ json: { supportsHouseholdScope: true, householdId: 'home-a' } })
      return route.fulfill({ json: {} })
    })
    await page.goto(`${base}/login`)
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 320 })
      await page.evaluate(() => window.scrollTo(0, 0))
      const top = await page.locator('.login-card').evaluate(node => node.getBoundingClientRect().top)
      assert.ok(top >= 0, `login card must not be clipped at the top on ${width}px wide short screens: ${top}`)
      await page.getByRole('link', { name: '创建账号' }).scrollIntoViewIfNeeded()
      assert.equal(await page.getByRole('link', { name: '创建账号' }).isVisible(), true)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    }
    await page.setViewportSize({ width: 320, height: 760 })
    const username = page.getByRole('textbox', { name: '用户名' })
    const password = page.getByLabel('密码', { exact: true })
    const passwordToggle = page.getByRole('button', { name: '显示密码' })
    await password.fill('private-password')
    await password.focus(); await page.keyboard.press('Tab')
    assert.equal(await passwordToggle.evaluate(node => document.activeElement === node), true, 'password visibility must be reachable by keyboard')
    assert.ok((await passwordToggle.boundingBox()).height >= 44)
    await page.keyboard.press('Space')
    assert.equal(await password.getAttribute('type'), 'text')
    assert.equal(await passwordToggle.getAttribute('aria-pressed'), 'true')
    assert.equal(await passwordToggle.textContent(), '隐藏密码', 'the visible action must reflect the next operation')
    assert.equal(await password.inputValue(), 'private-password')
    await page.keyboard.press('Enter')
    assert.equal(await password.getAttribute('type'), 'password')
    assert.equal(await passwordToggle.getAttribute('aria-pressed'), 'false')
    assert.equal(await passwordToggle.textContent(), '显示密码')
    assert.equal(calls, 0, 'password visibility must not submit the form')
    await username.fill('   ')
    await password.fill('private-password')
    await password.press('Enter')
    await page.getByText('请输入用户名', { exact: true }).last().waitFor()
    assert.equal(calls, 0)
    await page.waitForFunction(() => document.activeElement?.id === 'login-username')
    await username.fill('test')
    await password.fill('')
    await username.press('Enter')
    await page.getByText('请输入密码', { exact: true }).last().waitFor()
    await page.waitForFunction(() => document.activeElement?.id === 'login-password')
    assert.equal(calls, 0, 'invalid forms must not send a login request')
    await page.waitForFunction(() => {
      const errors = [...document.querySelectorAll('.login-form .el-form-item__error')].filter(node => node.isConnected && node.getClientRects().length)
      return errors.length === 1 && errors[0].textContent.trim() === '请输入密码'
    })
    for (const dark of [false, true]) {
      await page.evaluate(value => { document.documentElement.classList.toggle('dark', value); document.querySelector('.app-container').classList.toggle('dark-mode', value) }, dark)
      for (const theme of ['cream', 'peach', 'caramel', 'matcha', 'azuki', 'mist']) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
        const result = await contrast(page, '.login-form .el-form-item.is-error .el-form-item__error:visible')
        assert.ok(result.ratio >= 4.5, `validation ${dark ? 'dark' : 'light'} ${theme}: ${JSON.stringify(result)}`)
      }
    }
    await username.fill(' test ')
    await password.fill('private-password')
    await password.press('Enter')
    await page.getByRole('alert').getByText('用户名或密码错误').waitFor()
    assert.equal(await password.inputValue(), 'private-password')
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), null)
    assert.equal(await page.locator('.el-message--error').count(), 0)
    await password.fill('new-password')
    assert.equal(await page.locator('.login-error').count(), 0)
    mode = 'network'; await password.press('Enter')
    await page.getByRole('alert').getByText('网络错误，请检查您的网络连接').waitFor()
    mode = 'malformed'; await password.press('Enter')
    await page.getByRole('alert').getByText('登录响应不完整').waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), null)
    for (const badMode of ['missing-scope', 'mismatched-scope', 'missing-user-id', 'wrong-user', 'wrong-top-home']) {
      mode = badMode
      await password.press('Enter')
      await page.getByRole('alert').getByText('无法确认账号和小家', { exact: false }).waitFor()
      assert.equal(await page.evaluate(() => localStorage.getItem('token')), null, `${badMode} must not establish a session`)
      assert.equal(await page.evaluate(() => localStorage.getItem('user')), null)
      assert.equal(new URL(page.url()).pathname, '/login')
    }
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 760 })
      for (const dark of [false, true]) {
        await page.evaluate(value => { document.documentElement.classList.toggle('dark', value); document.querySelector('.app-container').classList.toggle('dark-mode', value) }, dark)
        for (const theme of ['cream', 'peach', 'caramel', 'matcha', 'azuki', 'mist']) {
          await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
          for (const selector of ['.field-label', '.login-error', '.app-subtitle', '.password-toggle']) {
            const result = await contrast(page, selector)
            assert.ok(result.ratio >= 4.5, `${width} ${dark ? 'dark' : 'light'} ${theme} ${selector}: ${result.ratio}`)
          }
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        }
      }
    }
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      window.__sessionOriginalSetItem = original
      Storage.prototype.setItem = function (key, value) {
        if (key === 'user') throw new DOMException('Blocked', 'QuotaExceededError')
        return original.call(this, key, value)
      }
    })
    mode = 'ok'; await password.press('Enter')
    await page.getByRole('alert').getByText('登录信息无法保存', { exact: false }).waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), null, 'a partial login must not leave a new token behind')
    assert.equal(await page.evaluate(() => localStorage.getItem('user')), null)
    await page.evaluate(() => { Storage.prototype.setItem = window.__sessionOriginalSetItem })
    await page.reload()
    await username.fill('test'); await password.fill('new-password')
    await page.evaluate(() => {
      const originalSet = Storage.prototype.setItem; const originalRemove = Storage.prototype.removeItem
      window.__sessionOriginalSetItem = originalSet; window.__sessionOriginalRemoveItem = originalRemove
      Storage.prototype.setItem = function (key, value) { if (key === 'user') throw new DOMException('Blocked', 'QuotaExceededError'); return originalSet.call(this, key, value) }
      Storage.prototype.removeItem = function (key) { if (key === 'token') throw new DOMException('Blocked', 'SecurityError'); return originalRemove.call(this, key) }
    })
    await password.press('Enter')
    await page.getByRole('alert').getByText('登录状态可能不完整', { exact: false }).waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), 'token', 'failed rollback must be reported as uncertain')
    assert.equal(new URL(page.url()).pathname, '/login')
    await page.evaluate(() => { Storage.prototype.setItem = window.__sessionOriginalSetItem; Storage.prototype.removeItem = window.__sessionOriginalRemoveItem; localStorage.removeItem('token') })
    await page.reload()
    await username.fill('test'); await password.fill('new-password')
    await page.getByText('记住账号', { exact: true }).click()
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      window.__originalStorageSetItem = original
      Storage.prototype.setItem = function (key, value) {
        if (key === 'eatwhat_remember_login') throw new DOMException('Blocked', 'QuotaExceededError')
        return original.call(this, key, value)
      }
    })
    mode = 'ok'; await password.press('Enter')
    await page.waitForURL('**/dashboard')
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), 'token')
    await page.getByText('登录成功，但无法更新本浏览器的记住账号设置', { exact: false }).waitFor()
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__originalStorageSetItem
      localStorage.setItem('eatwhat_remember_login', JSON.stringify({ remember: true, username: 'test' }))
    })
    await page.goto(`${base}/login`)
    assert.equal(await page.getByRole('textbox', { name: '用户名' }).inputValue(), 'test')
    await page.getByText('记住账号', { exact: true }).click()
    await page.evaluate(() => {
      const original = Storage.prototype.removeItem
      Storage.prototype.removeItem = function (key) {
        if (key === 'eatwhat_remember_login') throw new DOMException('Blocked', 'SecurityError')
        return original.call(this, key)
      }
    })
    await page.getByLabel('密码', { exact: true }).fill('new-password')
    await page.getByLabel('密码', { exact: true }).press('Enter')
    await page.waitForURL('**/dashboard')
    await page.getByText('登录成功，但无法更新本浏览器的记住账号设置', { exact: false }).waitFor()
    assert.ok(await page.evaluate(() => localStorage.getItem('eatwhat_remember_login')), 'failed removal must not be reported as successful')
    console.log('Login checks passed: labels, validation, errors, responsive themes and success')
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
