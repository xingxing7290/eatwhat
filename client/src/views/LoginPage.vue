<template>
  <div class="login-container">
    <!-- 背景装饰 -->
    <div class="bg-decoration">
      <div class="circle circle-1"></div>
      <div class="circle circle-2"></div>
      <div class="circle circle-3"></div>
    </div>
    
    <!-- 主登录卡片 -->
    <div class="login-card">
      <!-- Logo区域 -->
      <div class="logo-section">
        <div class="logo-icon">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 2L13.09 8.26L20 9L13.09 9.74L12 16L10.91 9.74L4 9L10.91 8.26L12 2Z" fill="currentColor"/>
            <path d="M19 15L19.74 17.74L22.5 18.5L19.74 19.26L19 22L18.26 19.26L15.5 18.5L18.26 17.74L19 15Z" fill="currentColor"/>
            <path d="M5 6L5.37 7.37L6.74 7.74L5.37 8.11L5 9.48L4.63 8.11L3.26 7.74L4.63 7.37L5 6Z" fill="currentColor"/>
          </svg>
        </div>
        <h1 class="app-title">安排吃啥</h1>
        <p class="app-subtitle">记录每一餐，也记录彼此的日常</p>
      </div>

      <!-- 登录表单 -->
      <div v-if="loginComplete" class="login-success" role="status"><strong>登录信息已保存</strong><p>如果页面没有自动跳转，可以继续前往原页面。</p><RouterLink :to="redirectAfterLogin">继续进入 →</RouterLink></div>
      <el-form v-else :model="form" :rules="rules" ref="formRef" label-width="0" class="login-form" @submit.prevent="onSubmit">
        <label class="field-label" for="login-username">用户名</label>
        <el-form-item prop="username">
          <el-input 
            id="login-username"
            ref="usernameInput"
            v-model="form.username" 
            placeholder="请输入用户名" 
            clearable 
            size="large"
            :prefix-icon="User"
            class="custom-input"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            :disabled="loading"
            @input="loginError = ''"
          />
        </el-form-item>
        
        <label class="field-label" for="login-password">密码</label>
        <el-form-item prop="password">
          <el-input 
            id="login-password"
            ref="passwordInput"
            v-model="form.password" 
            :type="showPassword ? 'text' : 'password'"
            placeholder="请输入密码" 
            size="large"
            :prefix-icon="Lock"
            class="custom-input"
            autocomplete="current-password"
            :aria-describedby="capsLockOn ? 'login-caps-lock' : undefined"
            :disabled="loading"
            @input="loginError = ''"
            @keydown="updateCapsLock"
            @keyup="updateCapsLock"
            @blur="capsLockOn = false"
          >
            <template #suffix>
              <button type="button" class="password-toggle" :disabled="loading" :aria-pressed="showPassword" aria-label="显示密码" @click="showPassword = !showPassword">{{ showPassword ? '隐藏密码' : '显示密码' }}</button>
            </template>
          </el-input>
        </el-form-item>
        <p v-if="capsLockOn" id="login-caps-lock" class="login-hint" role="status">大写锁定已开启，输入密码时请留意大小写。</p>

        <div class="login-options">
          <el-checkbox v-model="rememberPassword" :disabled="loading" aria-describedby="remember-login-hint">记住账号</el-checkbox>
        </div>
        <p id="remember-login-hint" class="login-hint remember-hint">勾选后仅在此浏览器保存用户名，不保存密码。</p>

        <div v-if="loginError" class="login-error" role="alert">{{ loginError }}</div>
        
        <el-button 
          type="primary" 
          :loading="loading" 
          class="login-btn" 
          size="large"
          native-type="submit"
        >
          <span v-if="!loading">立即登录</span>
          <span v-else>登录中...</span>
        </el-button>
      </el-form>

      <!-- 底部提示 -->
      <div v-if="!loginComplete" class="footer-tips">
        <p>还没有账号？<RouterLink to="/apply-account">创建账号</RouterLink></p>
      </div>
    </div>

  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { User, Lock } from '@element-plus/icons-vue'
import api from '@/services/api'
import { adoptSession, markSessionStale } from '@/services/sessionScope'

const REMEMBER_LOGIN_KEY = 'eatwhat_remember_login'

