import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'
import { updateAccountBalance } from '@/lib/account-service'
import { getTaiwanTime } from '@/lib/timezone'

const TIERS = [
  { points: 100, value: 35500 },
  { points: 50,  value: 17500 },
  { points: 30,  value: 10000 },
]
const STANDARD_RATE = 330

function calcRedemptionValue(points: number): { value: number; breakdown: string } {
  let remaining = points
  let total = 0
  const parts: string[] = []

  for (const tier of TIERS) {
    if (remaining >= tier.points) {
      const count = Math.floor(remaining / tier.points)
      total += count * tier.value
      parts.push(`${count}×${tier.points}點套餐=$${(count * tier.value).toLocaleString()}`)
      remaining -= count * tier.points
    }
  }

  if (remaining > 0) {
    const stdTotal = remaining * STANDARD_RATE
    total += stdTotal
    parts.push(`${remaining}點×$${STANDARD_RATE}=$${stdTotal.toLocaleString()}`)
  }

  return { value: total, breakdown: parts.join(' + ') }
}

// GET /api/points-redemption?points=N        — 預覽兌換金額，不改資料
// GET /api/points-redemption?date_from=&date_to= — 列出期間兌換記錄
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const dateFrom = params.get('date_from')
  const dateTo = params.get('date_to')

  // 列表模式
  if (dateFrom || dateTo) {
    let query = (supabaseServer.from('points_redemptions') as any)
      .select('id, customer_code, points_used, redemption_type, value_amount, tier_label, account_id, note, created_at')
      .order('created_at', { ascending: false })

    if (dateFrom) query = query.gte('created_at', dateFrom + 'T00:00:00+08:00')
    if (dateTo)   query = query.lte('created_at', dateTo + 'T23:59:59+08:00')

    const { data, error } = await query
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, data: data || [] })
  }

  // 預覽模式
  const points = parseInt(params.get('points') || '0')
  if (!points || points <= 0) {
    return NextResponse.json({ ok: false, error: '請提供有效積分數量' }, { status: 400 })
  }
  const result = calcRedemptionValue(points)
  return NextResponse.json({ ok: true, data: result })
}

// POST /api/points-redemption  — 執行兌換
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { customer_code, points_used, redemption_type, account_id, note } = body

    if (!customer_code || !points_used || !redemption_type) {
      return NextResponse.json({ ok: false, error: '缺少必要欄位' }, { status: 400 })
    }
    if (!['cash', 'store_credit'].includes(redemption_type)) {
      return NextResponse.json({ ok: false, error: '兌換類型錯誤' }, { status: 400 })
    }
    if (redemption_type === 'cash' && !account_id) {
      return NextResponse.json({ ok: false, error: '換現金需指定支出帳戶' }, { status: 400 })
    }

    const pointsNum = parseInt(points_used)
    if (isNaN(pointsNum) || pointsNum <= 0) {
      return NextResponse.json({ ok: false, error: '積分數量無效' }, { status: 400 })
    }

    // 讀取客戶
    const { data: customer, error: customerError } = await (supabaseServer
      .from('customers') as any)
      .select('id, customer_name, loyalty_points, store_credit, credit_limit')
      .eq('customer_code', customer_code)
      .single()

    if (customerError || !customer) {
      return NextResponse.json({ ok: false, error: '客戶不存在' }, { status: 404 })
    }
    if (customer.loyalty_points < pointsNum) {
      return NextResponse.json(
        { ok: false, error: `積分不足，現有 ${customer.loyalty_points} 點` },
        { status: 400 }
      )
    }

    const { value: redemptionValue, breakdown } = calcRedemptionValue(pointsNum)
    const redemptionId = crypto.randomUUID()
    const now = getTaiwanTime()
    const newPoints = customer.loyalty_points - pointsNum

    // 1. 扣積分
    const { error: ptErr } = await (supabaseServer.from('customers') as any)
      .update({ loyalty_points: newPoints })
      .eq('customer_code', customer_code)

    if (ptErr) {
      return NextResponse.json({ ok: false, error: '積分扣除失敗' }, { status: 500 })
    }

    // 2. 積分日誌
    await (supabaseServer.from('customer_points_logs') as any).insert({
      customer_code,
      amount: -pointsNum,
      balance_before: customer.loyalty_points,
      balance_after: newPoints,
      type: 'redeem',
      ref_type: 'points_redemption',
      ref_id: redemptionId,
      note: `兌換${redemption_type === 'cash' ? '現金' : '購物金'} (${breakdown})${note ? ' - ' + note : ''}`,
      created_at: now,
    })

    // 3. 依兌換類型處理
    if (redemption_type === 'cash') {
      // 借：積分負債 / 貸：現金帳戶
      const accountResult = await updateAccountBalance({
        supabase: supabaseServer,
        accountId: account_id,
        amount: redemptionValue,
        direction: 'decrease',
        transactionType: 'points_redemption' as any,
        referenceId: redemptionId,
        note: `積分兌換現金 - ${customer.customer_name} ${pointsNum}點 (${breakdown})`,
      })

      if (!accountResult.success) {
        // 回滾積分
        await (supabaseServer.from('customers') as any)
          .update({ loyalty_points: customer.loyalty_points })
          .eq('customer_code', customer_code)
        return NextResponse.json(
          { ok: false, error: `帳戶更新失敗: ${accountResult.error}` },
          { status: 500 }
        )
      }
    } else {
      // 換購物金：積分負債 → 客戶購物金
      const newCredit = (customer.store_credit || 0) + redemptionValue
      const { error: creditErr } = await (supabaseServer.from('customers') as any)
        .update({ store_credit: newCredit })
        .eq('customer_code', customer_code)

      if (creditErr) {
        // 回滾積分
        await (supabaseServer.from('customers') as any)
          .update({ loyalty_points: customer.loyalty_points })
          .eq('customer_code', customer_code)
        return NextResponse.json({ ok: false, error: '購物金更新失敗' }, { status: 500 })
      }

      // 購物金日誌
      await (supabaseServer.from('customer_balance_logs') as any).insert({
        customer_code,
        amount: redemptionValue,
        balance_before: customer.store_credit || 0,
        balance_after: newCredit,
        type: 'recharge',
        ref_type: 'points_redemption',
        ref_id: redemptionId,
        note: `積分兌換購物金 ${pointsNum}點 (${breakdown})`,
        created_at: now,
      })
    }

    // 4. 兌換主紀錄
    await (supabaseServer.from('points_redemptions') as any).insert({
      id: redemptionId,
      customer_code,
      points_used: pointsNum,
      redemption_type,
      value_amount: redemptionValue,
      tier_label: breakdown,
      account_id: redemption_type === 'cash' ? account_id : null,
      note: note || null,
      created_at: now,
    })

    return NextResponse.json({
      ok: true,
      data: {
        points_used: pointsNum,
        value_amount: redemptionValue,
        breakdown,
        new_points_balance: newPoints,
      },
    })
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error.message || '系統錯誤' },
      { status: 500 }
    )
  }
}
