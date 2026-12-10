import axios from 'axios'

const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '')
const TOKEN_STORAGE_KEY = 'foodsaver_token'

let unauthorizedHandler = null

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function isRememberedSession() {
  try {
    return Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  } catch {
    return false
  }
}

export function setStoredToken(token, remember = true) {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    sessionStorage.removeItem(TOKEN_STORAGE_KEY)
    if (token) {
      if (remember) {
        localStorage.setItem(TOKEN_STORAGE_KEY, token)
      } else {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token)
      }
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = getStoredToken()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  } else if (config.headers?.Authorization) {
    delete config.headers.Authorization
  }
  return config
})

const AUTH_PUBLIC_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/verify-reset-code',
  '/auth/reset-password',
])

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status
    const url = error?.config?.url || ''
    const isPublicAuth = AUTH_PUBLIC_PATHS.has(url) || url.endsWith('/auth/change-password')

    if (status === 401 && !isPublicAuth && typeof unauthorizedHandler === 'function') {
      unauthorizedHandler(error?.response?.data?.error || 'Your session has expired. Please log in again.')
    }
    return Promise.reject(error)
  }
)

export default api
