import { SupabaseClient } from '@supabase/supabase-js'

export interface AllocationInput {
  partner_account_id: string
  amount: number
}

export interface AppliedAllocation {
  id: string
  ref_type: string | null
  ref_id: string | null
  prevReceivedPaid: number
  prevStatus: string
}

/**
 * 找出收付款要進的帳戶（accounts 表）。
 *
 * 收付款一定要落到某個帳戶上，找不到就要擋下來 —— 以前找不到只回 warning，
 * 結果應收／應付已經沖掉，帳戶餘額卻沒動（2026-09-12 C0026 收 5000 進國泰就是這樣掉的）。
 */
export async function resolvePaymentAccount(
  supabase: SupabaseClient<any>,
  accountId: string | null | undefined,
  method: string | null | undefined
): Promise<{ ok: true; accountId: string } | { ok: false; error: string }> {
  if (accountId) {
    const { data, error } = await (supabase.from('accounts') as any)
      .select('id, is_active, account_name')
      .eq('id', accountId)
      .maybeSingle()
    if (error) return { ok: false, error: `讀取帳戶失敗: ${error.message}` }
    if (!data) return { ok: false, error: '找不到指定的帳戶' }
    if (!data.is_active) return { ok: false, error: `帳戶 ${data.account_name} 已停用` }
    return { ok: true, accountId: data.id }
  }

  if (!method || method === 'pending') {
    return { ok: false, error: '請選擇收付款帳戶' }
  }

  const { data, error } = await (supabase.from('accounts') as any)
    .select('id')
    .eq('payment_method_code', method)
    .eq('is_active', true)
    .limit(2)
  if (error) return { ok: false, error: `讀取帳戶失敗: ${error.message}` }
  if (!data || data.length === 0) return { ok: false, error: `找不到付款方式 ${method} 對應的帳戶` }
  if (data.length > 1) return { ok: false, error: `付款方式 ${method} 對應到多個帳戶，請直接選擇帳戶` }
  return { ok: true, accountId: data[0].id }
}

/**
 * 把分配金額沖到 partner_accounts（received_paid / status），每一步都檢查錯誤。
 *
 * - 以最新的 received_paid 驗證不超付
 * - UPDATE 帶 received_paid 舊值當條件，被別的請求搶先改過就中止
 * - 任何一筆失敗會把這次已經沖掉的還原，回傳 ok:false
 *
 * 不要寫 balance，它是 generated column。
 */
export async function applyAllocations(
  supabase: SupabaseClient<any>,
  allocations: AllocationInput[],
  direction: 'AR' | 'AP'
): Promise<{ ok: true; applied: AppliedAllocation[] } | { ok: false; error: string }> {
  const applied: AppliedAllocation[] = []

  const fail = async (error: string) => {
    await revertAllocations(supabase, applied)
    return { ok: false as const, error }
  }

  for (const allocation of allocations) {
    const { data: pa, error: readError } = await (supabase.from('partner_accounts') as any)
      .select('id, direction, amount, received_paid, status, ref_type, ref_id')
      .eq('id', allocation.partner_account_id)
      .maybeSingle()

    if (readError) return fail(`讀取帳款失敗: ${readError.message}`)
    if (!pa) return fail(`找不到帳款: ${allocation.partner_account_id}`)
    if (pa.direction !== direction) {
      return fail(direction === 'AR' ? '只能沖銷應收帳款' : '只能沖銷應付帳款')
    }

    const prevReceivedPaid = Number(pa.received_paid) || 0
    const remaining = Number(pa.amount) - prevReceivedPaid
    if (allocation.amount > remaining + 0.01) {
      return fail(`沖銷金額 ${allocation.amount} 超過未結餘額 ${remaining}，請重新整理頁面`)
    }

    const newReceivedPaid = prevReceivedPaid + allocation.amount
    const newStatus = newReceivedPaid >= Number(pa.amount) ? 'paid' : newReceivedPaid > 0 ? 'partial' : 'unpaid'

    let updateQuery = (supabase.from('partner_accounts') as any)
      .update({ received_paid: newReceivedPaid, status: newStatus })
      .eq('id', pa.id)
    updateQuery = pa.received_paid === null
      ? updateQuery.is('received_paid', null)
      : updateQuery.eq('received_paid', pa.received_paid)
    const { data: updated, error: updateError } = await updateQuery.select('id')

    if (updateError) return fail(`更新帳款失敗: ${updateError.message}`)
    if (!updated || updated.length === 0) return fail('帳款剛被其他操作更新，請重新整理後再試')

    applied.push({
      id: pa.id,
      ref_type: pa.ref_type,
      ref_id: pa.ref_id,
      prevReceivedPaid,
      prevStatus: pa.status,
    })
  }

  return { ok: true, applied }
}

export async function revertAllocations(
  supabase: SupabaseClient<any>,
  applied: AppliedAllocation[]
) {
  for (const a of applied) {
    const { error } = await (supabase.from('partner_accounts') as any)
      .update({ received_paid: a.prevReceivedPaid, status: a.prevStatus })
      .eq('id', a.id)
    if (error) {
      console.error(`[Settlement] 還原帳款 ${a.id} 失敗（received_paid 應為 ${a.prevReceivedPaid}）:`, error.message)
    }
  }
}

/** 刪掉建到一半的 settlement（allocations 先刪，避免 FK 擋住） */
export async function deleteSettlement(supabase: SupabaseClient<any>, settlementId: string) {
  await (supabase.from('settlement_allocations') as any).delete().eq('settlement_id', settlementId)
  const { error } = await (supabase.from('settlements') as any).delete().eq('id', settlementId)
  if (error) console.error(`[Settlement] 刪除 settlement ${settlementId} 失敗:`, error.message)
}