const route = useRoute()
const router = useRouter()
const formRef = ref()
const usernameInput = ref()
const passwordInput = ref()
const loading = ref(false)
const loginComplete = ref(false)
const redirectAfterLogin = ref('/')
const showPassword = ref(false)
const capsLockOn = ref(false)
const updateCapsLock = event => { capsLockOn.value = !!event.getModifierState?.('CapsLock') }
const loginError = ref('')
const form = ref({ username: '', password: '' })
const rememberPassword = ref(false)

const loadRememberedLogin = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(REMEMBER_LOGIN_KEY) || '{}')
    if (saved?.remember) {
      rememberPassword.value = true
      form.value.username = saved.username || ''
      if ('password' in saved) {
        localStorage.setItem(REMEMBER_LOGIN_KEY, JSON.stringify({ remember: true, username: saved.username || '' }))
      }
    }
  } catch (_) {
    try { localStorage.removeItem(REMEMBER_LOGIN_KEY) } catch (_) { /* The optional preference is unavailable. */ }
  }

  const usernameFromApply = typeof route.query.username === 'string' ? route.query.username : ''
  if (usernameFromApply) {
    form.value.username = usernameFromApply
  }
}

const persistRememberedLogin = () => {
  if (!rememberPassword.value) {
    localStorage.removeItem(REMEMBER_LOGIN_KEY)
    return
  }

  localStorage.setItem(REMEMBER_LOGIN_KEY, JSON.stringify({
    remember: true,
    username: form.value.username.trim()
  }))
}

const validLoginResponse = (result, expectedUsername) => {
  const user = result?.user
  const userId = user?.id || user?._id
  const householdId = user?.householdId || user?.household?.id
  const validId = value => typeof value === 'string' && /^[a-z\d_-]{1,128}$/i.test(value)
  if (typeof result?.token !== 'string' || !result.token.trim() || !user || typeof user !== 'object' || Array.isArray(user) || !validId(userId) || !validId(householdId) || user.username !== expectedUsername) return false
  const sameHome = id => validId(id) && id.toLowerCase() === householdId.toLowerCase()
  return (!user.household || sameHome(user.household.id)) && (!result.household || sameHome(result.household.id))
}

const storedSessionIdentity = () => {
  const token = localStorage.getItem('token') || ''
  let user = null
  try { user = JSON.parse(localStorage.getItem('user') || 'null') } catch (_) { /* Treat malformed data as an unknown identity. */ }
  return JSON.stringify([token, user?.id || user?._id || '', user?.householdId || user?.household?.id || ''])
}

const persistSession = result => {
  const previousToken = localStorage.getItem('token')
  const previousUser = localStorage.getItem('user')
  const nextUser = JSON.stringify(result.user)
  try {
    localStorage.setItem('token', result.token)
    localStorage.setItem('user', nextUser)
    if (localStorage.getItem('token') !== result.token || localStorage.getItem('user') !== nextUser) throw new Error('session changed')
  } catch (_) {
    let restored = false
    try {
      // Never overwrite a session that another tab may have changed meanwhile.
      const token = localStorage.getItem('token'); const user = localStorage.getItem('user')
      if (token === previousToken && user === previousUser) restored = true
      else if (token === result.token && (user === previousUser || user === nextUser)) {
        if (user === nextUser && user !== previousUser) previousUser === null ? localStorage.removeItem('user') : localStorage.setItem('user', previousUser)
        previousToken === null ? localStorage.removeItem('token') : localStorage.setItem('token', previousToken)
        restored = localStorage.getItem('token') === previousToken && localStorage.getItem('user') === previousUser
      }
    } catch (_) { /* Storage may also reject rollback. */ }
    markSessionStale()
    throw new Error(restored ? '登录信息无法保存，原登录状态已恢复。请检查浏览器存储并重新加载后重试。' : '登录状态可能不完整。请关闭其他标签页，清除本站登录数据后重新登录。')
  }
}

