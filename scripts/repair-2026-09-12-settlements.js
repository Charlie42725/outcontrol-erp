/**
 * 修復 2026-09-12 晚上收付款沒寫完整的資料，以及刪除一番賞留下的應付帳款
 *
 * 1. 收款 C0026 $5000（國泰）：應收已沖、帳戶沒入帳 → 補國泰銀行 +5000 與交易明細
 * 2. V0006 三筆付款（國泰 13200 / 國泰公司戶 13000 / 郵局 13000，共 39200）是真的，
 *    要付的是 艾爾帕布篇 200 + 七龍珠GT 20000 + 排球少年 19000。
 *    但 39000 全被分配到 GT，GT 的 AP 又只記到 13000、排球少年沒沖到
 *    → 重新分配：GT 13000(國泰)+7000(公司戶)，排球少年 6000(公司戶)+13000(郵局)。帳戶餘額不動。
 * 3. 已刪除一番賞留下的未付 AP → 刪除（有付款紀錄的不動）
 *
 * 用法：
 *   node scripts/repair-2026-09-12-settlements.js          # dry-run
 *   node scripts/repair-2026-09-12-settlements.js --apply  # 實際寫入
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
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const RECEIPT_ID = 'f9b193de-9c38-4667-a989-9b5dfbe001b4'
const CATHAY_ACCOUNT = '990396ad-9ef8-4791-8c1f-efeb5881f0d3'
const GT_AP_ID = 'f9bfce31-5f38-41d8-b876-15fe5b32500c'
const HAIKYUU_AP_ID = '1c7bf9e0-0e13-44e1-97f2-0d0b2aa0083a' // 排球少年
const CATHAY_BIZ_SETTLEMENT = 'c08b7476-6db3-4a15-bce7-f984dda163ee' // 國泰公司戶 13000
const CATHAY_BIZ_GT_ALLOC = 'b39002fd-7cc4-4e43-88bf-ab70b417a861'
const POST_GT_ALLOC = '60d6e9b3-77a2-4efd-8f7a-f7f387bff1ed'       // 郵局 13000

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

async function fixV0006Allocation() {
  console.log('\n[2] V0006 付款重新分配到 七龍珠GT / 排球少年')
  const gt = must(await sb.from('partner_accounts').select('id, amount, received_paid, status').eq('id', GT_AP_ID).single(), '讀 GT AP')
  const hq = must(await sb.from('partner_accounts').select('id, amount, received_paid, status').eq('id', HAIKYUU_AP_ID).single(), '讀排球少年 AP')
  const hqAllocs = must(await sb.from('settlement_allocations').select('id').eq('partner_account_id', HAIKYUU_AP_ID), '讀排球少年分配')
  console.log(`   現況 GT ${gt.received_paid}/${gt.amount} ${gt.status}；排球少年 ${hq.received_paid}/${hq.amount} ${hq.status}`)
  if (hqAllocs.length > 0 || Number(hq.received_paid) > 0) return console.log('   排球少年已有付款紀錄，視為已修過，跳過')

  const allocs = must(await sb.from('settlement_allocations').select('id, amount, partner_account_id').in('id', [CATHAY_BIZ_GT_ALLOC, POST_GT_ALLOC]), '讀分配')
  const byId = new Map(allocs.map(a => [a.id, a]))
  for (const id of [CATHAY_BIZ_GT_ALLOC, POST_GT_ALLOC]) {
    const a = byId.get(id)
    if (!a || a.partner_account_id !== GT_AP_ID || Number(a.amount) !== 13000) {
      throw new Error(`分配 ${id} 狀態不符預期，停止：${JSON.stringify(a)}`)
    }
  }

  console.log('   國泰公司戶 13000 → GT 7000 + 排球少年 6000')
  console.log('   郵局 13000 → 排球少年 13000')
  console.log('   GT received_paid 13000 → 20000 (paid)；排球少年 0 → 19000 (paid)')
  if (!APPLY) return

  must(await sb.from('settlement_allocations').update({ amount: 7000 }).eq('id', CATHAY_BIZ_GT_ALLOC), '改公司戶 GT 分配')
  must(await sb.from('settlement_allocations').insert({ settlement_id: CATHAY_BIZ_SETTLEMENT, partner_account_id: HAIKYUU_AP_ID, amount: 6000 }), '新增公司戶排球少年分配')
  must(await sb.from('settlement_allocations').update({ partner_account_id: HAIKYUU_AP_ID }).eq('id', POST_GT_ALLOC), '改郵局分配')
  must(await sb.from('partner_accounts').update({ received_paid: 20000, status: 'paid' }).eq('id', GT_AP_ID), '更新 GT AP')
  must(await sb.from('partner_accounts').update({ received_paid: 19000, status: 'paid' }).eq('id', HAIKYUU_AP_ID), '更新排球少年 AP')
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
  await fixV0006Allocation()
  await fixOrphanKujiAp()
})().catch(e => { console.error(e); process.exit(1) })
