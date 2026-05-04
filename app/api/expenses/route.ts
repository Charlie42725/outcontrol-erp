import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'
import { expenseSchema } from '@/lib/schemas'
import { fromZodError } from 'zod-validation-error'
import { updateAccountBalance } from '@/lib/account-service'

// GET /api/expenses - List expenses
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const category = searchParams.get('category')
    const accountId = searchParams.get('account_id')
    const dateFrom = searchParams.get('date_from')
    const dateTo = searchParams.get('date_to')
    const pageParam = searchParams.get('page')
    const pageSize = parseInt(searchParams.get('pageSize') || '20')

    const applyFilters = (q: any) => {
      if (category) q = q.eq('category', category)
      if (accountId) q = q.eq('account_id', accountId)
      if (dateFrom) q = q.gte('date', dateFrom)
      if (dateTo) q = q.lte('date', dateTo)
      return q
    }

    // 分頁模式（UI 使用）
    if (pageParam !== null) {
      const page = Math.max(1, parseInt(pageParam) || 1)

      // 取得符合條件的總筆數與總金額（只抓 amount 欄位，輕量）
      const { data: allAmounts, error: sumError } = await applyFilters(
        (supabaseServer.from('expenses') as any).select('amount')
      )
      if (sumError) return NextResponse.json({ ok: false, error: sumError.message }, { status: 500 })

      const total = allAmounts?.length || 0
      const totalAmount = (allAmounts || []).reduce((s: number, r: any) => s + (r.amount || 0), 0)
      const totalPages = Math.ceil(total / pageSize)

      // 取得當頁資料
      const from = (page - 1) * pageSize
      const { data, error } = await applyFilters(
        (supabaseServer.from('expenses') as any)
          .select(`*, accounts:account_id (id, account_name, account_type, balance)`)
          .order('date', { ascending: false })
          .order('created_at', { ascending: false })
      ).range(from, from + pageSize - 1)

      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })

      return NextResponse.json({
        ok: true,
        data: data || [],
        meta: { total, totalAmount, page, pageSize, totalPages }
      })
    }

    // 全量模式（報表使用，無 page 參數）
    let query = applyFilters(
      (supabaseServer.from('expenses') as any)
        .select(`*, accounts:account_id (id, account_name, account_type, balance)`)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
    )

    const BATCH = 1000
    let batchFrom = 0
    const allData: any[] = []
    let fetchError: any = null

    while (true) {
      const { data: batch, error: batchError } = await query.range(batchFrom, batchFrom + BATCH - 1)
      if (batchError) { fetchError = batchError; break }
      if (!batch || batch.length === 0) break
      allData.push(...batch)
      if (batch.length < BATCH) break
      batchFrom += BATCH
    }

    if (fetchError) return NextResponse.json({ ok: false, error: fetchError.message }, { status: 500 })

    return NextResponse.json({ ok: true, data: allData })
  } catch (error) {
    return NextResponse.json({ ok: false, error: '系統錯誤' }, { status: 500 })
  }
}

// POST /api/expenses - Create new expense
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    // Validate input
    const validation = expenseSchema.safeParse(body)
    if (!validation.success) {
      const error = fromZodError(validation.error)
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 400 }
      )
    }

    const expense = validation.data

    // 取得台灣時間 (UTC+8)
    const now = new Date()
    const taiwanTime = new Date(now.getTime() + 8 * 60 * 60 * 1000)

    // Insert expense
    const { data, error } = await (supabaseServer
      .from('expenses') as any)
      .insert({
        date: expense.date,
        category: expense.category,
        amount: expense.amount,
        account_id: expense.account_id || null,
        note: expense.note || null,
        created_at: taiwanTime.toISOString(),
      })
      .select()
      .single()

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      )
    }

    // 更新帳戶餘額（如果有指定帳戶）
    if (data.account_id) {
      const accountUpdate = await updateAccountBalance({
        supabase: supabaseServer,
        accountId: data.account_id,
        amount: data.amount,
        direction: 'decrease', // 費用 = 現金流出
        transactionType: 'expense',
        referenceId: data.id.toString(),
        note: data.note
      })

      if (!accountUpdate.success) {
        console.error(`[Expenses API] 費用 ${data.id} 更新帳戶餘額失敗:`, accountUpdate.error)
        // 回滾 expense（費用記錄需精準）
        await (supabaseServer.from('expenses') as any).delete().eq('id', data.id)
        return NextResponse.json(
          { ok: false, error: `更新帳戶失敗: ${accountUpdate.error}` },
          { status: 500 }
        )
      }
    }

    return NextResponse.json(
      { ok: true, data },
      { status: 201 }
    )
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: '系統錯誤' },
      { status: 500 }
    )
  }
}
