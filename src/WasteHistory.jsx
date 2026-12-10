import { useCallback, useEffect, useState } from 'react'
import api from './api'
import { AnimatedNumber } from './MotionPrimitives'

function escapeCSVCell(value) {
  let str = String(value ?? '')
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  return `"${str.replace(/"/g, '""')}"`
}

function WasteHistory({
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

  const fetchLocalWasteData = useCallback(async () => {
    setLocalLoading(true)
    try {
      const [historyRes, summaryRes] = await Promise.all([
        api.get('/waste'),
        api.get('/waste/summary'),
      ])
      setLocalRecords(Array.isArray(historyRes.data) ? historyRes.data : [])
      setLocalSummary(summaryRes.data || {})
      setLocalError('')
    } catch (err) {
      console.error(err)
      setLocalError('Unable to load waste history. Check your backend.')
    } finally {
      setLocalLoading(false)
    }
  }, [])

  useEffect(() => {
    if (usesSharedState) return undefined
    let active = true
    async function init() {
      try {
        const [historyRes, summaryRes] = await Promise.all([
          api.get('/waste'),
          api.get('/waste/summary'),
        ])
        if (!active) return
        setLocalRecords(Array.isArray(historyRes.data) ? historyRes.data : [])
        setLocalSummary(summaryRes.data || {})
        setLocalError('')
      } catch (err) {
        if (!active) return
        console.error(err)
        setLocalError('Unable to load waste history. Check your backend.')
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
        await fetchLocalWasteData()
      }
    } finally {
      setRefreshing(false)
    }
  }

  const records = usesSharedState ? sharedRecords : localRecords
  const summary = usesSharedState ? sharedSummary : localSummary
  const loading = usesSharedState ? loadingWaste : localLoading
  const error = usesSharedState ? wasteError : localError

  function exportCSV() {
    if (records.length === 0) return

    const headers = [
      'Product Name',
      'Category',
      'Wasted Quantity',
      'Reason',
      'Estimated Value (INR)',
      'Date',
    ]

    const rows = records.map((record) => [
      record.product_name,
      record.category || 'Other',
      record.quantity,
      record.reason,
      record.estimated_value,
      record.wasted_at ? new Date(record.wasted_at).toLocaleDateString('en-IN') : '',
    ])

    const csvContent = [
      headers.map(escapeCSVCell).join(','),
      ...rows.map((row) => row.map(escapeCSVCell).join(',')),
    ].join('\n')

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `FoodSaver_Waste_History_${new Date().toISOString().slice(0, 10)}.csv`

    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-gray-800 sm:text-2xl">Food Waste History</h3>
          <p className="mt-1 text-sm text-gray-500">
            Track wasted food and estimated financial loss.
          </p>
        </div>

        <button
          type="button"
          onClick={exportCSV}
          disabled={records.length === 0 || loading}
          className="rounded-xl bg-green-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          ↓ Export CSV
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="fs-card-3d rounded-2xl border border-red-100 bg-red-50/90 p-5">
          <p className="text-sm font-medium text-red-700">Total Wasted Quantity</p>
          <h2 className="mt-3 text-2xl font-bold text-red-800 sm:text-3xl">
            <AnimatedNumber value={Number(summary.total_wasted_quantity || 0)} decimals={2} />
          </h2>
          <p className="mt-1 text-xs text-red-600">Total quantity recorded</p>
        </div>

        <div className="fs-card-3d rounded-2xl border border-orange-100 bg-orange-50/90 p-5">
          <p className="text-sm font-medium text-orange-700">Estimated Financial Loss</p>
          <h2 className="mt-3 text-2xl font-bold text-orange-800 sm:text-3xl">
            <AnimatedNumber
              value={Number(summary.total_estimated_loss || 0)}
              decimals={2}
              prefix="₹"
            />
          </h2>
          <p className="mt-1 text-xs text-orange-600">Estimated value of wasted food</p>
        </div>

        <div className="fs-card-3d rounded-2xl border border-green-100 bg-green-50/90 p-5 sm:col-span-2 xl:col-span-1">
          <p className="text-sm font-medium text-green-700">Waste Records</p>
          <h2 className="mt-3 text-2xl font-bold text-green-800 sm:text-3xl">
            <AnimatedNumber value={Number(summary.total_waste_records || 0)} />
          </h2>
          <p className="mt-1 text-xs text-green-600">Total recorded incidents</p>
        </div>
      </div>

      <div className="fs-glass rounded-2xl border border-gray-100 p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-gray-800">Waste Records</h3>
            <p className="mt-1 text-sm text-gray-500">Your previously recorded food waste.</p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading || refreshing}
            className="rounded-xl border border-green-200 px-4 py-2 text-sm font-semibold text-green-800 transition hover:bg-green-50 disabled:opacity-50"
          >
            {refreshing ? 'Refreshing...' : '↻ Refresh History'}
          </button>
        </div>

        {loading ? (
          <p className="py-10 text-center text-gray-500">Loading waste history...</p>
        ) : records.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-4xl">🌱</p>
            <p className="mt-3 font-semibold text-gray-700">No waste records yet!</p>
            <p className="mt-1 text-sm text-gray-500">
              Your recorded food waste will appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile / Tablet card list */}
            <div className="space-y-3 md:hidden">
              {records.map((record) => (
                <div
                  key={record.id}
                  className="rounded-xl border border-gray-100 bg-gray-50/50 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-gray-800">{record.product_name}</p>
                      <p className="mt-0.5 text-xs text-gray-500">{record.category || 'Other'}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700">
                      {record.reason}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
                    <span>Qty: <strong>{record.quantity}</strong></span>
                    <span>Loss: <strong>₹{Number(record.estimated_value || 0).toFixed(2)}</strong></span>
                    <span className="text-gray-400">
                      {record.wasted_at ? new Date(record.wasted_at).toLocaleDateString() : '-'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-xs uppercase text-gray-400">
                    <th className="px-3 py-3">Product</th>
                    <th className="px-3 py-3">Category</th>
                    <th className="px-3 py-3">Quantity</th>
                    <th className="px-3 py-3">Reason</th>
                    <th className="px-3 py-3">Estimated Value</th>
                    <th className="px-3 py-3">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-b border-gray-100 last:border-0">
                      <td className="px-3 py-4 font-semibold">{record.product_name}</td>
                      <td className="px-3 py-4 text-gray-500">{record.category || 'Other'}</td>
                      <td className="px-3 py-4">{record.quantity}</td>
                      <td className="px-3 py-4">
                        <span className="rounded-full bg-red-50 px-3 py-1 text-xs text-red-700">
                          {record.reason}
                        </span>
                      </td>
                      <td className="px-3 py-4 font-medium">
                        ₹{Number(record.estimated_value || 0).toFixed(2)}
                      </td>
                      <td className="px-3 py-4 text-gray-500">
                        {record.wasted_at ? new Date(record.wasted_at).toLocaleDateString() : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default WasteHistory
