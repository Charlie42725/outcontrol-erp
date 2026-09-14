/**
 * 修復 2026-09-12 晚上收付款沒寫完整的資料，以及刪除一番賞留下的應付帳款
 *
 * 1. 收款 C0026 $5000（國泰）：應收已沖、帳戶沒入帳 → 補國泰銀行 +5000 與交易明細
 * 2. 七龍珠GT 應付：同一筆尾款付了三次（國泰 / 國泰公司戶 / 郵局 各 13000），
 *    AP 只記 13000 → 撤掉多出來的付款單與扣款交易，餘額加回對應帳戶
 *    （保留哪一筆由 --keep 指定：cathay | cathay_biz | post）
 * 3. 已刪除一番賞留下的未付 AP → 刪除（有付款紀錄的不動）
 *
 * 用法：
 *   node scripts/repair-2026-09-12-settlements.js --keep=cathay          # dry-run
 *   node scripts/repair-2026-09-12-settlements.js --keep=cathay --apply  # 實際寫入
 *
 * 可重複執行：每一步寫入前都會重新檢查狀態，已修過的會跳過。
 */

const fs = require('fs')
const path = require('path')
const { createClient } = require('@supabase/supabase-js')

function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env.local')
  const content = fs.readFileSync(envPath, 'utf8')
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    if (!process.env[key]) process.env[key] = value
  }
}

loadEnv()
const APPLY = process.argv.includes('--apply')
const keepArg = (process.argv.find(a => a.startsWith('--keep=')) || '').split('=')[1]
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const RECEIPT_ID = 'f9b193de-9c38-4667-a989-9b5dfbe001b4'
const CATHAY_ACCOUNT = '990396ad-9ef8-4791-8c1f-efeb5881f0d3'
const GT_AP_ID = 'f9bfce31-5f38-41d8-b876-15fe5b32500c'
const GT_PAYMENTS = {
  cathay: '80013291-e5aa-4970-b649-2fedb643d3de',     // 國泰銀行 13200（含 200 給艾爾帕布篇）
  cathay_biz: 'c08b7476-6db3-4a15-bce7-f984dda163ee', // 國泰公司戶 13000
  post: '977b6b91-aee3-4f38-93bc-dce7c18d50f4',       // 郵局 13000
}

function must(res, what) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}

// 只調帳戶餘額；tx 有給才寫交易明細
async function moveAccount(accountId, delta, tx) {
  const acc = must(await sb.from('accounts').select('id, account_name, balance').eq('id', accountId).single(), '讀帳戶')
  const before = Number(acc.balance) || 0
  const after = before + delta
  console.log(`   ${acc.account_name}: ${before} → ${after}`)
  if (!APPLY) return
  must(await sb.from('accounts').update({ balance: after, updated_at: new Date().toISOString() }).eq('id', accountId).eq('balance', acc.balance).select('id'), '更新帳戶')
  if (!tx) return
  must(await sb.from('account_transactions').insert({
    account_id: accountId,
    amount: Math.abs(delta),
    balance_before: before,
    balance_after: after,
    created_at: new Date().toISOString(),
    ...tx,
  }), '寫交易明細')
}

async function fixReceipt() {
  console.log('\n[1] 收款 C0026 $5000 補入國泰')
  const st = must(await sb.from('settlements').select('*').eq('id', RECEIPT_ID).maybeSingle(), '讀收款單')
  if (!st) return console.log('   收款單不存在，跳過')
  const tx = must(await sb.from('account_transactions').select('id').eq('ref_id', RECEIPT_ID), '讀交易')
  if (tx.length > 0) return console.log('   已有帳戶交易，跳過')
  await moveAccount(CATHAY_ACCOUNT, Number(st.amount), {
    transaction_type: 'customer_payment',
    ref_type: 'settlement',
    ref_id: RECEIPT_ID,
    note: '補記：2026-09-12 應收收款未入帳',
    // settlements.created_at 是不帶時區的 UTC；記回收款當下，不要算進今天的現金流
    created_at: new Date(st.created_at + 'Z').toISOString(),
  })
  if (APPLY) must(await sb.from('settlements').update({ account_id: CATHAY_ACCOUNT }).eq('id', RECEIPT_ID), '更新收款單帳戶')
}

