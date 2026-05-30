'use client'

import React, { useState } from 'react'
import useSWR from 'swr'
import { SWR_KEYS } from '@/lib/swr/keys'
import { formatCurrency } from '@/lib/utils'

type UserRole = 'admin' | 'staff'

type Account = {
  id: string
  account_name: string
  account_type: 'cash' | 'bank' | 'petty_cash'
  balance: number
  is_active: boolean
}

type FinanceData = {
  accounts: {
    cash: Account[]
    bank: Account[]
    petty_cash: Account[]
  }
  totals: {
    cash: number
    bank: number
    petty_cash: number
    total: number
  }
  today: {
    sales: number
    expenses: number
    netCashFlow: number
    expensesByAccount: { [key: string]: number }
    salesByAccount: { [key: string]: number }
  }
  arAging?: {
    total: number
    current: number
    days31_60: number
    days61_90: number
    over90: number
  }
  apAging?: {
    total: number
    current: number
    days31_60: number
    days61_90: number
    over90: number
  }
  pointsLiability?: {
    totalUnredeemedPoints: number
    estimatedCostPerPoint: number
    estimatedLiability: number
    customerCount: number
  }
}

const ACCOUNT_TYPE_LABELS = {
  cash: '現金',
  bank: '銀行',
  petty_cash: '零用金',
}

type MonthlyExpensesData = {
  month: string
  dateFrom: string
  dateTo: string
  summary: {
    expenses: number
    vendorPayments: number
    cashPurchases: number
    total: number
  }
  expensesBreakdown: { category: string; amount: number }[]
  vendorPaymentsBreakdown: { vendor_code: string; vendor_name: string; amount: number; count: number }[]
  cashPurchasesBreakdown: { vendor_code: string; vendor_name: string; amount: number; count: number }[]
}

