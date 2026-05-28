'use client'

import { useState, useEffect, useMemo } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { formatCurrency } from '@/lib/utils'
import { SWR_KEYS } from '@/lib/swr/keys'

type CostBreakdownItem = {
  product_name: string
  cost: number
  quantity: number
  total_cost: number
  type: 'regular' | 'points_redemption' | 'store_credit' | 'points_payout'
}

type PointsRedemptionRecord = {
  id: string
  customer_code: string
  points_used: number
  redemption_type: 'cash' | 'store_credit'
  value_amount: number
  tier_label: string | null
  note: string | null
  created_at: string
}

type DashboardStats = {
  // 營收口徑
  grossSales: number // 交易額 (Gross Sales)
  totalDiscount: number // 折扣總額
  totalStoreCreditUsed: number // 購物金使用總額
  amountDue: number // 應收金額 (= grossSales - discount - store_credit)
  actualCollected: number // 實收金額 (只計算 is_paid=true)
  uncollected: number // 未收金額
  // 舊欄位保留向後兼容
  todaySales: number // = grossSales，將被棄用
  todayOrders: number
  totalCost: number
  pointsRedemptionCost: number
  storeCreditCost: number
  pointsPayoutCost: number
  totalExpenses: number
  grossProfit: number
  netProfit: number
  totalAR: number
  totalAP: number
  overdueAR: number
  overdueAP: number
  costBreakdown?: CostBreakdownItem[]
  // 新增欄位
  arAging?: {
    current: number
    days31_60: number
    days61_90: number
    over90: number
    total: number
  }
  apAging?: {
    current: number
    days31_60: number
    days61_90: number
    over90: number
    total: number
  }
  arOverdueList?: Array<{ partner_code: string; balance: number; days_overdue: number }>
  apOverdueList?: Array<{ partner_code: string; balance: number; days_overdue: number }>
  inventory?: {
    totalValue: number
    totalQuantity: number
  }
  profitTrend?: Array<{
    date: string
    revenue: number
    cost: number
    grossProfit: number
    grossMargin: number
  }>
  depreciation?: {
    total_monthly: number
    total_assets: number
    total_remaining: number
  }
}

type RecentSale = {
  id: string
  sale_no: string
  total: number
  customer_code: string | null
  created_at: string
}

type BusinessDayClosing = {
  id: string
  source: 'pos' | 'live'
  closing_time: string
  business_date: string
  sales_count: number
  total_sales: number
  paid_sales: number
  unpaid_sales: number
  created_at: string
}

