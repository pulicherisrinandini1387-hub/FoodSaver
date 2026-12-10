import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import api, {
  getStoredToken,
  isRememberedSession,
  setStoredToken,
  setUnauthorizedHandler,
} from './api'
import {
  AnimatedNumber,
  EyeIcon,
  FloatingFoodShowcase,
  FloatingHeaderAccents,
  PasswordStrengthMeter,
  Spinner,
} from './MotionPrimitives'

const Analytics = lazy(() => import('./Analytics'))
const WasteHistory = lazy(() => import('./WasteHistory'))

const CATEGORIES = ['Vegetables', 'Fruits', 'Dairy', 'Meat', 'Bakery', 'Other']
const WASTE_REASONS = ['Expired', 'Spoiled', 'Leftover', 'Damaged', 'Other']

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function createEmptyProductForm() {
  return {
    name: '',
    category: 'Vegetables',
    quantity: '1',
    purchase_date: getLocalDateString(),
    expiry_date: '',
  }
}

function validatePasswordClient(password) {
  if (!password || !password.trim()) {
    return 'Password is required.'
  }
  if (password.length < 8 || password.length > 128) {
    return 'Password must be between 8 and 128 characters.'
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include at least one letter and one number.'
  }
  return ''
}

function readStoredReminderIds(userId) {
  if (!userId) return []
  try {
    const raw = localStorage.getItem(`foodsaver_read_reminders_${userId}`)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeStoredReminderIds(userId, ids) {
  if (!userId) return
  try {
    localStorage.setItem(`foodsaver_read_reminders_${userId}`, JSON.stringify(ids))
  } catch {
    // Ignore storage failures
  }
}

function App() {
  // Authentication state: 'login' | 'register' | 'forgot' | 'verify' | 'reset' | 'reset_success'
  const [token, setToken] = useState(() => getStoredToken())
  const [currentUser, setCurrentUser] = useState(null)
  const [authChecking, setAuthChecking] = useState(() => Boolean(getStoredToken()))
  const [authMode, setAuthMode] = useState('login')
  const [authForm, setAuthForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    code: '',
  })
  const [rememberMe, setRememberMe] = useState(true)
  const [showAuthPassword, setShowAuthPassword] = useState(false)
  const [authLoading, setAuthLoading] = useState(false)
  const [resendingCode, setResendingCode] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')

  // Core inventory & navigation state
  const [products, setProducts] = useState([])
  const [page, setPage] = useState('Dashboard')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Product modal state
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(createEmptyProductForm)
  const [savingProduct, setSavingProduct] = useState(false)

  // Waste modal state
  const [wasteTarget, setWasteTarget] = useState(null)
  const [wasteForm, setWasteForm] = useState({ quantity: '', estimated_value: '0', reason: 'Expired' })
  const [submittingWaste, setSubmittingWaste] = useState(false)
  const [wasteFormError, setWasteFormError] = useState('')

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deletingProduct, setDeletingProduct] = useState(false)

  // Change password modal state
  const [showChangePassword, setShowChangePassword] = useState(false)
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmNewPassword: '',
  })
  const [showChangePwText, setShowChangePwText] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [changePasswordError, setChangePasswordError] = useState('')

  // Toast feedback state
  const [toast, setToast] = useState(null)

  // Notification states
  const [reminders, setReminders] = useState([])
  const [showNotifications, setShowNotifications] = useState(false)
  const [readReminderIds, setReadReminderIds] = useState([])
  const [reminderError, setReminderError] = useState('')
  const notificationRef = useRef(null)

  // Waste analytics data shared across Dashboard, Analytics, and Waste History
  const [wasteRecords, setWasteRecords] = useState([])
  const [wasteSummary, setWasteSummary] = useState({
    total_waste_records: 0,
    total_wasted_quantity: 0,
    total_estimated_loss: 0,
  })
  const [wasteLoading, setWasteLoading] = useState(false)
  const [wasteAnalyticsError, setWasteAnalyticsError] = useState('')

  const showToast = useCallback((message, type = 'success') => {
    setToast({ id: Date.now(), message, type })
  }, [])

  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  // Resend cooldown countdown for Forgot Password
  useEffect(() => {
    if (resendCooldown <= 0) return undefined
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendCooldown])

  const resetSessionState = useCallback((noticeMessage = '', errorMessage = '') => {
    setStoredToken(null)
    setToken(null)
    setCurrentUser(null)
    setProducts([])
    setReminders([])
    setReadReminderIds([])
    setWasteRecords([])
    setWasteSummary({ total_waste_records: 0, total_wasted_quantity: 0, total_estimated_loss: 0 })
    setPage('Dashboard')
    setMobileMenuOpen(false)
    setShowNotifications(false)
    setShowForm(false)
    setWasteTarget(null)
    setDeleteTarget(null)
    setShowChangePassword(false)
    setError('')
    setReminderError('')
    setWasteAnalyticsError('')
    setSearch('')
    setFilter('All')
    setAuthMode('login')
    setAuthError(errorMessage)
    setAuthNotice(noticeMessage)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler((message) => {
      resetSessionState('', message || 'Your session has expired. Please log in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [resetSessionState])

  const loadProducts = useCallback(async () => {
    try {
      const res = await api.get('/products')
      setProducts(Array.isArray(res.data) ? res.data : [])
      setError('')
    } catch {
      setError('Unable to connect to FoodSaver server.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadReminders = useCallback(async () => {
    try {
      const res = await api.get('/reminders')
      setReminders(Array.isArray(res.data) ? res.data : [])
      setReminderError('')
    } catch {
      setReminderError('Unable to load notifications.')
    }
  }, [])

  const loadWasteAnalytics = useCallback(async () => {
    setWasteLoading(true)
    try {
      const [recordsRes, summaryRes] = await Promise.all([
        api.get('/waste'),
        api.get('/waste/summary'),
      ])
      setWasteRecords(Array.isArray(recordsRes.data) ? recordsRes.data : [])
      setWasteSummary(summaryRes.data || {})
      setWasteAnalyticsError('')
    } catch (err) {
      console.error('Unable to load waste analytics:', err)
      setWasteAnalyticsError('Waste insights are currently unavailable.')
    } finally {
      setWasteLoading(false)
    }
  }, [])

  // Restore saved login session on initial load or token reset
  useEffect(() => {
    let active = true

    async function restoreSession() {
      if (!token) {
        if (active) setAuthChecking(false)
        return
      }
      if (currentUser) {
        if (active) setAuthChecking(false)
        return
      }

      try {
        const response = await api.get('/auth/me')
        if (!active) return
        setCurrentUser(response.data)
        setReadReminderIds(readStoredReminderIds(response.data?.id))
      } catch {
        if (!active) return
        setStoredToken(null)
        setToken(null)
        setCurrentUser(null)
      } finally {
        if (active) setAuthChecking(false)
      }
    }

    restoreSession()
    return () => {
      active = false
    }
  }, [token, currentUser])

  // Load and refresh authenticated user data (pauses polling when tab is hidden)
  useEffect(() => {
    if (!token || !currentUser) {
      return undefined
    }

    let cancelled = false
    async function refreshAll() {
      if (cancelled) return
      await Promise.all([loadProducts(), loadReminders(), loadWasteAnalytics()])
    }

    refreshAll()

    const interval = setInterval(() => {
      if (!document.hidden) {
        refreshAll()
      }
    }, 60000)

    function handleVisibilityChange() {
      if (!document.hidden) {
        refreshAll()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      cancelled = true
      clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [token, currentUser, loadProducts, loadReminders, loadWasteAnalytics])

  // Close notification popover on outside click and dismiss open overlays on Escape
  useEffect(() => {
    function handleDocumentMouseDown(event) {
      if (
        showNotifications &&
        notificationRef.current &&
        !notificationRef.current.contains(event.target)
      ) {
        setShowNotifications(false)
      }
    }

    function handleKeyDown(event) {
      if (event.key !== 'Escape') return
      if (showForm) setShowForm(false)
      if (wasteTarget) setWasteTarget(null)
      if (deleteTarget) setDeleteTarget(null)
      if (showChangePassword) setShowChangePassword(false)
      if (showNotifications) setShowNotifications(false)
      if (mobileMenuOpen) setMobileMenuOpen(false)
    }

    document.addEventListener('mousedown', handleDocumentMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleDocumentMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showNotifications, showForm, wasteTarget, deleteTarget, showChangePassword, mobileMenuOpen])

  function switchAuthMode(nextMode) {
    setAuthMode(nextMode)
    setAuthError('')
    setAuthNotice('')
    setShowAuthPassword(false)
  }

  async function handleResendCode() {
    if (resendingCode || resendCooldown > 0 || !authForm.email.trim()) return
    setAuthError('')
    setAuthNotice('')
    setResendingCode(true)
    try {
      const res = await api.post('/auth/forgot-password', {
        email: authForm.email.trim(),
      })
      setResendCooldown(60)
      setAuthNotice(res.data?.message || 'A new 6-digit reset code has been sent.')
    } catch (err) {
      setAuthError(err.response?.data?.error || 'Unable to resend reset code right now.')
    } finally {
      setResendingCode(false)
    }
  }

  async function handleAuthSubmit(event) {
    event.preventDefault()
    setAuthError('')
    setAuthNotice('')

    if (authMode === 'register') {
      const pwError = validatePasswordClient(authForm.password)
      if (pwError) {
        setAuthError(pwError)
        return
      }
      if (authForm.password !== authForm.confirmPassword) {
        setAuthError('Passwords do not match.')
        return
      }
    }

    if (authMode === 'verify') {
      const cleanCode = authForm.code.replace(/\s+/g, '')
      if (!/^\d{6}$/.test(cleanCode)) {
        setAuthError('Please enter the 6-digit reset code sent to your email.')
        return
      }
    }

    if (authMode === 'reset') {
      const cleanCode = authForm.code.replace(/\s+/g, '')
      if (!/^\d{6}$/.test(cleanCode)) {
        setAuthError('Reset code is missing or invalid. Please verify your code again.')
        return
      }
      const pwError = validatePasswordClient(authForm.password)
      if (pwError) {
        setAuthError(pwError)
        return
      }
      if (authForm.password !== authForm.confirmPassword) {
        setAuthError('New passwords do not match.')
        return
      }
    }

    setAuthLoading(true)
    try {
      if (authMode === 'forgot') {
        const res = await api.post('/auth/forgot-password', {
          email: authForm.email.trim(),
        })
        setAuthMode('verify')
        setResendCooldown(60)
        setAuthForm((prev) => ({ ...prev, password: '', confirmPassword: '', code: '' }))
        setAuthNotice(res.data?.message || 'Reset code sent. Check your inbox.')
        return
      }

      if (authMode === 'verify') {
        const res = await api.post('/auth/verify-reset-code', {
          email: authForm.email.trim(),
          code: authForm.code.replace(/\s+/g, ''),
        })
        setAuthMode('reset')
        setAuthForm((prev) => ({ ...prev, password: '', confirmPassword: '' }))
        setAuthNotice(res.data?.message || 'Code verified! Choose your new password below.')
        return
      }

      if (authMode === 'reset') {
        const res = await api.post('/auth/reset-password', {
          email: authForm.email.trim(),
          code: authForm.code.replace(/\s+/g, ''),
          new_password: authForm.password,
        })
        setAuthMode('reset_success')
        setAuthForm((prev) => ({
          ...prev,
          password: '',
          confirmPassword: '',
          code: '',
        }))
        setAuthNotice(res.data?.message || 'Password reset successfully!')
        return
      }

      const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login'
      const payload =
        authMode === 'register'
          ? {
              name: authForm.name.trim(),
              email: authForm.email.trim(),
              password: authForm.password,
            }
          : {
              email: authForm.email.trim(),
              password: authForm.password,
              remember_me: rememberMe,
            }

      const response = await api.post(endpoint, payload)
      const newToken = response.data.access_token
      const user = response.data.user
      const shouldRemember = authMode === 'register' ? true : rememberMe

      setStoredToken(newToken, shouldRemember)
      setLoading(true)
      setToken(newToken)
      setCurrentUser(user)
      setReadReminderIds(readStoredReminderIds(user?.id))
      setAuthForm({ name: '', email: '', password: '', confirmPassword: '', code: '' })
      setPage('Dashboard')
    } catch (err) {
      setAuthError(err.response?.data?.error || 'Unable to connect. Please try again.')
    } finally {
      setAuthLoading(false)
    }
  }

  function logout() {
    resetSessionState('You have been logged out.', '')
  }

  // Product modal actions
  function openAddForm() {
    setEditingId(null)
    setForm(createEmptyProductForm())
    setShowForm(true)
  }

  function openEditForm(product) {
    setEditingId(product.id)
    setForm({
      name: product.name,
      category: product.category || 'Other',
      quantity: String(product.quantity),
      purchase_date: product.purchase_date,
      expiry_date: product.expiry_date,
    })
    setShowForm(true)
  }

  async function saveProduct(e) {
    e.preventDefault()
    if (savingProduct) return

    const quantityNum = Number(form.quantity)
    if (!form.name.trim()) {
      showToast('Product name is required.', 'error')
      return
    }
    if (!Number.isFinite(quantityNum) || quantityNum <= 0) {
      showToast('Quantity must be greater than zero.', 'error')
      return
    }
    if (form.expiry_date < form.purchase_date) {
      showToast('Expiry date cannot be before purchase date.', 'error')
      return
    }

    const payload = {
      ...form,
      name: form.name.trim(),
      quantity: quantityNum,
    }

    setSavingProduct(true)
    try {
      if (editingId) {
        await api.put(`/products/${editingId}`, payload)
        showToast('Product updated successfully!')
      } else {
        await api.post('/products', payload)
        showToast('Product added successfully!')
      }

      setShowForm(false)
      setEditingId(null)
      setForm(createEmptyProductForm())

      await Promise.all([loadProducts(), loadReminders()])
    } catch (err) {
      showToast(err.response?.data?.error || 'Unable to save product.', 'error')
    } finally {
      setSavingProduct(false)
    }
  }

  function requestDeleteProduct(product) {
    setDeleteTarget(product)
  }

  async function confirmDeleteProduct() {
    if (!deleteTarget || deletingProduct) return
    setDeletingProduct(true)
    try {
      await api.delete(`/products/${deleteTarget.id}`)
      setDeleteTarget(null)
      await Promise.all([loadProducts(), loadReminders()])
      showToast('Product deleted successfully!')
    } catch (err) {
      showToast(err.response?.data?.error || 'Unable to delete product.', 'error')
    } finally {
      setDeletingProduct(false)
    }
  }

  function openWasteModal(product) {
    setWasteTarget(product)
    setWasteForm({
      quantity: String(product.quantity),
      estimated_value: '0',
      reason: product.days_left < 0 ? 'Expired' : 'Spoiled',
    })
    setWasteFormError('')
  }

  async function submitWasteForm(e) {
    e.preventDefault()
    if (!wasteTarget || submittingWaste) return
    setWasteFormError('')

    const wastedQuantity = Number(wasteForm.quantity)
    const estimatedValue = Number(wasteForm.estimated_value || 0)

    if (
      !Number.isFinite(wastedQuantity) ||
      wastedQuantity <= 0 ||
      wastedQuantity > Number(wasteTarget.quantity)
    ) {
      setWasteFormError(`Enter a quantity between 0.01 and ${wasteTarget.quantity}.`)
      return
    }

    if (!Number.isFinite(estimatedValue) || estimatedValue < 0) {
      setWasteFormError('Estimated value must be 0 or greater.')
      return
    }

    setSubmittingWaste(true)
    try {
      await api.post(`/products/${wasteTarget.id}/waste`, {
        quantity: wastedQuantity,
        estimated_value: estimatedValue,
        reason: wasteForm.reason.trim() || 'Expired',
      })

      setWasteTarget(null)
      showToast('Food waste recorded successfully! ♻️')
      await Promise.all([loadProducts(), loadReminders(), loadWasteAnalytics()])
    } catch (err) {
      setWasteFormError(err.response?.data?.error || 'Unable to record food waste.')
    } finally {
      setSubmittingWaste(false)
    }
  }

  function openChangePasswordModal() {
    setPasswordForm({ currentPassword: '', newPassword: '', confirmNewPassword: '' })
    setChangePasswordError('')
    setShowChangePwText(false)
    setShowChangePassword(true)
    setMobileMenuOpen(false)
  }

  async function submitChangePassword(e) {
    e.preventDefault()
    if (changingPassword) return
    setChangePasswordError('')

    const pwError = validatePasswordClient(passwordForm.newPassword)
    if (pwError) {
      setChangePasswordError(pwError)
      return
    }
    if (passwordForm.newPassword !== passwordForm.confirmNewPassword) {
      setChangePasswordError('New passwords do not match.')
      return
    }
    if (passwordForm.currentPassword === passwordForm.newPassword) {
      setChangePasswordError('New password must differ from your current password.')
      return
    }

    setChangingPassword(true)
    try {
      const res = await api.post('/auth/change-password', {
        current_password: passwordForm.currentPassword,
        new_password: passwordForm.newPassword,
      })
      if (res.data?.access_token) {
        setStoredToken(res.data.access_token, isRememberedSession())
        setToken(res.data.access_token)
      }
      setShowChangePassword(false)
      showToast(res.data?.message || 'Password changed successfully!')
    } catch (err) {
      setChangePasswordError(err.response?.data?.error || 'Unable to change password.')
    } finally {
      setChangingPassword(false)
    }
  }

  // Notification helpers
  const unreadCount = reminders.filter((item) => !readReminderIds.includes(item.id)).length

  function markAsRead(id) {
    setReadReminderIds((previous) => {
      const next = previous.includes(id) ? previous : [...previous, id]
      writeStoredReminderIds(currentUser?.id, next)
      return next
    })
  }

  function markAllAsRead() {
    const next = reminders.map((item) => item.id)
    setReadReminderIds(next)
    writeStoredReminderIds(currentUser?.id, next)
  }

  function handleReminderClick(item) {
    markAsRead(item.id)
    setShowNotifications(false)
    setPage('Expiry Alerts')
    setFilter(item.days_left < 0 ? 'Expired' : 'Expiring Soon')
    setSearch(item.name)
  }

  function getReminderMessage(daysLeft) {
    if (daysLeft < 0) return 'Expired'
    if (daysLeft === 0) return 'Expires today'
    if (daysLeft === 1) return 'Expires tomorrow'
    return `Expires in ${daysLeft} days`
  }

  const expiring = useMemo(
    () => products.filter((p) => p.days_left >= 0 && p.days_left <= 3),
    [products]
  )
  const expired = useMemo(() => products.filter((p) => p.days_left < 0), [products])
  const safe = useMemo(() => products.filter((p) => p.days_left > 3), [products])
  const expiringToday = useMemo(
    () => products.filter((p) => Number(p.days_left) === 0),
    [products]
  )
  const expiringTomorrow = useMemo(
    () => products.filter((p) => Number(p.days_left) === 1),
    [products]
  )

  const currentInventoryQuantity = useMemo(
    () => products.reduce((total, product) => total + Number(product.quantity || 0), 0),
    [products]
  )
  const totalWastedQuantity = Number(wasteSummary.total_wasted_quantity || 0)
  const wastePercentage =
    currentInventoryQuantity + totalWastedQuantity > 0
      ? (totalWastedQuantity / (currentInventoryQuantity + totalWastedQuantity)) * 100
      : 0

  const topWasteCategories = useMemo(() => {
    const wasteByCategory = wasteRecords.reduce((result, record) => {
      const category = record.category || 'Other'
      result[category] = (result[category] || 0) + Number(record.quantity || 0)
      return result
    }, {})
    return Object.entries(wasteByCategory)
      .map(([category, quantity]) => ({ category, quantity }))
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 4)
  }, [wasteRecords])

  const recentWasteRecords = useMemo(
    () =>
      [...wasteRecords]
        .sort((a, b) => new Date(b.wasted_at || 0) - new Date(a.wasted_at || 0))
        .slice(0, 5),
    [wasteRecords]
  )

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase()
    return products.filter((p) => {
      const matchesSearch =
        !query ||
        p.name.toLowerCase().includes(query) ||
        (p.category || '').toLowerCase().includes(query)

      if (page === 'Expiry Alerts') {
        const isAlertItem = p.days_left <= 3
        if (!isAlertItem) return false
        const matchesAlertFilter =
          filter === 'All' ||
          (filter === 'Expiring Soon' && p.days_left >= 0 && p.days_left <= 3) ||
          (filter === 'Expired' && p.days_left < 0)
        return matchesSearch && matchesAlertFilter
      }

      const matchesFilter =
        filter === 'All' ||
        (filter === 'Expiring Soon' && p.days_left >= 0 && p.days_left <= 3) ||
        (filter === 'Expired' && p.days_left < 0) ||
        (filter === 'Fresh' && p.days_left > 3)

      return matchesSearch && matchesFilter
    })
  }, [products, search, filter, page])

  const navItems = [
    { name: 'Dashboard', icon: '⌂' },
    { name: 'Inventory', icon: '▤' },
    { name: 'Expiry Alerts', icon: '◷' },
    { name: 'Analytics', icon: '▥' },
    { name: 'Waste History', icon: '♻' },
  ]

  function navigateTo(nextPage, nextFilter = 'All', nextSearch = '') {
    setPage(nextPage)
    setFilter(nextFilter)
    setSearch(nextSearch)
    setMobileMenuOpen(false)
  }

  const alertBadgeCount = expiring.length + expired.length

  if (authChecking) {
    return (
      <div className="fs-bg-aurora flex min-h-screen items-center justify-center">
        <div className="fs-auth-enter text-center">
          <div className="fs-food-badge-3d fs-float-slow mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-3xl">
            🌱
          </div>
          <p className="font-semibold text-[#123d2b]">Loading FoodSaver...</p>
        </div>
      </div>
    )
  }

  if (!token || !currentUser) {
    const isResetFlow =
      authMode === 'forgot' ||
      authMode === 'verify' ||
      authMode === 'reset' ||
      authMode === 'reset_success'

    const resetStepNumber =
      authMode === 'forgot' ? 1 : authMode === 'verify' ? 2 : 3

    const authHeading =
      authMode === 'login'
        ? 'Welcome back!'
        : authMode === 'register'
          ? 'Create your account'
          : authMode === 'forgot'
            ? 'Forgot your password?'
            : authMode === 'verify'
              ? 'Verify reset code'
              : authMode === 'reset'
                ? 'Create new password'
                : 'Password updated!'

    const authSubtitle =
      authMode === 'login'
        ? 'Log in to manage your food inventory and expiry reminders.'
        : authMode === 'register'
          ? 'Join FoodSaver and start reducing food waste.'
          : authMode === 'forgot'
            ? 'Enter your registered email address and we will send a single-use 6-digit code.'
            : authMode === 'verify'
              ? `Enter the 6-digit code sent to ${authForm.email || 'your email'}. Valid for 15 minutes.`
              : authMode === 'reset'
                ? 'Choose a strong new password for your FoodSaver account.'
                : 'Your password has been reset securely. You can now sign in.'

    return (
      <div className="fs-bg-aurora flex min-h-screen items-center justify-center p-4 sm:p-6">
        {/* Subtle ambient 3D background orbs */}
        <div
          aria-hidden="true"
          className="fs-aurora-orb -left-16 -top-16 h-64 w-64 bg-green-300/60"
        />
        <div
          aria-hidden="true"
          className="fs-aurora-orb -bottom-20 -right-16 h-72 w-72 bg-emerald-200/70"
          style={{ animationDelay: '-6s' }}
        />

        <div className="fs-auth-enter fs-glass relative z-10 grid w-full max-w-5xl overflow-hidden rounded-3xl border border-white/80 shadow-2xl md:grid-cols-2">
          {/* Left 3D Visual Hero Panel */}
          <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#123d2b] via-[#154c35] to-[#0d2e20] p-10 text-white md:flex">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-green-400/15 blur-2xl"
            />
            <div>
              <div className="mb-6 flex items-center gap-3">
                <div className="fs-food-badge-3d fs-float-slow flex h-14 w-14 items-center justify-center rounded-2xl text-3xl">
                  🌱
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-green-200">
                    FoodSaver
                  </p>
                  <p className="text-xs text-green-300/90">Smart Kitchen Platform</p>
                </div>
              </div>

              <h1 className="text-4xl font-bold leading-tight">
                Save food.
                <br />
                Save money.
                <br />
                Save the planet.
              </h1>
              <p className="mt-4 max-w-sm text-sm leading-6 text-green-100/90">
                Keep track of your groceries, stay ahead of expiry dates, and turn kitchen insights
                into less waste.
              </p>

              <FloatingFoodShowcase />
            </div>

            <div className="fs-glass-dark flex items-center justify-between rounded-2xl px-4 py-3 text-xs text-green-100">
              <span>Zero-waste kitchen companion</span>
              <span className="font-semibold text-[#d5f5dc]">♻️ Eco Smart</span>
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="bg-white/90 p-6 sm:p-10">
            <div className="mb-5 flex items-center justify-between md:hidden">
              <div className="flex items-center gap-3">
                <div className="fs-food-badge-3d flex h-11 w-11 items-center justify-center rounded-xl text-2xl">
                  🌱
                </div>
                <div>
                  <h1 className="text-xl font-bold text-[#123d2b]">FoodSaver</h1>
                  <p className="text-[11px] text-gray-500">Smart Food Management</p>
                </div>
              </div>
              <div className="flex gap-1.5 text-lg" aria-hidden="true">
                <span className="fs-float-slow inline-block">🥑</span>
                <span className="fs-float-alt inline-block">🍎</span>
              </div>
            </div>

            <p className="text-xs font-semibold uppercase tracking-wider text-green-700">
              {isResetFlow ? 'Account Recovery' : 'Welcome to FoodSaver'}
            </p>
            <h2 className="mt-1.5 text-2xl font-bold text-gray-900 sm:text-3xl">{authHeading}</h2>
            <p className="mt-2 text-sm text-gray-500">{authSubtitle}</p>

            {(authMode === 'login' || authMode === 'register') && (
              <div className="mt-6 grid grid-cols-2 rounded-xl bg-gray-100 p-1">
                <button
                  type="button"
                  onClick={() => switchAuthMode('login')}
                  className={`rounded-lg py-2.5 text-sm font-semibold transition ${
                    authMode === 'login' ? 'bg-white text-[#123d2b] shadow-sm' : 'text-gray-500'
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => switchAuthMode('register')}
                  className={`rounded-lg py-2.5 text-sm font-semibold transition ${
                    authMode === 'register'
                      ? 'bg-white text-[#123d2b] shadow-sm'
                      : 'text-gray-500'
                  }`}
                >
                  Register
                </button>
              </div>
            )}

            {isResetFlow && authMode !== 'reset_success' && (
              <div className="mt-5 grid grid-cols-3 gap-2" aria-label="Password reset steps">
                {[
                  { num: 1, label: '1. Email' },
                  { num: 2, label: '2. Verify' },
                  { num: 3, label: '3. Password' },
                ].map((step) => (
                  <div
                    key={step.num}
                    className={`rounded-xl px-2.5 py-2 text-center text-xs font-semibold transition ${
                      resetStepNumber === step.num
                        ? 'bg-[#123d2b] text-white shadow-sm'
                        : resetStepNumber > step.num
                          ? 'bg-green-100 text-green-800'
                          : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {step.label}
                  </div>
                ))}
              </div>
            )}

            {authMode === 'reset_success' ? (
              <div className="fs-view-enter mt-6 space-y-5 rounded-2xl border border-green-200 bg-green-50/80 p-6 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-green-600 text-2xl text-white shadow-md">
                  ✓
                </div>
                <div>
                  <p className="font-semibold text-green-900">
                    {authNotice || 'Your password has been reset successfully!'}
                  </p>
                  <p className="mt-1 text-xs text-green-700">
                    All older sessions have been signed out for your security.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => switchAuthMode('login')}
                  className="w-full rounded-xl bg-[#123d2b] px-4 py-3.5 font-semibold text-white shadow-lg shadow-green-900/15 transition hover:bg-[#1b563b]"
                >
                  Return to Login
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuthSubmit} className="fs-view-enter mt-6 space-y-4" key={authMode}>
                {authMode === 'register' && (
                  <label className="block text-sm font-medium text-gray-700">
                    Full name
                    <input
                      required
                      maxLength={100}
                      autoComplete="name"
                      value={authForm.name}
                      onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                      placeholder="Enter your name"
                      className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 outline-none transition focus:border-green-600 focus:ring-2 focus:ring-green-100"
                    />
                  </label>
                )}

                {(authMode === 'login' ||
                  authMode === 'register' ||
                  authMode === 'forgot') && (
                  <label className="block text-sm font-medium text-gray-700">
                    Email address
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={authForm.email}
                      onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                      placeholder="you@example.com"
                      className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 outline-none transition focus:border-green-600 focus:ring-2 focus:ring-green-100"
                    />
                  </label>
                )}

                {authMode === 'verify' && (
                  <div>
                    <div className="flex items-center justify-between text-xs text-gray-500">
                      <span>Sending to: <strong className="text-gray-800">{authForm.email}</strong></span>
                      <button
                        type="button"
                        onClick={() => switchAuthMode('forgot')}
                        className="font-semibold text-green-700 hover:underline"
                      >
                        Change email
                      </button>
                    </div>
                    <label className="mt-3 block text-sm font-medium text-gray-700">
                      6-digit verification code
                      <input
                        required
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="one-time-code"
                        value={authForm.code}
                        onChange={(e) =>
                          setAuthForm({
                            ...authForm,
                            code: e.target.value.replace(/\D/g, '').slice(0, 6),
                          })
                        }
                        placeholder="000000"
                        className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-center text-lg font-bold tracking-[0.35em] outline-none transition focus:border-green-600 focus:ring-2 focus:ring-green-100"
                      />
                    </label>
                  </div>
                )}

                {(authMode === 'login' || authMode === 'register' || authMode === 'reset') && (
                  <div>
                    <label
                      htmlFor="auth-password-input"
                      className="block text-sm font-medium text-gray-700"
                    >
                      {authMode === 'reset' ? 'New password' : 'Password'}
                    </label>
                    <div className="relative mt-2">
                      <input
                        id="auth-password-input"
                        required
                        type={showAuthPassword ? 'text' : 'password'}
                        minLength={authMode === 'login' ? 1 : 8}
                        maxLength={128}
                        autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                        value={authForm.password}
                        onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                        placeholder={
                          authMode === 'login'
                            ? 'Enter your password'
                            : '8+ chars with letters & numbers'
                        }
                        className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 pr-12 outline-none transition focus:border-green-600 focus:ring-2 focus:ring-green-100"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAuthPassword((v) => !v)}
                        aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800"
                      >
                        <EyeIcon visible={showAuthPassword} />
                      </button>
                    </div>

                    {authMode === 'login' && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-gray-600">
                          <input
                            type="checkbox"
                            checked={rememberMe}
                            onChange={(e) => setRememberMe(e.target.checked)}
                            className="h-4 w-4 rounded accent-[#17613d]"
                          />
                          Remember me
                        </label>
                        <button
                          type="button"
                          onClick={() => switchAuthMode('forgot')}
                          className="text-xs font-semibold text-green-700 hover:underline"
                        >
                          Forgot password?
                        </button>
                      </div>
                    )}

                    {(authMode === 'register' || authMode === 'reset') && (
                      <PasswordStrengthMeter password={authForm.password} />
                    )}
                  </div>
                )}

                {(authMode === 'register' || authMode === 'reset') && (
                  <label className="block text-sm font-medium text-gray-700">
                    {authMode === 'reset' ? 'Confirm new password' : 'Confirm password'}
                    <input
                      required
                      type={showAuthPassword ? 'text' : 'password'}
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      value={authForm.confirmPassword}
                      onChange={(e) =>
                        setAuthForm({ ...authForm, confirmPassword: e.target.value })
                      }
                      placeholder="Re-enter your password"
                      className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 outline-none transition focus:border-green-600 focus:ring-2 focus:ring-green-100"
                    />
                  </label>
                )}

                {authNotice && (
                  <p
                    role="status"
                    className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"
                  >
                    {authNotice}
                  </p>
                )}

                {authError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    {authError}
                  </p>
                )}

                <button
                  disabled={authLoading}
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#123d2b] px-4 py-3.5 font-semibold text-white shadow-lg shadow-green-900/15 transition hover:bg-[#1b563b] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {authLoading && <Spinner />}
                  <span>
                    {authLoading
                      ? authMode === 'login'
                        ? 'Signing in...'
                        : 'Please wait...'
                      : authMode === 'login'
                        ? 'Login to FoodSaver'
                        : authMode === 'register'
                          ? 'Create account'
                          : authMode === 'forgot'
                            ? 'Send 6-digit reset code'
                            : authMode === 'verify'
                              ? 'Verify reset code'
                              : 'Reset password'}
                  </span>
                </button>
              </form>
            )}

            {authMode === 'login' && (
              <p className="mt-5 text-center text-xs text-gray-500">
                New to FoodSaver?{' '}
                <button
                  type="button"
                  onClick={() => switchAuthMode('register')}
                  className="font-semibold text-green-700 hover:underline"
                >
                  Create an account
                </button>
              </p>
            )}

            {authMode === 'register' && (
              <p className="mt-5 text-center text-xs text-gray-500">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchAuthMode('login')}
                  className="font-semibold text-green-700 hover:underline"
                >
                  Sign in here
                </button>
              </p>
            )}

            {isResetFlow && authMode !== 'reset_success' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-green-700">
                <button
                  type="button"
                  onClick={() => switchAuthMode('login')}
                  className="hover:underline"
                >
                  ← Back to login
                </button>
                {authMode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('verify')
                      setAuthError('')
                      setAuthNotice('')
                    }}
                    className="hover:underline"
                  >
                    Already have a code?
                  </button>
                )}
                {authMode === 'verify' && (
                  <button
                    type="button"
                    disabled={resendingCode || resendCooldown > 0}
                    onClick={handleResendCode}
                    className="hover:underline disabled:text-gray-400 disabled:no-underline"
                  >
                    {resendingCode
                      ? 'Sending...'
                      : resendCooldown > 0
                        ? `Resend code in ${resendCooldown}s`
                        : 'Resend reset code'}
                  </button>
                )}
              </div>
            )}

            <p className="mt-6 text-center text-xs leading-5 text-gray-400">
              Your inventory and food waste records are private to your account.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const sidebarBody = (
    <>
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="fs-food-badge-3d flex h-11 w-11 items-center justify-center rounded-xl text-2xl">
            🌱
          </div>
          <div>
            <h1 className="text-xl font-bold">FoodSaver</h1>
            <p className="text-xs text-green-200">Smart Food Management</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-lg px-2.5 py-1.5 text-lg text-green-100 hover:bg-white/10 md:hidden"
        >
          ✕
        </button>
      </div>

      <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-green-300">
        Workspace
      </p>

      <nav className="flex flex-col gap-1.5">
        {navItems.map((item) => (
          <button
            key={item.name}
            type="button"
            onClick={() => navigateTo(item.name, 'All', '')}
            className={`flex items-center gap-3 rounded-xl px-4 py-3 text-left text-sm transition ${
              page === item.name
                ? 'bg-[#d5f5dc] font-semibold text-[#123d2b] shadow-sm'
                : 'text-green-100 hover:bg-white/10'
            }`}
          >
            <span className="text-lg">{item.icon}</span>
            <span>{item.name}</span>

            {item.name === 'Expiry Alerts' && alertBadgeCount > 0 && (
              <span className="ml-auto rounded-full bg-orange-400 px-2 py-0.5 text-xs font-semibold text-white">
                {alertBadgeCount}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="fs-glass-dark mt-8 rounded-2xl p-4">
        <p className="text-sm font-semibold">Reduce food waste 🌍</p>
        <p className="mt-2 text-xs leading-5 text-green-100">
          Track your food, manage expiry dates and make every meal count.
        </p>
      </div>

      <div className="mt-auto border-t border-white/15 pt-5">
        <p className="truncate text-sm font-semibold">{currentUser.name}</p>
        <p className="mt-1 truncate text-xs text-green-200">{currentUser.email}</p>
        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={openChangePasswordModal}
            className="w-full rounded-xl border border-white/20 px-4 py-2.5 text-left text-sm font-medium text-green-100 transition hover:bg-white/10"
          >
            🔑 Change password
          </button>
          <button
            type="button"
            onClick={logout}
            className="w-full rounded-xl border border-white/20 px-4 py-2.5 text-left text-sm font-medium text-green-100 transition hover:bg-white/10"
          >
            ↪ Log out
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div className="fs-bg-dashboard min-h-screen bg-[#f5f8f5] text-[#20382b] md:flex">
      {/* MOBILE TOP BAR */}
      <div className="sticky top-0 z-30 flex items-center justify-between bg-[#123d2b] px-4 py-3 text-white shadow-md md:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/20 text-lg hover:bg-white/10"
          >
            ☰
          </button>
          <span className="fs-food-badge-3d flex h-9 w-9 items-center justify-center rounded-xl text-xl">
            🌱
          </span>
          <div>
            <p className="text-base font-bold leading-tight">FoodSaver</p>
            <p className="text-[11px] text-green-200">{page}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={openAddForm}
          className="rounded-xl bg-[#d5f5dc] px-3.5 py-2 text-xs font-bold text-[#123d2b]"
        >
          + Add
        </button>
      </div>

      {/* MOBILE DRAWER OVERLAY */}
      {mobileMenuOpen && (
        <div className="fs-modal-backdrop fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/45"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto bg-[#123d2b] p-5 text-white shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
      )}

      {/* DESKTOP & TABLET SIDEBAR */}
      <aside className="hidden md:fixed md:inset-y-0 md:flex md:h-screen md:w-64 md:flex-col md:overflow-y-auto md:bg-[#123d2b] md:p-5 md:text-white">
        {sidebarBody}
      </aside>

      {/* MAIN CONTENT */}
      <main className="min-w-0 flex-1 p-4 sm:p-6 md:ml-64 md:p-7 lg:p-9">
        {/* HEADER */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8 sm:gap-4">
          <div className="flex items-center gap-4">
            <div>
              <p className="text-sm text-gray-500">Food management / {page}</p>

              <h2 className="mt-1 text-2xl font-bold sm:text-3xl">
                {page === 'Dashboard' ? 'Good day! 👋' : page}
              </h2>

              <p className="mt-2 text-sm text-gray-500">
                Here's what's happening with your food inventory.
              </p>
            </div>
            <FloatingHeaderAccents />
          </div>

          {/* NOTIFICATION BELL AND ADD BUTTON */}
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start sm:gap-3">
            <div className="relative" ref={notificationRef}>
              <button
                type="button"
                onClick={() => setShowNotifications((v) => !v)}
                className="relative flex h-12 w-12 items-center justify-center rounded-xl border border-gray-200 bg-white text-xl shadow-sm transition hover:-translate-y-0.5 hover:bg-green-50"
                aria-label="Notifications"
                aria-expanded={showNotifications}
              >
                🔔
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white shadow-sm">
                    {unreadCount}
                  </span>
                )}
              </button>

              {/* NOTIFICATION DROPDOWN */}
              {showNotifications && (
                <div className="fs-popover-enter fixed inset-x-3 top-20 z-40 rounded-2xl border border-gray-200 bg-white p-4 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-14 sm:w-80">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-gray-800">Notifications</h3>
                      <p className="text-xs text-gray-500">Your food expiry reminders</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      aria-label="Close notifications"
                      className="rounded-lg px-2 py-1 text-gray-400 hover:bg-gray-100"
                    >
                      ✕
                    </button>
                  </div>

                  {reminders.length > 0 && (
                    <button
                      type="button"
                      onClick={markAllAsRead}
                      className="mb-3 text-xs font-semibold text-green-700 hover:underline"
                    >
                      Mark all as read
                    </button>
                  )}

                  {reminderError && (
                    <p className="rounded-lg bg-red-50 p-3 text-xs text-red-600">
                      {reminderError}
                    </p>
                  )}

                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {reminders.length === 0 && !reminderError && (
                      <div className="py-8 text-center">
                        <p className="text-3xl">🌿</p>
                        <p className="mt-2 text-sm font-medium text-gray-700">All clear!</p>
                        <p className="mt-1 text-xs text-gray-500">
                          No expiry reminders right now.
                        </p>
                      </div>
                    )}

                    {reminders.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleReminderClick(item)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          readReminderIds.includes(item.id)
                            ? 'border-gray-100 bg-white hover:bg-gray-50'
                            : 'border-orange-100 bg-orange-50 hover:bg-orange-100/70'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span className="text-xl">{item.days_left < 0 ? '🚨' : '⏰'}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-gray-800">
                              {item.name}
                            </p>
                            <p
                              className={`mt-1 text-xs font-medium ${
                                item.days_left < 0 ? 'text-red-600' : 'text-orange-600'
                              }`}
                            >
                              {getReminderMessage(item.days_left)}
                            </p>
                            <p className="mt-1 text-xs text-gray-500">
                              Expiry date: {item.expiry_date}
                            </p>
                          </div>
                          {!readReminderIds.includes(item.id) && (
                            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-green-600" />
                          )}
                        </div>
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowNotifications(false)
                      navigateTo('Expiry Alerts', 'All', '')
                    }}
                    className="mt-3 w-full rounded-xl bg-[#17613d] py-3 text-sm font-semibold text-white hover:bg-[#104b2e]"
                  >
                    View all expiry alerts
                  </button>
                </div>
              )}
            </div>

            {/* ADD PRODUCT BUTTON */}
            <button
              type="button"
              onClick={openAddForm}
              className="rounded-xl bg-[#17613d] px-5 py-3 text-sm font-semibold text-white shadow-md shadow-green-900/15 transition hover:-translate-y-0.5 hover:bg-[#104b2e]"
            >
              + Add Product
            </button>
          </div>
        </header>

        {/* TOAST BANNER */}
        {toast && (
          <div
            role="status"
            className={`fs-toast-enter mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium shadow-sm ${
              toast.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-green-200 bg-green-50 text-green-800'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded px-2 py-0.5 text-xs opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {/* ERROR MESSAGE */}
        {error && (
          <div role="alert" className="mb-5 rounded-xl bg-red-100 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* DASHBOARD STATISTICS */}
        <section className="fs-perspective mb-7 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <Stat
            icon="📦"
            title="Total Products"
            value={products.length}
            note="Products in inventory"
          />
          <Stat
            icon="⏳"
            title="Expiring Soon"
            value={expiring.length}
            note="Within the next 3 days"
          />
          <Stat
            icon="⚠️"
            title="Expired Items"
            value={expired.length}
            note="Check these products"
          />
          <Stat
            icon="🌿"
            title="Fresh Products"
            value={safe.length}
            note="More than 3 days remaining"
          />
        </section>

        {/* SECTION VIEW WITH SMOOTH TRANSITION */}
        <div key={page} className="fs-view-enter">
          {/* DASHBOARD PAGE */}
          {page === 'Dashboard' && (
            <>
              <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
                <section className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <div className="mb-5 flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold">Recent Inventory</h3>
                      <p className="mt-1 text-sm text-gray-500">Your latest saved products</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => navigateTo('Inventory', 'All', '')}
                      className="text-sm font-semibold text-green-700 hover:underline"
                    >
                      View all →
                    </button>
                  </div>

                  <ProductTable
                    products={products.slice(0, 5)}
                    loading={loading}
                    onEdit={openEditForm}
                    onDelete={requestDeleteProduct}
                    onMarkAsWasted={openWasteModal}
                  />
                </section>

                <section className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <h3 className="text-lg font-bold">Expiry Overview</h3>
                  <p className="mt-1 text-sm text-gray-500">Products that need attention</p>

                  <div className="mt-6 space-y-4">
                    <ExpiryRow
                      label="Expired"
                      value={expired.length}
                      color="bg-red-500"
                      total={products.length}
                    />
                    <ExpiryRow
                      label="Expires today"
                      value={expiringToday.length}
                      color="bg-rose-400"
                      total={products.length}
                    />
                    <ExpiryRow
                      label="Expires tomorrow"
                      value={expiringTomorrow.length}
                      color="bg-amber-400"
                      total={products.length}
                    />
                    <ExpiryRow
                      label="Expiring soon"
                      value={expiring.length}
                      color="bg-orange-400"
                      total={products.length}
                    />
                    <ExpiryRow
                      label="Fresh"
                      value={safe.length}
                      color="bg-green-600"
                      total={products.length}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateTo('Expiry Alerts', 'All', '')}
                    className="mt-7 w-full rounded-xl border border-green-200 py-3 text-sm font-semibold text-green-800 transition hover:bg-green-50"
                  >
                    View expiry alerts
                  </button>
                </section>
              </div>

              {/* ADVANCED DASHBOARD INSIGHTS */}
              <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
                <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <p className="text-sm font-medium text-gray-500">Total food wasted</p>
                  <p className="mt-2 text-2xl font-bold text-red-700 sm:text-3xl">
                    <AnimatedNumber value={totalWastedQuantity} decimals={2} />
                  </p>
                  <p className="mt-1 text-xs text-gray-400">Quantity recorded in Waste History</p>
                </div>

                <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <p className="text-sm font-medium text-gray-500">Estimated financial loss</p>
                  <p className="mt-2 text-2xl font-bold text-orange-700 sm:text-3xl">
                    <AnimatedNumber
                      value={Number(wasteSummary.total_estimated_loss || 0)}
                      decimals={2}
                      prefix="₹"
                    />
                  </p>
                  <p className="mt-1 text-xs text-gray-400">Based on your recorded waste values</p>
                </div>

                <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:col-span-2 sm:p-6 lg:col-span-1">
                  <p className="text-sm font-medium text-gray-500">Estimated waste rate</p>
                  <p className="mt-2 text-2xl font-bold text-green-700 sm:text-3xl">
                    <AnimatedNumber value={wastePercentage} decimals={1} suffix="%" />
                  </p>
                  <p className="mt-1 text-xs text-gray-400">
                    Wasted quantity compared with recorded plus remaining stock
                  </p>
                </div>
              </section>

              <section className="mt-6 grid gap-6 xl:grid-cols-2">
                <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <h3 className="text-lg font-bold">Top wasted categories</h3>
                  <p className="mt-1 text-sm text-gray-500">
                    Categories contributing the most recorded waste
                  </p>

                  {topWasteCategories.length > 0 ? (
                    <div className="mt-5 space-y-4">
                      {topWasteCategories.map((item) => {
                        const maxQuantity = topWasteCategories[0].quantity || 1
                        const width = (item.quantity / maxQuantity) * 100
                        return (
                          <div key={item.category}>
                            <div className="mb-2 flex justify-between gap-3 text-sm">
                              <span className="font-medium text-gray-700">{item.category}</span>
                              <span className="text-gray-500">{item.quantity.toFixed(2)}</span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                              <div
                                className="h-full rounded-full bg-orange-400 transition-all duration-500"
                                style={{ width: `${width}%` }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-gray-400">
                      No category waste data yet.
                    </p>
                  )}
                </div>

                <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold">Recent waste activity</h3>
                      <p className="mt-1 text-sm text-gray-500">Your latest recorded waste entries</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo('Waste History')}
                      className="text-sm font-semibold text-green-700 hover:underline"
                    >
                      View all →
                    </button>
                  </div>

                  {wasteAnalyticsError && (
                    <p className="mt-4 rounded-lg bg-red-50 p-3 text-xs text-red-600">
                      {wasteAnalyticsError}
                    </p>
                  )}

                  {recentWasteRecords.length > 0 ? (
                    <div className="mt-4 divide-y divide-gray-100">
                      {recentWasteRecords.map((record) => (
                        <div key={record.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-gray-800">
                              {record.product_name}
                            </p>
                            <p className="mt-1 text-xs text-gray-500">
                              {record.category || 'Other'} · {record.reason || 'Waste recorded'}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-sm font-semibold text-red-700">
                              -{Number(record.quantity || 0).toFixed(2)}
                            </p>
                            <p className="text-xs text-gray-400">
                              {record.wasted_at
                                ? new Date(record.wasted_at).toLocaleDateString()
                                : 'Date unavailable'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-gray-400">
                      No waste activity recorded yet.
                    </p>
                  )}
                </div>
              </section>
            </>
          )}

          {/* INVENTORY AND EXPIRY ALERTS */}
          {(page === 'Inventory' || page === 'Expiry Alerts') && (
            <section className="fs-glass rounded-2xl border border-gray-100 p-4 sm:p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold">
                    {page === 'Inventory' ? 'All Products' : 'Products Needing Attention'}
                  </h3>
                  <p className="mt-1 text-sm text-gray-500">
                    {page === 'Inventory'
                      ? 'Search and filter your inventory'
                      : 'Expired items and items expiring within 3 days'}
                  </p>
                </div>

                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search products..."
                  aria-label="Search products"
                  className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none focus:border-green-600 sm:w-64"
                />
              </div>

              <div className="mb-5 flex flex-wrap gap-2">
                {(page === 'Expiry Alerts'
                  ? ['All', 'Expiring Soon', 'Expired']
                  : ['All', 'Fresh', 'Expiring Soon', 'Expired']
                ).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                      filter === f
                        ? 'bg-[#17613d] text-white shadow-sm'
                        : 'bg-gray-100 text-gray-600 hover:bg-green-50'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              <ProductTable
                products={filteredProducts}
                loading={loading}
                emptyText={
                  page === 'Expiry Alerts'
                    ? 'No expired or soon-to-expire products right now!'
                    : 'No products found. Add your first product!'
                }
                onEdit={openEditForm}
                onDelete={requestDeleteProduct}
                onMarkAsWasted={openWasteModal}
              />
            </section>
          )}

          {/* ANALYTICS PAGE */}
          {page === 'Analytics' && (
            <Suspense
              fallback={
                <div className="fs-glass rounded-2xl border border-gray-100 p-10 text-center text-gray-500">
                  Loading analytics...
                </div>
              }
            >
              <Analytics
                products={products}
                wasteRecords={wasteRecords}
                wasteSummary={wasteSummary}
                loadingWaste={wasteLoading}
                wasteError={wasteAnalyticsError}
                onRefreshWaste={loadWasteAnalytics}
              />
            </Suspense>
          )}

          {/* WASTE HISTORY PAGE */}
          {page === 'Waste History' && (
            <Suspense
              fallback={
                <div className="fs-glass rounded-2xl border border-gray-100 p-10 text-center text-gray-500">
                  Loading waste history...
                </div>
              }
            >
              <WasteHistory
                wasteRecords={wasteRecords}
                wasteSummary={wasteSummary}
                loadingWaste={wasteLoading}
                wasteError={wasteAnalyticsError}
                onRefreshWaste={loadWasteAnalytics}
              />
            </Suspense>
          )}
        </div>

        {/* FOOTER */}
        <footer className="mt-8 text-center text-xs text-gray-400">
          FoodSaver © 2026 · Manage food. Reduce waste. 🌱
        </footer>
      </main>

      {/* ADD / EDIT PRODUCT MODAL */}
      {showForm && (
        <div
          className="fs-modal-backdrop fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/45 p-2 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowForm(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-modal-title"
            className="fs-modal-panel my-auto max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-6 flex items-center justify-between">
              <div>
                <h3 id="product-modal-title" className="text-xl font-bold">
                  {editingId ? 'Edit Product' : 'Add new product'}
                </h3>
                <p className="mt-1 text-sm text-gray-500">Enter your food item details.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label="Close product modal"
                className="rounded-lg px-3 py-2 text-gray-500 hover:bg-gray-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={saveProduct} className="space-y-4">
              <Field label="Product name">
                <input
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Milk"
                  className="field"
                />
              </Field>

              <Field label="Category">
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="field"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Quantity">
                <input
                  required
                  type="number"
                  min="0.01"
                  step="any"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className="field"
                />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Purchase date">
                  <input
                    required
                    type="date"
                    value={form.purchase_date}
                    onChange={(e) => setForm({ ...form, purchase_date: e.target.value })}
                    className="field"
                  />
                </Field>

                <Field label="Expiry date">
                  <input
                    required
                    type="date"
                    min={form.purchase_date}
                    value={form.expiry_date}
                    onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
                    className="field"
                  />
                </Field>
              </div>

              <button
                type="submit"
                disabled={savingProduct}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#17613d] py-3 font-semibold text-white transition hover:bg-[#104b2e] disabled:opacity-60"
              >
                {savingProduct && <Spinner />}
                <span>
                  {savingProduct
                    ? 'Saving...'
                    : editingId
                      ? 'Update Product'
                      : 'Save Product'}
                </span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* RECORD FOOD WASTE MODAL */}
      {wasteTarget && (
        <div
          className="fs-modal-backdrop fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/45 p-2 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWasteTarget(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="waste-modal-title"
            className="fs-modal-panel my-auto max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 id="waste-modal-title" className="text-xl font-bold">
                  Record Food Waste
                </h3>
                <p className="mt-1 text-sm text-gray-500">
                  {wasteTarget.name} · Available: {wasteTarget.quantity}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWasteTarget(null)}
                aria-label="Close waste modal"
                className="rounded-lg px-3 py-2 text-gray-500 hover:bg-gray-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={submitWasteForm} className="space-y-4">
              <Field label={`Wasted quantity (max ${wasteTarget.quantity})`}>
                <input
                  required
                  type="number"
                  min="0.01"
                  max={wasteTarget.quantity}
                  step="any"
                  value={wasteForm.quantity}
                  onChange={(e) => setWasteForm({ ...wasteForm, quantity: e.target.value })}
                  className="field"
                />
              </Field>

              <Field label="Estimated financial value (₹)">
                <input
                  required
                  type="number"
                  min="0"
                  step="any"
                  value={wasteForm.estimated_value}
                  onChange={(e) =>
                    setWasteForm({ ...wasteForm, estimated_value: e.target.value })
                  }
                  className="field"
                />
              </Field>

              <div>
                <Field label="Reason for waste">
                  <input
                    required
                    maxLength={200}
                    value={wasteForm.reason}
                    onChange={(e) => setWasteForm({ ...wasteForm, reason: e.target.value })}
                    className="field"
                  />
                </Field>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {WASTE_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setWasteForm({ ...wasteForm, reason: r })}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        wasteForm.reason === r
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {wasteFormError && (
                <p role="alert" className="rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">
                  {wasteFormError}
                </p>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setWasteTarget(null)}
                  className="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingWaste}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-600 py-3 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
                >
                  {submittingWaste && <Spinner />}
                  <span>{submittingWaste ? 'Recording...' : 'Record Waste'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fs-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
            className="fs-modal-panel w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h3 id="delete-modal-title" className="text-lg font-bold text-gray-900">
              Delete product?
            </h3>
            <p className="mt-2 text-sm text-gray-600">
              Are you sure you want to remove <strong>{deleteTarget.name}</strong> from your
              inventory?
            </p>
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingProduct}
                onClick={confirmDeleteProduct}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deletingProduct && <Spinner />}
                <span>{deletingProduct ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CHANGE PASSWORD MODAL */}
      {showChangePassword && (
        <div
          className="fs-modal-backdrop fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/45 p-2 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowChangePassword(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-password-title"
            className="fs-modal-panel my-auto max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 id="change-password-title" className="text-xl font-bold">
                  Change Password
                </h3>
                <p className="mt-1 text-sm text-gray-500">Update your FoodSaver account password.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowChangePassword(false)}
                aria-label="Close change password modal"
                className="rounded-lg px-3 py-2 text-gray-500 hover:bg-gray-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={submitChangePassword} className="space-y-4">
              <Field label="Current password">
                <input
                  required
                  type={showChangePwText ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={passwordForm.currentPassword}
                  onChange={(e) =>
                    setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
                  }
                  className="field"
                />
              </Field>

              <div>
                <Field label="New password">
                  <input
                    required
                    type={showChangePwText ? 'text' : 'password'}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={passwordForm.newPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, newPassword: e.target.value })
                    }
                    placeholder="8+ chars with letters & numbers"
                    className="field"
                  />
                </Field>
                <PasswordStrengthMeter password={passwordForm.newPassword} />
              </div>

              <Field label="Confirm new password">
                <input
                  required
                  type={showChangePwText ? 'text' : 'password'}
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={passwordForm.confirmNewPassword}
                  onChange={(e) =>
                    setPasswordForm({ ...passwordForm, confirmNewPassword: e.target.value })
                  }
                  className="field"
                />
              </Field>

              <label className="flex items-center gap-2 text-xs font-medium text-gray-600">
                <input
                  type="checkbox"
                  checked={showChangePwText}
                  onChange={(e) => setShowChangePwText(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#17613d]"
                />
                Show passwords
              </label>

              {changePasswordError && (
                <p role="alert" className="rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">
                  {changePasswordError}
                </p>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowChangePassword(false)}
                  className="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={changingPassword}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#17613d] py-3 text-sm font-semibold text-white hover:bg-[#104b2e] disabled:opacity-60"
                >
                  {changingPassword && <Spinner />}
                  <span>{changingPassword ? 'Updating...' : 'Update Password'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// STAT CARD WITH 3D HOVER & ANIMATED COUNTER
function Stat({ icon, title, value, note }) {
  return (
    <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-gray-500 sm:text-sm">{title}</p>
        <span className="fs-food-badge-3d flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg sm:h-10 sm:w-10 sm:text-xl">
          {icon}
        </span>
      </div>
      <p className="mt-3 text-2xl font-bold sm:text-3xl">
        <AnimatedNumber value={value} />
      </p>
      <p className="mt-1 text-xs text-gray-400">{note}</p>
    </div>
  )
}

// PRODUCT TABLE (cards on mobile/narrow tablet, full table on md+)
function ProductTable({
  products,
  loading,
  emptyText = 'No products found. Add your first product!',
  onEdit,
  onDelete,
  onMarkAsWasted,
}) {
  if (loading) {
    return <p className="py-8 text-center text-sm text-gray-500">Loading inventory...</p>
  }

  if (!products.length) {
    return <p className="py-8 text-center text-sm text-gray-500">{emptyText}</p>
  }

  return (
    <>
      {/* Mobile / narrow tablet card layout */}
      <div className="space-y-3 md:hidden">
        {products.map((p) => (
          <div key={p.id} className="rounded-xl border border-gray-100 bg-gray-50/70 p-4 shadow-2xs">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold text-gray-900">{p.name}</p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {p.category || 'Other'} · Qty {p.quantity}
                </p>
              </div>
              <Status status={p.status} />
            </div>
            <p className="mt-2 text-xs text-gray-500">Expiry: {p.expiry_date}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onEdit(p)}
                className="flex-1 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => onMarkAsWasted(p)}
                disabled={Number(p.quantity) <= 0}
                className="flex-1 rounded-lg bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-700 hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                ♻ Waste
              </button>
              <button
                type="button"
                onClick={() => onDelete(p)}
                className="flex-1 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop table layout */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[660px] text-left text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-400">
              <th className="px-3 py-3">Product</th>
              <th className="px-3 py-3">Category</th>
              <th className="px-3 py-3">Quantity</th>
              <th className="px-3 py-3">Expiry date</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-b border-gray-100 transition-colors last:border-0 hover:bg-green-50/50">
                <td className="px-3 py-4 font-semibold">{p.name}</td>
                <td className="px-3 py-4 text-gray-500">{p.category}</td>
                <td className="px-3 py-4">{p.quantity}</td>
                <td className="px-3 py-4">{p.expiry_date}</td>
                <td className="px-3 py-4">
                  <Status status={p.status} />
                </td>
                <td className="px-3 py-4">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onEdit(p)}
                      className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onMarkAsWasted(p)}
                      disabled={Number(p.quantity) <= 0}
                      className="rounded-lg bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-700 hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      ♻ Waste
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(p)}
                      className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// PRODUCT STATUS
function Status({ status }) {
  const styles = {
    expired: 'bg-red-50 text-red-700',
    expiring_soon: 'bg-orange-50 text-orange-700',
    active: 'bg-green-50 text-green-700',
  }

  const labels = {
    expired: 'Expired',
    expiring_soon: 'Expiring soon',
    active: 'Fresh',
  }

  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${
        styles[status] || styles.active
      }`}
    >
      {labels[status] || status}
    </span>
  )
}

// EXPIRY OVERVIEW ROW
function ExpiryRow({ label, value, color, total }) {
  const percentage = total ? (value / total) * 100 : 0

  return (
    <div>
      <div className="mb-2 flex justify-between text-sm">
        <span className="text-gray-600">{label}</span>
        <strong>{value}</strong>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-gray-100">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  )
}

// FORM FIELD
function Field({ label, children }) {
  return (
    <label className="block text-sm font-medium text-gray-700">
      {label}
      {children}
    </label>
  )
}

export default App
