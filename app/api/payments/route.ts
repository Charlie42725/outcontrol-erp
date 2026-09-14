import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'
import { settlementSchema } from '@/lib/schemas'
import { fromZodError } from 'zod-validation-error'
import { updateAccountBalance } from '@/lib/account-service'
import { applyAllocations, deleteSettlement, resolvePaymentAccount, revertAllocations } from '@/lib/settlement-service'
import { getTaiwanDateString } from '@/lib/timezone'

// POST /api/payments - Create payment (vendor payment)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    // Add direction for payment
    const data = {
      ...body,
      partner_type: 'vendor',
      direction: 'payment',
    }

    // Validate input
    const validation = settlementSchema.safeParse(data)
    if (!validation.success) {
      const error = fromZodError(validation.error)
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 400 }
      )
    }

    const draft = validation.data

    // Verify total amount matches allocations
    const allocationsTotal = draft.allocations.reduce((sum, a) => sum + a.amount, 0)
    if (Math.abs(allocationsTotal - draft.amount) > 0.01) {
      return NextResponse.json(
        { ok: false, error: '分配金額與付款金額不符' },
        { status: 400 }
      )
    }

    // 先確定錢從哪個帳戶出，找不到就不建單
    const resolved = await resolvePaymentAccount(supabaseServer, draft.account_id, draft.method)
    if (!resolved.ok) {
      return NextResponse.json({ ok: false, error: resolved.error }, { status: 400 })
    }
    const accountId = resolved.accountId

    // Create settlement（使用台灣時間）
    const { data: settlement, error: settlementError } = await (supabaseServer
      .from('settlements') as any)
      .insert({
        partner_type: draft.partner_type,
        partner_code: draft.partner_code,
        trans_date: getTaiwanDateString(),
        direction: draft.direction,
        method: draft.method || 'cash',
        amount: draft.amount,
        note: draft.note || null,
        account_id: accountId,
      })
      .select()
      .single()

    if (settlementError) {
      return NextResponse.json(
        { ok: false, error: settlementError.message },
        { status: 500 }
      )
    }

    // Create allocations
    const { error: allocationsError } = await (supabaseServer
      .from('settlement_allocations') as any)
      .insert(
        draft.allocations.map((a) => ({
          settlement_id: settlement.id,
          partner_account_id: a.partner_account_id,
          amount: a.amount,
        }))
      )

    if (allocationsError) {
      await deleteSettlement(supabaseServer, settlement.id)
      return NextResponse.json(
        { ok: false, error: allocationsError.message },
        { status: 500 }
      )
    }

    // 沖銷 AP：每筆都檢查錯誤，失敗整張付款單撤回。
    // 以前這裡不檢查錯誤、而且先扣帳戶才沖 AP —— 2026-09-12 七龍珠GT 應付沒消，
    // 使用者以為沒付成功連付三次，三個帳戶各被扣 13000。
    const allocationResult = await applyAllocations(supabaseServer, draft.allocations, 'AP')
    if (!allocationResult.ok) {
      await deleteSettlement(supabaseServer, settlement.id)
      return NextResponse.json({ ok: false, error: allocationResult.error }, { status: 400 })
    }

    // 帳戶扣款放最後，失敗就把 AP 還原、付款單刪掉
    const accountUpdate = await updateAccountBalance({
      supabase: supabaseServer,
      accountId,
      paymentMethod: draft.method || 'cash',
      amount: draft.amount,
      direction: 'decrease', // 付款 = 現金流出
      transactionType: 'purchase_payment', // 付款給供應商
      referenceId: settlement.id,
      note: draft.note
    })

    if (!accountUpdate.success || !accountUpdate.accountId) {
      await revertAllocations(supabaseServer, allocationResult.applied)
      await deleteSettlement(supabaseServer, settlement.id)
      return NextResponse.json(
        { ok: false, error: `帳戶扣款失敗: ${accountUpdate.error || accountUpdate.warning || '未知錯誤'}` },
        { status: 500 }
      )
    }

    const purchaseIdsToCheck = new Set<string>()
    for (const a of allocationResult.applied) {
      if (a.ref_type === 'purchase' && a.ref_id) purchaseIdsToCheck.add(a.ref_id)
    }

    // ===== 檢查進貨單是否已全部付清，更新 is_paid =====
    for (const purchaseId of Array.from(purchaseIdsToCheck)) {
      const { data: purchaseAPs } = await (supabaseServer
        .from('partner_accounts') as any)
        .select('amount, received_paid')
        .eq('ref_type', 'purchase')
        .eq('ref_id', purchaseId)

      if (!purchaseAPs) continue

      const allPaid = purchaseAPs.every((ap: any) => ap.received_paid >= ap.amount)
      if (!allPaid) continue

      await (supabaseServer
        .from('purchases') as any)
        .update({ is_paid: true })
        .eq('id', purchaseId)
    }

    return NextResponse.json({ ok: true, data: settlement }, { status: 201 })
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: '系統錯誤' },
      { status: 500 }
    )
  }
}