const onSubmit = async () => {
  if (loginComplete.value || loading.value || !formRef.value) return
  loginError.value = ''
  loading.value = true
  let invalidInput = null
  try {
    let valid = false
    try { valid = await formRef.value.validate() } catch (_) {
      invalidInput = !form.value.username.trim() ? usernameInput : !form.value.password ? passwordInput : null
      return
    }
    if (!valid) return
    try {
      const startingSession = storedSessionIdentity()
      const username = form.value.username.trim()
      const res = await api.auth.login({ username, password: form.value.password })
      if (!validLoginResponse(res, username)) throw new Error('登录响应不完整或信息不一致，无法确认账号和小家，请联系管理员检查服务器。')
      if (storedSessionIdentity() !== startingSession) {
        markSessionStale()
        throw new Error('登录期间其他标签页切换了账号或小家，本次登录未覆盖现有状态。请确认后重新登录。')
      }
      persistSession(res)
      adoptSession(res.token)
      let preferenceSaved = true
      try { persistRememberedLogin() } catch (_) { preferenceSaved = false }
      if (preferenceSaved) ElMessage.success('登录成功')
      else ElMessage.warning('登录成功，但无法更新本浏览器的记住账号设置，请检查浏览器存储。')
      const requested = typeof route.query.redirect === 'string' ? route.query.redirect : ''
      let redirect = '/'
      try {
        if (requested.startsWith('/') && !requested.startsWith('//') && !/[\\\r\n]/.test(requested)) {
          const resolved = router.resolve(requested)
          if (resolved.matched.length && !['login', 'accountApply'].includes(resolved.name)) redirect = requested
        }
      } catch (_) { /* Keep the default destination. */ }
      redirectAfterLogin.value = redirect
      loginComplete.value = true
      form.value.password = ''
      try { await router.replace(redirect) } catch (_) { /* Login is already confirmed; offer the destination above. */ }
    } catch (e) {
      loginError.value = (typeof e === 'string' ? e : e?.error || e?.message) || '登录失败，请检查网络后重试。'
    }
  } finally {
    loading.value = false
    if (invalidInput) { await nextTick(); invalidInput.value?.focus() }
  }
}

const rules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }, { validator: (_rule, value, callback) => typeof value === 'string' && value.trim() ? callback() : callback(new Error('请输入用户名')), trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }]
}

onMounted(loadRememberedLogin)
</script>

<style scoped>
.login-container {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #fff0df 0%, #ffd1bd 45%, #eaa0aa 100%);
  position: relative;
  overflow: hidden;
}

/* 背景装饰 */
.bg-decoration {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  background-image:
    linear-gradient(90deg, rgba(141, 90, 80, 0.13) 1px, transparent 1px),
    linear-gradient(0deg, rgba(141, 90, 80, 0.1) 1px, transparent 1px);
  background-size: 44px 44px;
  opacity: 0.22;
}

.circle {
  display: none;
}

.circle-1 {
  width: 200px;
  height: 200px;
  top: 10%;
  left: 10%;
  animation-delay: 0s;
}

.circle-2 {
  width: 150px;
  height: 150px;
  top: 60%;
  right: 15%;
  animation-delay: 2s;
}

.circle-3 {
  width: 100px;
  height: 100px;
  bottom: 20%;
  left: 20%;
  animation-delay: 4s;
}

@keyframes float {
  0%, 100% { transform: translateY(0px) rotate(0deg); }
  50% { transform: translateY(-20px) rotate(180deg); }
}

/* 主登录卡片 */
.login-card {
  width: 420px;
  padding: 40px;
  background: var(--bg-primary);
  backdrop-filter: blur(20px);
  border-radius: 24px;
  box-shadow: 
    0 22px 50px rgba(121, 76, 47, 0.16),
    0 0 0 1px rgba(255, 255, 255, 0.45);
  position: relative;
  z-index: 10;
  animation: slideUp 0.6s ease-out;
}