function MonthlyExpensesSection() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }))
  const [selectedMonth, setSelectedMonth] = useState(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  )

  const { data, isLoading } = useSWR<{ ok: boolean; data: MonthlyExpensesData }>(
    `/api/finance/monthly-expenses?month=${selectedMonth}`
  )

  const d = data?.data

  function prevMonth() {
    const [y, m] = selectedMonth.split('-').map(Number)
    const prev = new Date(y, m - 2, 1)
    setSelectedMonth(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`)
  }
  function nextMonth() {
    const [y, m] = selectedMonth.split('-').map(Number)
    const next = new Date(y, m, 1)
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const nextStr = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
    if (nextStr <= currentMonth) setSelectedMonth(nextStr)
  }

  const [y, m] = selectedMonth.split('-').map(Number)
  const monthLabel = `${y} 年 ${m} 月`
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const isCurrentMonth = selectedMonth === currentMonth

  return (
    <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 shadow">
      {/* Header + month nav */}
      <div className="border-b border-gray-200 dark:border-gray-700 px-6 py-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">當月支出分析</h2>
        <div className="flex items-center gap-3">
          <button
            onClick={prevMonth}
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400"
          >
            ‹
          </button>
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300 min-w-[100px] text-center">
            {monthLabel}
          </span>
          <button
            onClick={nextMonth}
            disabled={isCurrentMonth}
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 disabled:opacity-30"
          >
            ›
          </button>
        </div>
      </div>

      <div className="p-6">
        {isLoading && (
          <div className="text-center text-gray-400 py-8">載入中...</div>
        )}

        {!isLoading && d && (
          <>
            {/* Summary cards */}
            <div className="grid gap-4 md:grid-cols-4 mb-6">
              <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20 p-4">
                <div className="text-xs font-medium text-red-700 dark:text-red-400 mb-1">日常支出</div>
                <div className="text-xl font-bold text-red-600">{formatCurrency(d.summary.expenses)}</div>
                <div className="text-xs text-red-400 mt-1">{d.expensesBreakdown.length} 個類別</div>
              </div>
              <div className="rounded-lg border border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-900/20 p-4">
                <div className="text-xs font-medium text-orange-700 dark:text-orange-400 mb-1">已付貨款（應付）</div>
                <div className="text-xl font-bold text-orange-600">{formatCurrency(d.summary.vendorPayments)}</div>
                <div className="text-xs text-orange-400 mt-1">{d.vendorPaymentsBreakdown.length} 家廠商</div>
              </div>
              <div className="rounded-lg border border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-900/20 p-4">
                <div className="text-xs font-medium text-yellow-700 dark:text-yellow-400 mb-1">現金進貨</div>
                <div className="text-xl font-bold text-yellow-600">{formatCurrency(d.summary.cashPurchases)}</div>
                <div className="text-xs text-yellow-400 mt-1">{d.cashPurchasesBreakdown.length} 家廠商</div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/30 p-4">
                <div className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">本月總支出</div>
                <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(d.summary.total)}</div>
              </div>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              {/* 日常支出 by category */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">日常支出明細</h3>
                {d.expensesBreakdown.length === 0 ? (
                  <div className="text-sm text-gray-400 py-4 text-center">本月無支出記錄</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-100 dark:border-gray-700">
                        <th className="text-left py-2 font-medium text-gray-500 dark:text-gray-400">類別</th>
                        <th className="text-right py-2 font-medium text-gray-500 dark:text-gray-400">金額</th>
                        <th className="text-right py-2 font-medium text-gray-500 dark:text-gray-400">佔比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.expensesBreakdown.map((row) => (
                        <tr key={row.category} className="border-b border-gray-50 dark:border-gray-700/50">
                          <td className="py-2 text-gray-800 dark:text-gray-200">{row.category}</td>
                          <td className="py-2 text-right font-medium text-red-600">{formatCurrency(row.amount)}</td>
                          <td className="py-2 text-right text-gray-400 text-xs">
                            {d.summary.expenses > 0 ? ((row.amount / d.summary.expenses) * 100).toFixed(0) : 0}%
                          </td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td className="py-2 text-gray-700 dark:text-gray-300">小計</td>
                        <td className="py-2 text-right text-red-600">{formatCurrency(d.summary.expenses)}</td>
                        <td></td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              {/* 貨款 by vendor */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">貨款支出明細</h3>
                {d.vendorPaymentsBreakdown.length === 0 && d.cashPurchasesBreakdown.length === 0 ? (
                  <div className="text-sm text-gray-400 py-4 text-center">本月無貨款付出</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-100 dark:border-gray-700">
                        <th className="text-left py-2 font-medium text-gray-500 dark:text-gray-400">廠商</th>
                        <th className="text-right py-2 font-medium text-gray-500 dark:text-gray-400">金額</th>
                        <th className="text-right py-2 font-medium text-gray-500 dark:text-gray-400">筆數</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.vendorPaymentsBreakdown.map((row) => (
                        <tr key={`ap-${row.vendor_code}`} className="border-b border-gray-50 dark:border-gray-700/50">
                          <td className="py-2 text-gray-800 dark:text-gray-200">
                            {row.vendor_name}
                            <span className="ml-1 text-xs text-gray-400 bg-orange-100 dark:bg-orange-900/30 px-1 rounded">應付</span>
                          </td>
                          <td className="py-2 text-right font-medium text-orange-600">{formatCurrency(row.amount)}</td>
                          <td className="py-2 text-right text-gray-400">{row.count}</td>
                        </tr>
                      ))}
                      {d.cashPurchasesBreakdown.map((row) => (
                        <tr key={`cash-${row.vendor_code}`} className="border-b border-gray-50 dark:border-gray-700/50">
                          <td className="py-2 text-gray-800 dark:text-gray-200">
                            {row.vendor_name}
                            <span className="ml-1 text-xs text-gray-400 bg-yellow-100 dark:bg-yellow-900/30 px-1 rounded">現付</span>
                          </td>
                          <td className="py-2 text-right font-medium text-yellow-600">{formatCurrency(row.amount)}</td>
                          <td className="py-2 text-right text-gray-400">{row.count}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td className="py-2 text-gray-700 dark:text-gray-300">小計</td>
                        <td className="py-2 text-right text-orange-600">
                          {formatCurrency(d.summary.vendorPayments + d.summary.cashPurchases)}
                        </td>
                        <td></td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default function FinanceDashboardPage() {
  const { data: authData } = useSWR<{ role: UserRole }>(SWR_KEYS.AUTH_ME)
  const userRole = authData?.role ?? null

  const { data, isLoading: loading } = useSWR<FinanceData>(SWR_KEYS.FINANCE_DASHBOARD)

  const isAdmin = userRole === 'admin'

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <div className="mx-auto max-w-7xl">
          <div className="rounded-lg bg-white dark:bg-gray-800 p-8 text-center text-gray-900 dark:text-gray-100 shadow">
            載入中...
          </div>
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
        <div className="mx-auto max-w-7xl">
          <div className="rounded-lg bg-white dark:bg-gray-800 p-8 text-center text-gray-900 dark:text-gray-100 shadow">
            載入失敗
          </div>
        </div>
      </div>
    )
  }

  const arTotal = data.arAging?.total || 0
  const apTotal = data.apAging?.total || 0
  const netCashPosition = data.totals.total + arTotal - apTotal

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">現金流</h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            帳戶總餘額 + 應收帳款 - 應付帳款
          </p>
        </div>

        {isAdmin && (
          <>
            {/* 現金流總覽 */}
            <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
              <div className="flex flex-col items-center gap-4 md:flex-row md:justify-between">
                {/* 帳戶總餘額 */}
                <div className="text-center md:text-left flex-1">
                  <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">帳戶總餘額</div>
                  <div className="text-3xl font-bold text-blue-600">{formatCurrency(data.totals.total)}</div>
                </div>

                <div className="text-2xl font-bold text-gray-400 hidden md:block">+</div>

                {/* 應收帳款 */}
                <div className="text-center flex-1">
                  <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">應收帳款</div>
                  <div className="text-3xl font-bold text-green-600">
                    {formatCurrency(arTotal)}
                  </div>
                </div>

                <div className="text-2xl font-bold text-gray-400 hidden md:block">-</div>

                {/* 應付帳款 */}
                <div className="text-center flex-1">
                  <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">應付帳款</div>
                  <div className="text-3xl font-bold text-red-600">
                    {formatCurrency(apTotal)}
                  </div>
                </div>

                <div className="text-2xl font-bold text-gray-400 hidden md:block">=</div>

                {/* 淨現金部位 */}
                <div className="text-center md:text-right flex-1 border-t md:border-t-0 md:border-l border-gray-200 dark:border-gray-700 pt-4 md:pt-0 md:pl-6">
                  <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">淨現金部位</div>
                  <div className={`text-4xl font-bold ${netCashPosition >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {formatCurrency(netCashPosition)}
                  </div>
                </div>
              </div>
            </div>

            {/* 帳戶餘額卡片 */}
            <div className="mb-6 grid gap-4 md:grid-cols-3">
              <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
                <div className="mb-2 text-sm font-medium text-gray-600 dark:text-gray-400">現金餘額</div>
                <div className="text-3xl font-bold text-green-600">{formatCurrency(data.totals.cash)}</div>
                <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{data.accounts.cash.length} 個帳戶</div>
              </div>
              <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
                <div className="mb-2 text-sm font-medium text-gray-600 dark:text-gray-400">銀行餘額</div>
                <div className="text-3xl font-bold text-blue-600">{formatCurrency(data.totals.bank)}</div>
                <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{data.accounts.bank.length} 個帳戶</div>
              </div>
              <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
                <div className="mb-2 text-sm font-medium text-gray-600 dark:text-gray-400">零用金</div>
                <div className="text-3xl font-bold text-orange-600">{formatCurrency(data.totals.petty_cash)}</div>
                <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{data.accounts.petty_cash.length} 個帳戶</div>
              </div>
            </div>

            {/* 積分負債估算 */}
            {data.pointsLiability && data.pointsLiability.totalUnredeemedPoints > 0 && (
              <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
                <div className="flex items-center gap-2 mb-4">
                  <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">積分遞延成本</h2>
                  <span className="text-xs text-gray-400 dark:text-gray-500 bg-gray-100 dark:bg-gray-700 px-2 py-0.5 rounded">尚未反映在利潤中</span>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-lg border border-purple-200 bg-purple-50 p-4 dark:border-purple-800 dark:bg-purple-900/20">
                    <div className="mb-1 text-sm font-medium text-purple-800 dark:text-purple-400">全客戶未兌換積分</div>
                    <div className="text-2xl font-bold text-purple-600">{data.pointsLiability.totalUnredeemedPoints.toLocaleString()} 積分</div>
                    <div className="mt-1 text-xs text-purple-500 dark:text-purple-400">客戶手上累積、尚未使用</div>
                  </div>
                  <div className="rounded-lg border border-orange-200 bg-orange-50 p-4 dark:border-orange-800 dark:bg-orange-900/20">
                    <div className="mb-1 text-sm font-medium text-orange-800 dark:text-orange-400">每積分估計成本</div>
                    <div className="text-2xl font-bold text-orange-600">${data.pointsLiability.estimatedCostPerPoint.toFixed(1)}</div>
                    <div className="mt-1 text-xs text-orange-500 dark:text-orange-400">
                      依套餐兌換公式計算（含{data.pointsLiability.customerCount}位客戶）
                    </div>
                  </div>
                  <div className="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
                    <div className="mb-1 text-sm font-medium text-red-800 dark:text-red-400">預估積分負債</div>
                    <div className="text-2xl font-bold text-red-600">{formatCurrency(data.pointsLiability.estimatedLiability)}</div>
                    <div className="mt-1 text-xs text-red-500 dark:text-red-400">若客戶全數兌換，需付出的商品成本</div>
                  </div>
                </div>
                <p className="mt-3 text-xs text-gray-400 dark:text-gray-500">
                  * 依套餐兌換公式逐客戶計算（30點=$100、50點=$175、100點=$355，未達套餐每點$3.3）。兌換發生時才會從帳戶支出或轉為客戶購物金。
                </p>
              </div>
            )}

            {/* 當月支出分析 */}
            <MonthlyExpensesSection />

            {/* 今日現金流 */}
            <div className="mb-6 rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
              <h2 className="mb-4 text-xl font-semibold text-gray-900 dark:text-gray-100">今日現金流</h2>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-lg border border-green-200 bg-green-50 p-4 dark:border-green-800 dark:bg-green-900/20">
                  <div className="mb-1 text-sm font-medium text-green-800 dark:text-green-400">收入（銷售）</div>
                  <div className="text-2xl font-bold text-green-600">{formatCurrency(data.today.sales)}</div>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
                  <div className="mb-1 text-sm font-medium text-red-800 dark:text-red-400">支出</div>
                  <div className="text-2xl font-bold text-red-600">{formatCurrency(data.today.expenses)}</div>
                </div>
                <div className={`rounded-lg border p-4 ${data.today.netCashFlow >= 0
                  ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
                  : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'
                  }`}>
                  <div className={`mb-1 text-sm font-medium ${data.today.netCashFlow >= 0 ? 'text-emerald-800 dark:text-emerald-400' : 'text-red-800 dark:text-red-400'}`}>
                    淨現金流
                  </div>
                  <div className={`text-2xl font-bold ${data.today.netCashFlow >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {formatCurrency(data.today.netCashFlow)}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* 員工只看零用金 */}
        {!isAdmin && (
          <div className="mb-6 max-w-md">
            <div className="rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
              <div className="mb-2 text-sm font-medium text-gray-600 dark:text-gray-400">零用金</div>
              <div className="text-3xl font-bold text-orange-600">{formatCurrency(data.totals.petty_cash)}</div>
              <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{data.accounts.petty_cash.length} 個帳戶</div>
            </div>
          </div>
        )}

        {/* 各帳戶明細 */}
        <div className="space-y-6">
          {Object.entries(data.accounts).map(([type, accountList]) => {
            if (!isAdmin && type !== 'petty_cash') return null
            if (accountList.length === 0) return null

            const typeKey = type as keyof typeof ACCOUNT_TYPE_LABELS
            const totalBalance = accountList.reduce((sum, acc) => sum + acc.balance, 0)

            return (
              <div key={type} className="rounded-lg bg-white dark:bg-gray-800 shadow">
                <div className="border-b border-gray-200 dark:border-gray-700 px-6 py-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                      {ACCOUNT_TYPE_LABELS[typeKey]}帳戶
                    </h2>
                    <span className="text-lg font-bold text-gray-900 dark:text-gray-100">
                      總計：{formatCurrency(totalBalance)}
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-b bg-gray-50 dark:bg-gray-900">
                      <tr>
                        <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900 dark:text-gray-100">帳戶名稱</th>
                        <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900 dark:text-gray-100">餘額</th>
                        <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900 dark:text-gray-100">今日收入</th>
                        <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900 dark:text-gray-100">今日支出</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                      {accountList.map((account) => {
                        const todayExpense = data.today.expensesByAccount[account.id] || 0
                        const todaySales = data.today.salesByAccount?.[account.id] || 0
                        return (
                          <tr key={account.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                            <td className="px-6 py-4 text-sm font-medium text-gray-900 dark:text-gray-100">{account.account_name}</td>
                            <td className="px-6 py-4 text-right text-sm">
                              <span className={`font-semibold ${account.balance >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                {formatCurrency(account.balance)}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-right text-sm text-green-600">
                              {todaySales > 0 ? formatCurrency(todaySales) : '-'}
                            </td>
                            <td className="px-6 py-4 text-right text-sm text-red-600">
                              {todayExpense > 0 ? formatCurrency(todayExpense) : '-'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
