import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'

// GET /api/finance/monthly-expenses?month=2026-05
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const monthParam = searchParams.get('month') // YYYY-MM

    // Default to current Taiwan month
    let year: number
    let month: number

    if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      const [y, m] = monthParam.split('-').map(Number)
      year = y
      month = m
    } else {
      const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }))
      year = now.getFullYear()
      month = now.getMonth() + 1
    }

    const dateFrom = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const dateTo = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

    // 1. 日常支出 by category
    const { data: expensesRaw, error: expensesError } = await (supabaseServer
      .from('expenses') as any)
      .select('amount, category, note')
      .gte('date', dateFrom)
      .lte('date', dateTo)

    if (expensesError) {
      return NextResponse.json({ ok: false, error: expensesError.message }, { status: 500 })
    }

    const expensesByCategory: Record<string, number> = {}
    let expensesTotal = 0
    ;(expensesRaw || []).forEach((e: any) => {
      const cat = e.category || '其他'
      expensesByCategory[cat] = (expensesByCategory[cat] || 0) + (e.amount || 0)
      expensesTotal += e.amount || 0
    })

    const expensesBreakdown = Object.entries(expensesByCategory)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount)

    // 2. 已付貨款 (settlements with direction='payment') by vendor
    const { data: settlementsRaw, error: settlementsError } = await (supabaseServer
      .from('settlements') as any)
      .select('amount, partner_code, partner_type, note')
      .eq('partner_type', 'vendor')
      .eq('direction', 'payment')
      .gte('trans_date', dateFrom)
      .lte('trans_date', dateTo)

    if (settlementsError) {
      return NextResponse.json({ ok: false, error: settlementsError.message }, { status: 500 })
    }

    // Fetch vendor names
    const vendorCodesFromSettlements: string[] = [...new Set<string>(
      (settlementsRaw || []).map((s: any) => s.partner_code).filter(Boolean)
    )]

    let vendorNameMap: Record<string, string> = {}
    if (vendorCodesFromSettlements.length > 0) {
      const { data: vendors } = await (supabaseServer
        .from('vendors') as any)
        .select('vendor_code, vendor_name')
        .in('vendor_code', vendorCodesFromSettlements)
      ;(vendors || []).forEach((v: any) => {
        vendorNameMap[v.vendor_code] = v.vendor_name
      })
    }

    const vendorPaymentMap: Record<string, { vendor_name: string; amount: number; count: number }> = {}
    let vendorPaymentsTotal = 0
    ;(settlementsRaw || []).forEach((s: any) => {
      const code = s.partner_code || '未知廠商'
      if (!vendorPaymentMap[code]) {
        vendorPaymentMap[code] = {
          vendor_name: vendorNameMap[code] || code,
          amount: 0,
          count: 0,
        }
      }
      vendorPaymentMap[code].amount += s.amount || 0
      vendorPaymentMap[code].count += 1
      vendorPaymentsTotal += s.amount || 0
    })

    const vendorPaymentsBreakdown = Object.entries(vendorPaymentMap)
      .map(([vendor_code, v]) => ({ vendor_code, ...v }))
      .sort((a, b) => b.amount - a.amount)

    // 3. 現金進貨 (purchases.is_paid=true 且當月建立) by vendor
    const { data: cashPurchasesRaw, error: cashPurchasesError } = await (supabaseServer
      .from('purchases') as any)
      .select('total, vendor_code, purchase_date, purchase_no')
      .eq('is_paid', true)
      .neq('status', 'cancelled')
      .gte('purchase_date', dateFrom)
      .lte('purchase_date', dateTo + 'T23:59:59')

    if (cashPurchasesError) {
      return NextResponse.json({ ok: false, error: cashPurchasesError.message }, { status: 500 })
    }

    // Fetch vendor names for cash purchases (may overlap with settlements)
    const vendorCodesFromPurchases: string[] = [...new Set<string>(
      (cashPurchasesRaw || []).map((p: any) => p.vendor_code).filter(Boolean)
    )]
    const newCodes = vendorCodesFromPurchases.filter(c => !vendorNameMap[c])
    if (newCodes.length > 0) {
      const { data: vendors2 } = await (supabaseServer
        .from('vendors') as any)
        .select('vendor_code, vendor_name')
        .in('vendor_code', newCodes)
      ;(vendors2 || []).forEach((v: any) => {
        vendorNameMap[v.vendor_code] = v.vendor_name
      })
    }

    const cashPurchaseMap: Record<string, { vendor_name: string; amount: number; count: number }> = {}
    let cashPurchasesTotal = 0
    ;(cashPurchasesRaw || []).forEach((p: any) => {
      const code = p.vendor_code || '未知廠商'
      if (!cashPurchaseMap[code]) {
        cashPurchaseMap[code] = {
          vendor_name: vendorNameMap[code] || code,
          amount: 0,
          count: 0,
        }
      }
      cashPurchaseMap[code].amount += p.total || 0
      cashPurchaseMap[code].count += 1
      cashPurchasesTotal += p.total || 0
    })

    const cashPurchasesBreakdown = Object.entries(cashPurchaseMap)
      .map(([vendor_code, v]) => ({ vendor_code, ...v }))
      .sort((a, b) => b.amount - a.amount)

    const grandTotal = expensesTotal + vendorPaymentsTotal + cashPurchasesTotal

    return NextResponse.json({
      ok: true,
      data: {
        month: `${year}-${String(month).padStart(2, '0')}`,
        dateFrom,
        dateTo,
        summary: {
          expenses: expensesTotal,
          vendorPayments: vendorPaymentsTotal,
          cashPurchases: cashPurchasesTotal,
          total: grandTotal,
        },
        expensesBreakdown,
        vendorPaymentsBreakdown,
        cashPurchasesBreakdown,
      },
    })
  } catch (error) {
    console.error('Monthly expenses error:', error)
    return NextResponse.json({ ok: false, error: '系統錯誤' }, { status: 500 })
  }
}
