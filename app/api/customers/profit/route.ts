import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'

// GET /api/customers/profit - Get profit/loss for all customers
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const dateFrom = searchParams.get('date_from')
    const dateTo = searchParams.get('date_to')

    // 批次載入全部銷售資料（避免 Supabase 1000 筆上限）
    const buildQuery = () => {
      let q = (supabaseServer
        .from('sales') as any)
        .select(`
          customer_code,
          total,
          subtotal,
          sale_date,
          sale_items (
            quantity,
            price,
            cost,
            store_credit_qty,
            store_credit_amount
          )
        `)
        .not('customer_code', 'is', null)
        .order('created_at', { ascending: false })
      if (dateFrom) q = q.gte('sale_date', dateFrom)
      if (dateTo) q = q.lte('sale_date', dateTo)
      return q
    }

    const BATCH = 1000
    let from = 0
    const salesData: any[] = []
    let salesError: any = null

    while (true) {
      const { data: batch, error: batchError } = await buildQuery().range(from, from + BATCH - 1)
      if (batchError) { salesError = batchError; break }
      if (!batch || batch.length === 0) break
      salesData.push(...batch)
      if (batch.length < BATCH) break
      from += BATCH
    }

    if (salesError) {
      console.error('[Customers Profit API] Error:', salesError)
      return NextResponse.json({ ok: false, error: salesError.message }, { status: 500 })
    }

    // 批次載入積分兌換成本（換現金 + 換購物金，POS換貨已在 sale_items 認列）
    const buildRedemptionQuery = () => {
      let q = (supabaseServer
        .from('points_redemptions') as any)
        .select('customer_code, value_amount, redemption_type, created_at')
        .in('redemption_type', ['cash', 'store_credit'])
      if (dateFrom) q = q.gte('created_at', dateFrom)
      if (dateTo) q = q.lte('created_at', dateTo + 'T23:59:59')
      return q
    }

    let redemptionFrom = 0
    const redemptionData: any[] = []
    while (true) {
      const { data: batch, error: batchError } = await buildRedemptionQuery().range(redemptionFrom, redemptionFrom + BATCH - 1)
      if (batchError) break
      if (!batch || batch.length === 0) break
      redemptionData.push(...batch)
      if (batch.length < BATCH) break
      redemptionFrom += BATCH
    }

    // 按客户汇总
    const customerStats: Record<string, {
      total_sales: number
      total_cost: number
      order_count: number
    }> = {}

    for (const sale of salesData || []) {
      const code = sale.customer_code
      if (!code) continue

      if (!customerStats[code]) {
        customerStats[code] = { total_sales: 0, total_cost: 0, order_count: 0 }
      }

      // 使用 Gross Sales (subtotal) 計算營收
      const grossSales = sale.subtotal || (sale.sale_items || []).reduce(
        (sum: number, item: any) => sum + (item.price || 0) * (item.quantity || 0), 0
      )
      customerStats[code].total_sales += grossSales
      customerStats[code].order_count += 1

      // 銷售成本：sale_items.cost（含 POS 換貨的商品成本，積分底數應設為 0）
      for (const item of sale.sale_items || []) {
        const effectiveQty = (item.quantity || 0) - (item.store_credit_qty || 0)
        customerStats[code].total_cost += (item.cost || 0) * effectiveQty + (item.store_credit_amount || 0)
      }
    }

    // 加入積分兌換成本（換現金 + 換購物金）
    for (const redemption of redemptionData) {
      const code = redemption.customer_code
      if (!code) continue
      if (!customerStats[code]) {
        customerStats[code] = { total_sales: 0, total_cost: 0, order_count: 0 }
      }
      customerStats[code].total_cost += Number(redemption.value_amount) || 0
    }

    // 转换为数组格式
    const result = Object.entries(customerStats).map(([customer_code, stats]) => ({
      customer_code,
      total_sales: stats.total_sales,
      total_cost: stats.total_cost,
      net_profit: stats.total_sales - stats.total_cost,
      order_count: stats.order_count,
    }))

    return NextResponse.json({ ok: true, data: result })
  } catch (err) {
    console.error('[Customers Profit API] Error:', err)
    return NextResponse.json({ ok: false, error: '系統錯誤' }, { status: 500 })
  }
}