async function fixGtTriplePayment() {
  console.log('\n[2] 七龍珠GT 重複付款')
  if (!GT_PAYMENTS[keepArg]) {
    console.log('   需要指定 --keep=cathay|cathay_biz|post（實際匯款的是哪一筆），跳過')
    return
  }
  const ap = must(await sb.from('partner_accounts').select('id, amount, received_paid, status').eq('id', GT_AP_ID).single(), '讀 AP')
  const allocs = must(await sb.from('settlement_allocations').select('id, settlement_id, amount').eq('partner_account_id', GT_AP_ID), '讀分配')
  const allocSum = allocs.reduce((s, a) => s + Number(a.amount), 0)
  console.log(`   AP amount=${ap.amount} received_paid=${ap.received_paid} 分配合計=${allocSum}`)

  for (const [name, settlementId] of Object.entries(GT_PAYMENTS)) {
    if (name === keepArg) continue
    const st = must(await sb.from('settlements').select('*').eq('id', settlementId).maybeSingle(), '讀付款單')
    if (!st) { console.log(`   ${name} 付款單已刪除，跳過`); continue }
    const stAllocs = must(await sb.from('settlement_allocations').select('id, partner_account_id, amount').eq('settlement_id', settlementId), '讀分配')

    // 國泰那筆含 200 給艾爾帕布篇，那 200 是真的付款，只撤 GT 的部分
    const others = stAllocs.filter(a => a.partner_account_id !== GT_AP_ID)
    const gtPart = stAllocs.filter(a => a.partner_account_id === GT_AP_ID).reduce((s, a) => s + Number(a.amount), 0)

    // 直接撤掉那筆扣款（而不是另記一筆退款），日結／現金流才不會同時出現付款與退款
    const txs = must(await sb.from('account_transactions').select('id, account_id, amount').eq('ref_type', 'settlement').eq('ref_id', settlementId).eq('transaction_type', 'purchase_payment'), '讀交易')
    if (txs.length !== 1) { console.log(`   ${name} 找到 ${txs.length} 筆扣款交易，預期 1 筆，跳過`); continue }
    const tx = txs[0]

    console.log(`   撤回 ${name} 付款 GT 部分 $${gtPart}（付款單原 $${st.amount}）`)
    await moveAccount(tx.account_id, gtPart)

    if (others.length > 0) {
      const rest = Number(st.amount) - gtPart
      console.log(`   保留非 GT 分配 $${rest}，付款單與交易金額改為 ${rest}`)
      if (APPLY) {
        must(await sb.from('settlement_allocations').delete().eq('settlement_id', settlementId).eq('partner_account_id', GT_AP_ID), '刪 GT 分配')
        must(await sb.from('settlements').update({ amount: rest }).eq('id', settlementId), '更新付款單金額')
        must(await sb.from('account_transactions').update({ amount: rest, note: `原 ${st.amount}，重複付款的七龍珠GT ${gtPart} 已撤回` }).eq('id', tx.id), '更新交易')
      }
    } else if (APPLY) {
      must(await sb.from('account_transactions').delete().eq('id', tx.id), '刪交易')
      must(await sb.from('settlement_allocations').delete().eq('settlement_id', settlementId), '刪分配')
      must(await sb.from('settlements').delete().eq('id', settlementId), '刪付款單')
    }
  }
  console.log('   AP received_paid 維持 13000（本來就只記了一次）')
}

async function fixOrphanKujiAp() {
  console.log('\n[3] 已刪除一番賞留下的 AP')
  const aps = must(await sb.from('partner_accounts').select('id, partner_code, ref_id, amount, received_paid').eq('ref_type', 'ichiban_kuji'), '讀 AP')
  const kujis = must(await sb.from('ichiban_kuji').select('id').in('id', aps.map(a => a.ref_id)), '讀一番賞')
  const alive = new Set(kujis.map(k => k.id))
  for (const ap of aps.filter(a => !alive.has(a.ref_id))) {
    const allocs = must(await sb.from('settlement_allocations').select('id').eq('partner_account_id', ap.id), '讀分配')
    if (allocs.length > 0 || Number(ap.received_paid) > 0) {
      console.log(`   ${ap.id} ${ap.partner_code} $${ap.amount} 有付款紀錄，不動`)
      continue
    }
    console.log(`   刪除 ${ap.id} ${ap.partner_code} $${ap.amount}`)
    if (APPLY) must(await sb.from('partner_accounts').delete().eq('id', ap.id), '刪 AP')
  }
}

;(async () => {
  console.log(APPLY ? '=== APPLY 模式：會寫入資料庫 ===' : '=== DRY-RUN：只顯示，不寫入 ===')
  await fixReceipt()
  await fixGtTriplePayment()
  await fixOrphanKujiAp()
})().catch(e => { console.error(e); process.exit(1) })
