import { useCallback, useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import api from './api'
import { AnimatedNumber } from './MotionPrimitives'

function Analytics({
  products = [],
  wasteRecords: sharedRecords,
  wasteSummary: sharedSummary,
  onRefreshWaste,
  loadingWaste = false,
  wasteError = '',
}) {
  const usesSharedState = Array.isArray(sharedRecords) && sharedSummary !== undefined
  const [localRecords, setLocalRecords] = useState([])
  const [localSummary, setLocalSummary] = useState({
    total_waste_records: 0,
    total_wasted_quantity: 0,
    total_estimated_loss: 0,
  })
  const [localLoading, setLocalLoading] = useState(!usesSharedState)
  const [localError, setLocalError] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const reduceMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const fetchLocalWaste = useCallback(async () => {
    setLocalLoading(true)
    setLocalError('')
    try {
      const [recordsResponse, summaryResponse] = await Promise.all([
        api.get('/waste'),
        api.get('/waste/summary'),
      ])
      setLocalRecords(Array.isArray(recordsResponse.data) ? recordsResponse.data : [])
      setLocalSummary(summaryResponse.data || {})
    } catch (err) {
      console.error('Analytics loading error:', err)
      setLocalError('Unable to load waste analytics. Please check your backend.')
    } finally {
      setLocalLoading(false)
    }
  }, [])

  useEffect(() => {
    if (usesSharedState) return undefined
    let active = true
    async function init() {
      try {
        const [recordsResponse, summaryResponse] = await Promise.all([
          api.get('/waste'),
          api.get('/waste/summary'),
        ])
        if (!active) return
        setLocalRecords(Array.isArray(recordsResponse.data) ? recordsResponse.data : [])
        setLocalSummary(summaryResponse.data || {})
        setLocalError('')
      } catch (err) {
        if (!active) return
        console.error('Analytics loading error:', err)
        setLocalError('Unable to load waste analytics. Please check your backend.')
      } finally {
        if (active) setLocalLoading(false)
      }
    }
    init()
    return () => {
      active = false
    }
  }, [usesSharedState])

  async function handleRefresh() {
    setRefreshing(true)
    try {
      if (usesSharedState && typeof onRefreshWaste === 'function') {
        await onRefreshWaste()
      } else {
        await fetchLocalWaste()
      }
    } finally {
      setRefreshing(false)
    }
  }

  const wasteRecords = usesSharedState ? sharedRecords : localRecords
  const wasteSummary = usesSharedState ? sharedSummary : localSummary
  const loading = usesSharedState ? loadingWaste : localLoading
  const error = usesSharedState ? wasteError : localError

  const expiredProducts = products.filter((p) => Number(p.days_left) < 0)
  const expiringProducts = products.filter(
    (p) => Number(p.days_left) >= 0 && Number(p.days_left) <= 3
  )

  const expiredQuantity = expiredProducts.reduce(
    (total, p) => total + Number(p.quantity || 0),
    0
  )

  const expiringQuantity = expiringProducts.reduce(
    (total, p) => total + Number(p.quantity || 0),
    0
  )

  const categoryData = {}
  wasteRecords.forEach((record) => {
    const category = record.category || 'Other'
    categoryData[category] = (categoryData[category] || 0) + Number(record.quantity || 0)
  })

  const chartData = Object.entries(categoryData).map(([category, quantity]) => ({
    category,
    quantity: Number(quantity.toFixed(2)),
  }))

  const tips = []
  if (expiredProducts.length > 0) {
    tips.push('Check expired products regularly and avoid purchasing excess stock.')
  }
  if (expiringProducts.length > 0) {
    tips.push('Prioritize products expiring soon. Use them in meals or promotions.')
  }
  if (wasteRecords.length > 0) {
    tips.push('Monitor your waste history to identify products that are frequently wasted.')
  }
  if (
    expiredProducts.length === 0 &&
    expiringProducts.length === 0 &&
    wasteRecords.length === 0
  ) {
    tips.push('Great job! No expired, soon-to-expire, or recorded wasted food.')
  }

  if (loading) {
    return (
      <div className="fs-glass rounded-2xl border border-gray-100 p-10 text-center text-gray-500">
        Loading analytics...
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 sm:text-2xl">
            Food Waste Analytics
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            Monitor food waste, financial losses and expiry trends.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-green-700 disabled:opacity-60"
        >
          {refreshing ? 'Refreshing...' : '↻ Refresh'}
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
        <div className="fs-card-3d rounded-2xl border border-red-100 bg-red-50/90 p-5 sm:p-6">
          <p className="text-sm font-medium text-red-700">Total Food Wasted</p>
          <h3 className="mt-2 text-2xl font-bold text-red-800 sm:text-3xl">
            <AnimatedNumber value={Number(wasteSummary.total_wasted_quantity || 0)} decimals={2} />
          </h3>
          <p className="mt-1 text-xs text-red-600 sm:text-sm">Total recorded wasted quantity</p>
        </div>

        <div className="fs-card-3d rounded-2xl border border-orange-100 bg-orange-50/90 p-5 sm:p-6">
          <p className="text-sm font-medium text-orange-700">Estimated Financial Loss</p>
          <h3 className="mt-2 text-2xl font-bold text-orange-800 sm:text-3xl">
            <AnimatedNumber
              value={Number(wasteSummary.total_estimated_loss || 0)}
              decimals={2}
              prefix="₹"
            />
          </h3>
          <p className="mt-1 text-xs text-orange-600 sm:text-sm">Estimated value of wasted food</p>
        </div>

        <div className="fs-card-3d rounded-2xl border border-blue-100 bg-blue-50/90 p-5 sm:col-span-2 sm:p-6 lg:col-span-1">
          <p className="text-sm font-medium text-blue-700">Waste Records</p>
          <h3 className="mt-2 text-2xl font-bold text-blue-800 sm:text-3xl">
            <AnimatedNumber value={Number(wasteSummary.total_waste_records || 0)} />
          </h3>
          <p className="mt-1 text-xs text-blue-600 sm:text-sm">Total waste entries recorded</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-5">
        <div className="fs-card-3d rounded-2xl border border-red-100 bg-red-50/90 p-5 sm:p-6">
          <p className="text-sm font-medium text-red-700">Currently Expired Quantity</p>
          <h3 className="mt-2 text-2xl font-bold text-red-800 sm:text-3xl">
            <AnimatedNumber value={expiredQuantity} decimals={Number.isInteger(expiredQuantity) ? 0 : 2} />
          </h3>
        </div>

        <div className="fs-card-3d rounded-2xl border border-orange-100 bg-orange-50/90 p-5 sm:p-6">
          <p className="text-sm font-medium text-orange-700">Expiring Within 3 Days</p>
          <h3 className="mt-2 text-2xl font-bold text-orange-800 sm:text-3xl">
            <AnimatedNumber value={expiringQuantity} decimals={Number.isInteger(expiringQuantity) ? 0 : 2} />
          </h3>
        </div>
      </div>

      <div className="fs-glass fs-card-3d rounded-2xl border border-gray-100 p-4 sm:p-6">
        <h3 className="mb-5 text-lg font-bold text-gray-800">Actual Waste by Category</h3>

        {chartData.length > 0 ? (
          <div className="h-72 w-full sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="category" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar
                  dataKey="quantity"
                  fill="#ef4444"
                  radius={[6, 6, 0, 0]}
                  isAnimationActive={!reduceMotion}
                  animationDuration={750}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-gray-500">
            No waste records available yet. Mark a product as wasted to see analytics.
          </p>
        )}
      </div>

      <div className="fs-card-3d rounded-2xl border border-green-100 bg-green-50/90 p-5 sm:p-6">
        <h3 className="mb-4 text-lg font-bold text-green-800">Smart Food-Saving Tips</h3>
        <ul className="space-y-3">
          {tips.map((tip, index) => (
            <li key={index} className="text-sm text-green-700 sm:text-base">
              ✓ {tip}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export default Analytics