@keyframes slideUp {
  from {
    opacity: 0;
    transform: translateY(30px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Logo区域 */
.logo-section {
  text-align: center;
  margin-bottom: 32px;
}

.logo-icon {
  width: 64px;
  height: 64px;
  margin: 0 auto 16px;
  background: var(--gradient-primary);
  border-radius: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: white;
  font-size: 32px;
  box-shadow: 0 10px 26px rgba(216, 95, 101, 0.28);
}

.app-title {
  font-size: 28px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 8px;
  background: var(--gradient-primary);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

.app-subtitle {
  font-size: 14px;
  color: var(--text-secondary);
  margin: 0;
  font-weight: 400;
}

/* 登录表单 */
.login-form {
  margin-bottom: 20px;
}
.field-label { display: block; margin-bottom: 8px; color: var(--text-primary); font-size: 14px; font-weight: 700; }
.password-toggle { min-height: 44px; padding: 0 6px; border: 0; background: transparent; color: var(--text-primary); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.password-toggle:focus-visible { outline: 2px solid var(--text-primary); outline-offset: -3px; border-radius: 6px; }
.password-toggle:disabled { cursor: not-allowed; opacity: 0.6; }
.login-error { margin: 0 0 12px; padding: 12px 14px; border: 1px solid var(--border-color); border-radius: 12px; background: var(--bg-secondary); color: var(--text-primary); line-height: 1.5; overflow-wrap: anywhere; }
.login-success { padding: 18px; border: 1px solid var(--border-color); border-radius: 14px; background: var(--bg-secondary); color: var(--text-primary); line-height: 1.6; }
.login-success p { margin: 6px 0; color: var(--text-secondary); }
.login-success a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text-primary); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.login-success a:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.login-hint { margin: -8px 0 14px; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
.remember-hint { margin: -12px 0 18px; }
.footer-tips a:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 4px; border-radius: 2px; }

.login-options {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  margin: -4px 0 18px;
  color: var(--text-secondary);
}

.login-options :deep(.el-checkbox__label) {
  color: var(--text-secondary);
  font-weight: 500;
}

.login-options :deep(.el-checkbox__input.is-checked .el-checkbox__inner) {
  background-color: var(--primary-color);
  border-color: var(--primary-color);
}

.custom-input :deep(.el-input__wrapper) {
  border-radius: 12px;
  border: 2px solid var(--border-color);
  transition: all 0.3s ease;
  background: var(--bg-secondary);
}

.custom-input :deep(.el-input__wrapper:hover) {
  border-color: var(--primary-color);
  background: var(--bg-primary);
}

.custom-input :deep(.el-input__wrapper.is-focus) {
  border-color: var(--primary-color);
  background: var(--bg-primary);
  box-shadow: 0 0 0 3px rgba(216, 95, 101, 0.14);
}

.custom-input :deep(.el-input__inner) {
  height: 48px;
  font-size: 16px;
}

.custom-input :deep(.el-input__prefix-inner) {
  font-size: 18px;
  color: var(--primary-color);
}

/* 登录按钮 */
.login-btn {
  width: 100%;
  height: 48px;
  border-radius: 12px;
  font-size: 16px;
  font-weight: 600;
  background: var(--gradient-primary);
  border: none;
  transition: all 0.3s ease;
  margin-top: 8px;
}

.login-btn:hover {
  transform: translateY(-2px);
  box-shadow: 0 10px 26px rgba(216, 95, 101, 0.32);
}

.login-btn:active {
  transform: translateY(0);
}

/* 底部提示 */
.footer-tips {
  text-align: center;
  font-size: 14px;
  color: var(--text-secondary);
}

.footer-tips a {
  color: var(--primary-color);
  text-decoration: none;
  font-weight: 500;
  transition: color 0.3s ease;
}

.footer-tips a:hover {
  color: var(--secondary-color);
}

/* 响应式设计 */
@media (max-width: 480px) {
  .login-card {
    width: 90%;
    padding: 32px 24px;
    margin: 20px;
  }
  
  .app-title {
    font-size: 24px;
  }
  
  .logo-icon {
    width: 56px;
    height: 56px;
    font-size: 28px;
  }
}

/* 弹窗样式优化 */
:deep(.el-dialog) {
  border-radius: 16px;
  overflow: hidden;
}

:deep(.el-dialog__header) {
  background: var(--gradient-primary);
  color: white;
  padding: 20px 24px;
}

:deep(.el-dialog__title) {
  color: white;
  font-weight: 600;
}

:deep(.el-dialog__body) {
  padding: 24px;
}

:deep(.el-dialog__footer) {
  padding: 16px 24px 24px;
  border-top: 1px solid var(--border-color);
}

/* 表单验证样式 */
:deep(.el-form-item.is-error .el-input__wrapper) {
  border-color: #f56c6c;
  box-shadow: 0 0 0 3px rgba(245, 108, 108, 0.1);
}

:deep(.el-form-item__error) {
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  margin-top: 4px;
}
</style>
