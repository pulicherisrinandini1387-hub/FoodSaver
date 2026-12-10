import { useEffect, useRef, useState } from 'react'

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function AnimatedNumber({
  value = 0,
  decimals = 0,
  prefix = '',
  suffix = '',
  duration = 620,
}) {
  const numericTarget = Number.isFinite(Number(value)) ? Number(value) : 0
  const [displayValue, setDisplayValue] = useState(numericTarget)
  const previousRef = useRef(numericTarget)

  useEffect(() => {
    const startValue = previousRef.current
    const target = numericTarget

    if (prefersReducedMotion() || startValue === target) {
      previousRef.current = target
      setDisplayValue(target)
      return undefined
    }

    let frameId = 0
    const startTime = performance.now()

    function step(now) {
      const elapsed = now - startTime
      const progress = Math.min(1, elapsed / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const current = startValue + (target - startValue) * eased
      setDisplayValue(current)

      if (progress < 1) {
        frameId = requestAnimationFrame(step)
      } else {
        previousRef.current = target
        setDisplayValue(target)
      }
    }

    frameId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frameId)
  }, [numericTarget, duration])

  const formatted =
    decimals > 0 ? displayValue.toFixed(decimals) : Math.round(displayValue).toString()

  return (
    <span>
      {prefix}
      {formatted}
      {suffix}
    </span>
  )
}

export function Spinner({ className = 'h-4 w-4' }) {
  return (
    <svg
      className={`animate-spin ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3.5"
      />
      <path
        className="opacity-90"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v3.5a4.5 4.5 0 00-4.5 4.5H4z"
      />
    </svg>
  )
}

export function EyeIcon({ visible }) {
  if (visible) {
    return (
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 3l18 18M10.58 10.58A3 3 0 0013.42 13.42M9.88 5.09A9.77 9.77 0 0112 5c5 0 9.27 3.11 11 7-0.61 1.37-1.5 2.58-2.61 3.57M6.61 6.61C4.62 7.86 3.06 9.76 2 12c1.73 3.89 6 7 10 7 1.61 0 3.15-0.37 4.52-1.03" />
      </svg>
    )
  }
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export function PasswordStrengthMeter({ password = '' }) {
  if (!password) return null

  const hasLength = password.length >= 8 && password.length <= 128
  const hasLetter = /[A-Za-z]/.test(password)
  const hasNumber = /\d/.test(password)
  const hasSpecialOrMixed =
    (/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password) ||
      (/[a-z]/.test(password) && /[A-Z]/.test(password))) &&
    password.length >= 10

  const score = [hasLength, hasLetter, hasNumber, hasSpecialOrMixed].filter(Boolean).length

  const label =
    score <= 1 ? 'Weak' : score === 2 ? 'Fair' : score === 3 ? 'Good' : 'Strong'
  const barColor =
    score <= 1
      ? 'bg-red-500'
      : score === 2
        ? 'bg-amber-400'
        : score === 3
          ? 'bg-emerald-500'
          : 'bg-green-600'

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-gray-500">Password strength</span>
        <span className="font-semibold text-gray-700">{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {[1, 2, 3, 4].map((step) => (
          <div
            key={step}
            className={`h-1.5 rounded-full transition-colors duration-200 ${
              step <= score ? barColor : 'bg-gray-200'
            }`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500">
        <span className={hasLength ? 'font-medium text-green-700' : ''}>
          {hasLength ? '✓' : '○'} 8+ chars
        </span>
        <span className={hasLetter ? 'font-medium text-green-700' : ''}>
          {hasLetter ? '✓' : '○'} Letter
        </span>
        <span className={hasNumber ? 'font-medium text-green-700' : ''}>
          {hasNumber ? '✓' : '○'} Number
        </span>
      </div>
    </div>
  )
}

export function FloatingFoodShowcase() {
  const items = [
    { emoji: '🥑', name: 'Avocados', badge: 'Fresh · 6d', floatClass: 'fs-float-slow' },
    { emoji: '🥛', name: 'Dairy Milk', badge: '2d left', floatClass: 'fs-float-alt' },
    { emoji: '🍓', name: 'Berries', badge: '3d left', floatClass: 'fs-float-slow' },
    { emoji: '🥖', name: 'Artisan Bread', badge: 'Fresh · 5d', floatClass: 'fs-float-alt' },
  ]

  return (
    <div className="fs-perspective relative my-6">
      <div className="grid grid-cols-2 gap-3.5">
        {items.map((item) => (
          <div
            key={item.name}
            className={`fs-glass-dark ${item.floatClass} rounded-2xl p-3.5 text-white`}
          >
            <div className="flex items-center gap-3">
              <span className="fs-food-badge-3d flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-2xl">
                {item.emoji}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{item.name}</p>
                <p className="mt-0.5 text-[11px] text-green-200">{item.badge}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function FloatingHeaderAccents() {
  const badges = [
    { emoji: '🥬', label: 'Fresh greens', cls: 'fs-float-slow' },
    { emoji: '🍎', label: 'Crisp apples', cls: 'fs-float-alt' },
    { emoji: '🧀', label: 'Dairy tracker', cls: 'fs-float-slow' },
  ]

  return (
    <div className="hidden items-center gap-2 lg:flex" aria-hidden="true">
      {badges.map((b) => (
        <div
          key={b.label}
          title={b.label}
          className={`fs-food-badge-3d ${b.cls} flex h-10 w-10 items-center justify-center rounded-xl text-lg`}
        >
          {b.emoji}
        </div>
      ))}
    </div>
  )
}