export default function DashboardPage() {
  const [dateFrom, setDateFrom] = useState(new Date().toISOString().split('T')[0])
  const [dateTo, setDateTo] = useState(new Date().toISOString().split('T')[0])
  const [sourceFilter, setSourceFilter] = useState<'all' | 'pos' | 'live'>('all')

  // 報表模式（按日期 vs 按營業日）
  const [reportMode, setReportMode] = useState<'by_date' | 'by_business_day'>('by_business_day')
  const [selectedClosingId, setSelectedClosingId] = useState<string>('today_pos')
  const [costSort, setCostSort] = useState<{ key: 'product_name' | 'cost' | 'quantity' | 'total_cost'; dir: 'asc' | 'desc' }>({ key: 'total_cost', dir: 'desc' })

  // 營業日模式：用 SWR 獲取兩個通路的日結記錄
  const { data: posClosings = [] } = useSWR<BusinessDayClosing[]>(
    reportMode === 'by_business_day' ? '/api/business-day-closing?source=pos&list=true' : null
  )
  const { data: liveClosings = [] } = useSWR<BusinessDayClosing[]>(
    reportMode === 'by_business_day' ? '/api/business-day-closing?source=live&list=true' : null
  )

  // 合併日結記錄 + 加入今日虛擬選項
  const businessDayClosings = useMemo(() => {
    const allClosings = [...posClosings, ...liveClosings]
      .sort((a: any, b: any) => b.business_date.localeCompare(a.business_date))

    const today = new Date().toISOString().split('T')[0]
    const todayPreviews = [
      { id: 'today_pos', business_date: today, source: 'pos' as const, total_sales: 0, sales_count: 0 },
      { id: 'today_live', business_date: today, source: 'live' as const, total_sales: 0, sales_count: 0 },
    ]

    return [...todayPreviews as any[], ...allClosings.slice(0, 30)]
  }, [posClosings, liveClosings])

  // 切換模式時重置通路篩選
  useEffect(() => {
    if (reportMode === 'by_business_day') {
      setSourceFilter('pos')
    } else {
      setSourceFilter('all')
    }
  }, [reportMode])

  // 建立動態 SWR key
  const salesSwrKey = useMemo(() => {
    if (reportMode === 'by_business_day') {
      if (!selectedClosingId || businessDayClosings.length === 0) return null
      const selectedClosing = businessDayClosings.find((c: any) => c.id === selectedClosingId)
      if (!selectedClosing) return null
      const sourceParam = sourceFilter === 'all' ? '' : `&source=${selectedClosing.source}`
      return `/api/sales?business_date=${selectedClosing.business_date}${sourceParam}`
    } else {
      const sourceParam = sourceFilter !== 'all' ? `&source=${sourceFilter}` : ''
      return `/api/sales?date_from=${dateFrom}&date_to=${dateTo}${sourceParam}`
    }
  }, [reportMode, selectedClosingId, businessDayClosings, dateFrom, dateTo, sourceFilter])

  const expensesSwrKey = useMemo(() => {
    if (reportMode === 'by_business_day') {
      if (!selectedClosingId || businessDayClosings.length === 0) return null
      const selectedClosing = businessDayClosings.find((c: any) => c.id === selectedClosingId)
      if (!selectedClosing) return null
      return `/api/expenses?date_from=${selectedClosing.business_date}&date_to=${selectedClosing.business_date}`
    } else {
      return `/api/expenses?date_from=${dateFrom}&date_to=${dateTo}`
    }
  }, [reportMode, selectedClosingId, businessDayClosings, dateFrom, dateTo])

  const redemptionsSwrKey = useMemo(() => {
    if (reportMode === 'by_business_day') {
      if (!selectedClosingId || businessDayClosings.length === 0) return null
      const selectedClosing = businessDayClosings.find((c: any) => c.id === selectedClosingId)
      if (!selectedClosing) return null
      return `/api/points-redemption?date_from=${selectedClosing.business_date}&date_to=${selectedClosing.business_date}`
    } else {
      return `/api/points-redemption?date_from=${dateFrom}&date_to=${dateTo}`
    }
  }, [reportMode, selectedClosingId, businessDayClosings, dateFrom, dateTo])

  // SWR hooks
  const { data: salesInRange = [], isLoading: salesLoading } = useSWR<any[]>(salesSwrKey)
  const { data: expensesInRange = [], isLoading: expensesLoading } = useSWR<any[]>(expensesSwrKey)
  const { data: redemptionsInRange = [] } = useSWR<PointsRedemptionRecord[]>(redemptionsSwrKey)
  const { data: extendedData = {} } = useSWR<any>(SWR_KEYS.FINANCE_DASHBOARD)
  const { data: depData } = useSWR<any>(SWR_KEYS.FIXED_ASSETS_SUMMARY)

  const loading = salesLoading || expensesLoading

  // 所有統計計算移到 useMemo
  const stats = useMemo<DashboardStats>(() => {
    // 同時包含 store_credit 訂單：整單轉購物金後 status='store_credit'，
    // 商品成本仍是真實成本，不能從報表消失（revenue=0 不影響，因為 price=0）
    const confirmedSales = salesInRange.filter((s: any) =>
      s.status === 'confirmed' || s.status === 'store_credit'
    )

    // 積分兌換支出（客戶把積分換現金或購物金的成本）
    const pointsPayoutCost = redemptionsInRange.reduce((sum, r) => sum + r.value_amount, 0)

    // Gross Sales (交易額/原始銷售額)
    const grossSales = confirmedSales.reduce((sum: number, s: any) => {
      if (s.subtotal) return sum + s.subtotal
      const itemsSubtotal = (s.sale_items || []).reduce(
        (itemSum: number, item: any) => itemSum + (item.price * item.quantity), 0
      )
      return sum + itemsSubtotal
    }, 0)

    const totalDiscount = confirmedSales.reduce((sum: number, s: any) => sum + (s.discount_amount || 0), 0)
    const totalStoreCreditUsed = confirmedSales.reduce((sum: number, s: any) => sum + (s.store_credit_used || 0), 0)
    const amountDue = confirmedSales.reduce((sum: number, s: any) => sum + s.total, 0)
    const actualCollected = confirmedSales
      .filter((s: any) => s.is_paid)
      .reduce((sum: number, s: any) => sum + s.total, 0)
    const uncollected = amountDue - actualCollected

    // Calculate total cost（分類追蹤：一般商品、積分兌換、轉購物金）
    const regularBreakdownMap = new Map<string, { unitCost: number; totalCost: number; quantity: number; name: string }>()
    const pointsBreakdownMap = new Map<string, { unitCost: number; totalCost: number; quantity: number; name: string }>()
    const storeCreditBreakdownMap = new Map<string, { totalCost: number; quantity: number; name: string }>()
    let pointsRedemptionCost = 0
    let storeCreditCost = 0

    const totalCost = confirmedSales.reduce((sum: number, s: any) => {
      const saleCost = (s.sale_items || []).reduce(
        (itemSum: number, item: any) => {
          const effectiveQty = item.quantity - (item.store_credit_qty || 0)
          const unitCost = item.cost || 0
          const itemCost = unitCost * effectiveQty
          const isPointsRedemption = !!item.is_points_redemption

          if (effectiveQty > 0) {
            const key = item.product_id || item.snapshot_name || 'unknown'
            const targetMap = isPointsRedemption ? pointsBreakdownMap : regularBreakdownMap
            if (targetMap.has(key)) {
              const existing = targetMap.get(key)!
              existing.quantity += effectiveQty
              existing.totalCost += itemCost
              if (existing.unitCost !== unitCost && unitCost > 0) {
                existing.unitCost = existing.totalCost / existing.quantity
              }
            } else {
              targetMap.set(key, {
                unitCost,
                totalCost: itemCost,
                quantity: effectiveQty,
                name: item.snapshot_name || '未知商品',
              })
            }
            if (isPointsRedemption) pointsRedemptionCost += itemCost
          }

          // 轉購物金成本
          const scAmount = item.store_credit_amount || 0
          if (scAmount > 0) {
            storeCreditCost += scAmount
            const scKey = item.product_id || item.snapshot_name || 'unknown'
            const scQty = item.store_credit_qty || 0
            if (storeCreditBreakdownMap.has(scKey)) {
              const existing = storeCreditBreakdownMap.get(scKey)!
              existing.totalCost += scAmount
              existing.quantity += scQty
            } else {
              storeCreditBreakdownMap.set(scKey, {
                totalCost: scAmount,
                quantity: scQty,
                name: item.snapshot_name || '未知商品',
              })
            }
          }

          return itemSum + itemCost + scAmount
        },
        0
      )
      return sum + saleCost
    }, 0)

    const costBreakdown: CostBreakdownItem[] = [
      ...Array.from(regularBreakdownMap.values()).map(item => ({
        product_name: item.name,
        cost: item.unitCost,
        quantity: item.quantity,
        total_cost: item.totalCost,
        type: 'regular' as const,
      })),
      ...Array.from(pointsBreakdownMap.values()).map(item => ({
        product_name: item.name,
        cost: item.unitCost,
        quantity: item.quantity,
        total_cost: item.totalCost,
        type: 'points_redemption' as const,
      })),
      ...Array.from(storeCreditBreakdownMap.values()).map(item => ({
        product_name: item.name,
        cost: item.quantity > 0 ? item.totalCost / item.quantity : 0,
        quantity: item.quantity,
        total_cost: item.totalCost,
        type: 'store_credit' as const,
      })),
      // 積分兌換支出（客戶把積分換現金或購物金）
      ...redemptionsInRange.map(r => ({
        product_name: `${r.customer_code}（${r.redemption_type === 'cash' ? '換現金' : '換購物金'} ${r.points_used}點${r.tier_label ? ' ' + r.tier_label : ''}）`,
        cost: 0,
        quantity: r.points_used,
        total_cost: r.value_amount,
        type: 'points_payout' as const,
      })),
    ]

    const totalExpenses = expensesInRange.reduce((sum: number, e: any) => sum + e.amount, 0)
    const totalCostWithPayout = totalCost + pointsPayoutCost
    const grossProfit = grossSales - totalCostWithPayout
    const netProfit = grossProfit - totalExpenses

    // AR/AP 數據
    const totalAR = extendedData.arAging?.total || 0
    const overdueAR = (extendedData.arAging?.days31_60 || 0) +
      (extendedData.arAging?.days61_90 || 0) +
      (extendedData.arAging?.over90 || 0)
    const totalAP = extendedData.apAging?.total || 0
    const overdueAP = (extendedData.apAging?.days31_60 || 0) +
      (extendedData.apAging?.days61_90 || 0) +
      (extendedData.apAging?.over90 || 0)

    // 折舊數據
    const depSummary = depData?.summary
    const depreciation = depSummary ? {
      total_monthly: depSummary.total_monthly_depreciation,
      total_assets: depSummary.total_assets,
      total_remaining: depSummary.total_remaining_value
    } : { total_monthly: 0, total_assets: 0, total_remaining: 0 }

    return {
      grossSales,
      totalDiscount,
      totalStoreCreditUsed,
      amountDue,
      actualCollected,
      uncollected,
      todaySales: grossSales,
      todayOrders: salesInRange.length,
      totalCost: totalCostWithPayout,
      pointsRedemptionCost,
      storeCreditCost,
      pointsPayoutCost,
      totalExpenses,
      grossProfit,
      netProfit,
      totalAR,
      totalAP,
      overdueAR,
      overdueAP,
      costBreakdown,
      arAging: extendedData.arAging,
      apAging: extendedData.apAging,
      arOverdueList: extendedData.arOverdueList,
      apOverdueList: extendedData.apOverdueList,
      profitTrend: extendedData.profitTrend,
      depreciation,
    }
  }, [salesInRange, expensesInRange, redemptionsInRange, extendedData, depData])

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
        <div className="text-xl text-gray-900 dark:text-gray-100">載入中...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="mx-auto max-w-7xl">
        <h1 className="mb-6 text-3xl font-bold text-gray-900 dark:text-gray-100">營收報表</h1>

        {/* Report Mode Selector */}
        <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-4 shadow">
          <div className="flex gap-2 mb-4">
            <button
              onClick={() => setReportMode('by_business_day')}
              className={`flex-1 rounded-lg px-4 py-3 text-sm font-bold transition-all ${reportMode === 'by_business_day'
                ? 'bg-green-600 text-white shadow-md'
                : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                }`}
            >
              按營業日查看
            </button>
            <button
              onClick={() => setReportMode('by_date')}
              className={`flex-1 rounded-lg px-4 py-3 text-sm font-bold transition-all ${reportMode === 'by_date'
                ? 'bg-blue-600 text-white shadow-md'
                : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                }`}
            >
              按日期查看
            </button>
          </div>
        </div>

        {/* Date Filter */}
        <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-4 shadow">
          {reportMode === 'by_date' ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-900 dark:text-gray-100">
                  起始日期
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-900 dark:text-gray-100">
                  結束日期
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-900 dark:text-gray-100">
                  銷售通路
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setSourceFilter('all')}
                    className={`flex-1 rounded px-3 py-2 text-sm font-medium transition-colors ${sourceFilter === 'all'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                      }`}
                  >
                    全部
                  </button>
                  <button
                    onClick={() => setSourceFilter('pos')}
                    className={`flex-1 rounded px-3 py-2 text-sm font-medium transition-colors ${sourceFilter === 'pos'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                      }`}
                  >
                    店裡
                  </button>
                  <button
                    onClick={() => setSourceFilter('live')}
                    className={`flex-1 rounded px-3 py-2 text-sm font-medium transition-colors ${sourceFilter === 'live'
                      ? 'bg-pink-600 text-white'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                      }`}
                  >
                    直播
                  </button>
                </div>
              </div>
            </div>
          ) : (
            // 按營業日模式
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto]">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-900 dark:text-gray-100">
                  選擇營業日
                </label>
                <select
                  value={selectedClosingId}
                  onChange={(e) => { setSelectedClosingId(e.target.value); setSourceFilter('pos') }}
                  className="w-full rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-blue-500 focus:outline-none"
                  disabled={businessDayClosings.length === 0}
                >
                  {businessDayClosings.length === 0 ? (
                    <option>無日結記錄</option>
                  ) : (
                    businessDayClosings.map((closing) => {
                      const isToday = closing.id === 'today_pos' || closing.id === 'today_live'
                      const sourceLabel = closing.source === 'pos' ? '店裡' : '直播'
                      if (isToday) {
                        return (
                          <option key={closing.id} value={closing.id}>
                            {sourceLabel}（未日結）{closing.business_date}
                          </option>
                        )
                      }

                      return (
                        <option key={closing.id} value={closing.id}>
                          {sourceLabel} {closing.business_date} ({formatCurrency(closing.total_sales)} | {closing.sales_count} 筆)
                        </option>
                      )
                    })
                  )}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  onClick={() => setSourceFilter(sourceFilter === 'all' ? 'pos' : 'all')}
                  className={`rounded px-4 py-2 text-sm font-medium transition-colors ${sourceFilter === 'all'
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600'
                    }`}
                >
                  全部通路
                </button>
              </div>
            </div>
          )}
        </div>

        {/* KPI Cards - Row 1: Revenue & Profit */}
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">交易額 (Gross Sales)</div>
            <div className="mt-2 text-3xl font-bold text-green-600">
              {formatCurrency(stats.grossSales)}
            </div>
            <div className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {stats.todayOrders} 筆訂單
              {(stats.totalDiscount > 0 || stats.totalStoreCreditUsed > 0) && (
                <span className="ml-2">
                  (折扣 {formatCurrency(stats.totalDiscount)}, 購物金 {formatCurrency(stats.totalStoreCreditUsed)})
                </span>
              )}
            </div>
            <div className="mt-1 text-xs text-gray-400 dark:text-gray-500">
              應收 = 交易額 - 折扣 - 購物金
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-sm border-t pt-2">
              <div>
                <span className="text-gray-500 dark:text-gray-400">應收</span>
                <div className="font-semibold text-blue-600">{formatCurrency(stats.amountDue)}</div>
              </div>
              <div>
                <span className="text-gray-500 dark:text-gray-400">實收</span>
                <div className="font-semibold text-green-600">{formatCurrency(stats.actualCollected)}</div>
              </div>
              <div>
                <span className="text-gray-500 dark:text-gray-400">未收</span>
                <div className={`font-semibold ${stats.uncollected > 0 ? 'text-red-600' : 'text-gray-600'}`}>
                  {formatCurrency(stats.uncollected)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">期間成本</div>
            <div className="mt-2 text-3xl font-bold text-orange-600">
              {formatCurrency(stats.totalCost)}
            </div>
            <div className="mt-1 text-sm text-gray-900 dark:text-gray-100">
              毛利率: {stats.grossSales > 0 ? ((stats.grossProfit / stats.grossSales) * 100).toFixed(1) : 0}%
            </div>
            {(stats.pointsRedemptionCost > 0 || stats.storeCreditCost > 0 || stats.pointsPayoutCost > 0) && (
              <div className="mt-2 space-y-0.5 border-t pt-2 text-xs text-gray-500 dark:text-gray-400">
                <div>商品成本: {formatCurrency(stats.totalCost - stats.pointsRedemptionCost - stats.storeCreditCost - stats.pointsPayoutCost)}</div>
                {stats.pointsRedemptionCost > 0 && (
                  <div className="text-yellow-600 dark:text-yellow-400">🎫 積分換商品: {formatCurrency(stats.pointsRedemptionCost)}</div>
                )}
                {stats.storeCreditCost > 0 && (
                  <div className="text-purple-600 dark:text-purple-400">💰 轉購物金: {formatCurrency(stats.storeCreditCost)}</div>
                )}
                {stats.pointsPayoutCost > 0 && (
                  <div className="text-red-600 dark:text-red-400">🎁 積分兌換支出: {formatCurrency(stats.pointsPayoutCost)}</div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">期間支出</div>
            <div className="mt-2 text-3xl font-bold text-red-600">
              {formatCurrency(stats.totalExpenses)}
            </div>
            <div className="mt-1 text-sm text-gray-900 dark:text-gray-100">
              會計支出
            </div>
          </div>

          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">期間淨利</div>
            <div className={`mt-2 text-3xl font-bold ${stats.netProfit >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {formatCurrency(stats.netProfit)}
            </div>
            <div className="mt-1 text-sm text-gray-900 dark:text-gray-100">
              淨利率: {stats.grossSales > 0 ? ((stats.netProfit / stats.grossSales) * 100).toFixed(1) : 0}%
            </div>
          </div>
        </div>

        {/* KPI Cards - Row 2: AR/AP/庫存 */}
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">應收帳款</div>
            <div className="mt-2 text-3xl font-bold text-blue-600">
              {formatCurrency(stats.totalAR)}
            </div>
            {stats.overdueAR > 0 && (
              <div className="mt-1 text-sm text-red-600">
                逾期: {formatCurrency(stats.overdueAR)}
              </div>
            )}
          </div>

          <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">應付帳款</div>
            <div className="mt-2 text-3xl font-bold text-orange-600">
              {formatCurrency(stats.totalAP)}
            </div>
            {stats.overdueAP > 0 && (
              <div className="mt-1 text-sm text-red-600">
                逾期: {formatCurrency(stats.overdueAP)}
              </div>
            )}
          </div>

          <Link href="/fixed-assets" className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow hover:shadow-lg transition-shadow">
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">每月攤提費用</div>
            <div className="mt-2 text-3xl font-bold text-orange-600">
              {formatCurrency(stats.depreciation?.total_monthly || 0)}
            </div>
            <div className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              固定資產 {stats.depreciation?.total_assets || 0} 項 | 剩餘價值 {formatCurrency(stats.depreciation?.total_remaining || 0)}
            </div>
          </Link>
        </div>






        {/* Cost Breakdown - Categorized */}
        {stats.costBreakdown && stats.costBreakdown.length > 0 && (() => {
          const sortItems = (items: CostBreakdownItem[]) => [...items].sort((a, b) => {
            if (costSort.key === 'product_name') {
              const v = a.product_name.localeCompare(b.product_name, 'zh-TW')
              return costSort.dir === 'asc' ? v : -v
            }
            const v = (a[costSort.key] as number) - (b[costSort.key] as number)
            return costSort.dir === 'asc' ? v : -v
          })
          const toggleSort = (key: typeof costSort.key) => {
            setCostSort(prev => prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'product_name' ? 'asc' : 'desc' })
          }
          const SortIcon = ({ col }: { col: typeof costSort.key }) => (
            <span className="ml-1 inline-block w-3 text-xs">
              {costSort.key === col ? (costSort.dir === 'asc' ? '▲' : '▼') : <span className="opacity-30">▼</span>}
            </span>
          )

          const regularItems = sortItems(stats.costBreakdown!.filter(i => i.type === 'regular'))
          const pointsItems = sortItems(stats.costBreakdown!.filter(i => i.type === 'points_redemption'))
          const scItems = sortItems(stats.costBreakdown!.filter(i => i.type === 'store_credit'))
          const payoutItems = stats.costBreakdown!.filter(i => i.type === 'points_payout')
          const regularSubtotal = regularItems.reduce((s, i) => s + i.total_cost, 0)

          const ItemRows = ({ items, hideUnitCost = false }: { items: CostBreakdownItem[]; hideUnitCost?: boolean }) => (
            <>
              {items.map((item, index) => (
                <tr key={index} className="hover:bg-gray-50 dark:hover:bg-gray-750 border-b border-gray-100 dark:border-gray-700">
                  <td className="px-4 py-2.5 text-sm text-gray-800 dark:text-gray-200">{item.product_name}</td>
                  <td className="px-4 py-2.5 text-right text-sm text-gray-700 dark:text-gray-300">
                    {hideUnitCost ? <span className="text-gray-400">-</span> : formatCurrency(item.cost)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-sm text-gray-700 dark:text-gray-300">{item.quantity}</td>
                  <td className="px-4 py-2.5 text-right text-sm font-medium text-gray-900 dark:text-gray-100">{formatCurrency(item.total_cost)}</td>
                </tr>
              ))}
            </>
          )

          return (
            <details className="mb-6 rounded-lg bg-white dark:bg-gray-800 shadow">
              <summary className="p-6 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg list-none flex items-center justify-between">
                <div>
                  <span className="text-xl font-semibold text-gray-900 dark:text-gray-100">期間成本明細</span>
                  <span className="ml-3 text-sm text-gray-500 dark:text-gray-400">
                    {regularItems.length > 0 && `商品 ${regularItems.length} 項`}
                    {pointsItems.length > 0 && <span className="ml-2 text-yellow-600 dark:text-yellow-400">· 積分換商品 {pointsItems.length} 項</span>}
                    {scItems.length > 0 && <span className="ml-2 text-purple-600 dark:text-purple-400">· 轉購物金 {scItems.length} 項</span>}
                    {payoutItems.length > 0 && <span className="ml-2 text-red-600 dark:text-red-400">· 積分兌換支出 {payoutItems.length} 筆</span>}
                  </span>
                </div>
                <span className="text-lg font-bold text-orange-600">{formatCurrency(stats.totalCost)}</span>
              </summary>

              <div className="px-6 pb-6 space-y-4 overflow-x-auto">
                {/* 排序控制列 */}
                <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 border-b pb-2">
                  <span className="mr-1">排序：</span>
                  {(['product_name', 'cost', 'quantity', 'total_cost'] as const).map(key => (
                    <button key={key} onClick={() => toggleSort(key)}
                      className={`px-2 py-1 rounded ${costSort.key === key ? 'bg-gray-200 dark:bg-gray-600 font-semibold' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
                      {{ product_name: '名稱', cost: '單價', quantity: '數量', total_cost: '總成本' }[key]}
                      <SortIcon col={key} />
                    </button>
                  ))}
                </div>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-gray-500 dark:text-gray-400">
                      <th className="px-4 pb-1 text-left font-medium">商品名稱</th>
                      <th className="px-4 pb-1 text-right font-medium">單位成本</th>
                      <th className="px-4 pb-1 text-right font-medium">數量</th>
                      <th className="px-4 pb-1 text-right font-medium">總成本</th>
                    </tr>
                  </thead>
                  <tbody>

                    {/* ── 一般商品銷售成本 ── */}
                    {regularItems.length > 0 && (
                      <>
                        <tr className="bg-gray-100 dark:bg-gray-700">
                          <td colSpan={3} className="px-4 py-2 text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wide">
                            商品銷售成本
                          </td>
                          <td className="px-4 py-2 text-right text-xs font-bold text-gray-600 dark:text-gray-300">
                            {regularItems.length} 項
                          </td>
                        </tr>
                        <ItemRows items={regularItems} />
                        <tr className="bg-gray-50 dark:bg-gray-750 border-t border-gray-200 dark:border-gray-600">
                          <td colSpan={3} className="px-4 py-2 text-right text-xs font-semibold text-gray-500 dark:text-gray-400">小計</td>
                          <td className="px-4 py-2 text-right text-sm font-bold text-gray-700 dark:text-gray-300">{formatCurrency(regularSubtotal)}</td>
                        </tr>
                      </>
                    )}

                    {/* ── 積分兌換成本 ── */}
                    {pointsItems.length > 0 && (
                      <>
                        <tr className="bg-yellow-100 dark:bg-yellow-900/30">
                          <td colSpan={3} className="px-4 py-2 text-xs font-bold text-yellow-700 dark:text-yellow-400 uppercase tracking-wide">
                            🎫 積分兌換成本
                          </td>
                          <td className="px-4 py-2 text-right text-xs font-bold text-yellow-700 dark:text-yellow-400">
                            {pointsItems.length} 項
                          </td>
                        </tr>
                        <ItemRows items={pointsItems} />
                        <tr className="bg-yellow-50 dark:bg-yellow-900/10 border-t border-yellow-200 dark:border-yellow-800">
                          <td colSpan={3} className="px-4 py-2 text-right text-xs font-semibold text-yellow-600 dark:text-yellow-400">小計</td>
                          <td className="px-4 py-2 text-right text-sm font-bold text-yellow-700 dark:text-yellow-400">{formatCurrency(stats.pointsRedemptionCost)}</td>
                        </tr>
                      </>
                    )}

                    {/* ── 轉購物金成本 ── */}
                    {scItems.length > 0 && (
                      <>
                        <tr className="bg-purple-100 dark:bg-purple-900/30">
                          <td colSpan={3} className="px-4 py-2 text-xs font-bold text-purple-700 dark:text-purple-400 uppercase tracking-wide">
                            💰 轉購物金成本
                          </td>
                          <td className="px-4 py-2 text-right text-xs font-bold text-purple-700 dark:text-purple-400">
                            {scItems.length} 項
                          </td>
                        </tr>
                        <ItemRows items={scItems} hideUnitCost />
                        <tr className="bg-purple-50 dark:bg-purple-900/10 border-t border-purple-200 dark:border-purple-800">
                          <td colSpan={3} className="px-4 py-2 text-right text-xs font-semibold text-purple-600 dark:text-purple-400">小計</td>
                          <td className="px-4 py-2 text-right text-sm font-bold text-purple-700 dark:text-purple-400">{formatCurrency(stats.storeCreditCost)}</td>
                        </tr>
                      </>
                    )}

                    {/* ── 積分兌換支出（換現金 / 換購物金）── */}
                    {payoutItems.length > 0 && (
                      <>
                        <tr className="bg-red-100 dark:bg-red-900/30">
                          <td colSpan={3} className="px-4 py-2 text-xs font-bold text-red-700 dark:text-red-400 uppercase tracking-wide">
                            🎁 積分兌換支出（換現金 / 換購物金）
                          </td>
                          <td className="px-4 py-2 text-right text-xs font-bold text-red-700 dark:text-red-400">
                            {payoutItems.length} 筆
                          </td>
                        </tr>
                        <ItemRows items={payoutItems} hideUnitCost />
                        <tr className="bg-red-50 dark:bg-red-900/10 border-t border-red-200 dark:border-red-800">
                          <td colSpan={3} className="px-4 py-2 text-right text-xs font-semibold text-red-600 dark:text-red-400">小計</td>
                          <td className="px-4 py-2 text-right text-sm font-bold text-red-700 dark:text-red-400">{formatCurrency(stats.pointsPayoutCost)}</td>
                        </tr>
                      </>
                    )}

                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-300 dark:border-gray-500">
                      <td colSpan={3} className="px-4 py-3 text-right text-sm font-bold text-gray-900 dark:text-gray-100">合計</td>
                      <td className="px-4 py-3 text-right text-base font-bold text-orange-600">{formatCurrency(stats.totalCost)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </details>
          )
        })()}


      </div>
    </div>
  )
}
