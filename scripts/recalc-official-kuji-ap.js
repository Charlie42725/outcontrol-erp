/**
 * 一次性重算「官方賞」應付帳款（partner_accounts）的 amount / status
 *
 * 背景：官方賞編輯 PUT 曾因為 UPDATE 帶了唯讀的 generated column `balance`，
 * 導致整筆 UPDATE 被 Postgres 拒絕，成本改了但 AP 的 amount/status 沒同步。
 * 修好後，既有那些「編輯過但沒同步」的 AP 需要用這支重算一次。
 *
 * 用法：
 *   node scripts/recalc-official-kuji-ap.js          # dry-run，只印出會改什麼，不寫入
 *   node scripts/recalc-official-kuji-ap.js --apply  # 實際寫入
 *
 * 注意：只寫 amount / status，絕不寫 balance（它是 generated column，會自動重算）。
 */

const fs = require('fs')
const path = require('path')
const { createClient } = require('@supabase/supabase-js')

// --- 手動載入 .env.local（專案沒裝 dotenv）---
function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env.local')
  if (!fs.existsSync(envPath)) {
    console.error('找不到 .env.local：', envPath)
    process.exit(1)
  }
  const content = fs.readFileSync(envPath, 'utf8')
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    // 去掉包住的引號
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = val
  }
}

async function main() {
  loadEnv()

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    console.error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const apply = process.argv.includes('--apply')
  const supabase = createClient(url, serviceKey)

  console.log(`\n=== 官方賞 AP 重算 (${apply ? 'APPLY 實際寫入' : 'DRY-RUN 僅預覽'}) ===\n`)

  // 1. 取所有官方賞
  const { data: kujis, error: kujiErr } = await supabase
    .from('ichiban_kuji')
    .select('id, name, total_cost')
    .eq('set_type', 'official')

  if (kujiErr) {
    console.error('讀取 ichiban_kuji 失敗：', kujiErr.message)
    process.exit(1)
  }
  if (!kujis || kujis.length === 0) {
    console.log('沒有官方賞，結束。')
    return
  }

  const kujiMap = new Map(kujis.map((k) => [k.id, k]))

  // 2. 取對應的 AP
  const { data: aps, error: apErr } = await supabase
    .from('partner_accounts')
    .select('id, ref_id, amount, received_paid, status')
    .eq('ref_type', 'ichiban_kuji')
    .in('ref_id', kujis.map((k) => k.id))

  if (apErr) {
    console.error('讀取 partner_accounts 失敗：', apErr.message)
    process.exit(1)
  }

  let checked = 0
  let toFix = 0
  let fixed = 0
  let failed = 0
  const missingAp = []

  const apRefIds = new Set((aps || []).map((a) => a.ref_id))
  for (const k of kujis) {
    if (!apRefIds.has(k.id)) missingAp.push(k)
  }

  for (const ap of aps || []) {
    checked++
    const kuji = kujiMap.get(ap.ref_id)
    if (!kuji) continue

    const totalCost = kuji.total_cost || 0
    const receivedPaid = ap.received_paid || 0
    const newStatus =
      receivedPaid >= totalCost ? 'paid' : receivedPaid > 0 ? 'partial' : 'unpaid'

    const amountChanged = Number(ap.amount) !== Number(totalCost)
    const statusChanged = ap.status !== newStatus
    if (!amountChanged && !statusChanged) continue

    toFix++
    console.log(
      `• ${kuji.name}\n` +
      `    amount:  ${ap.amount} -> ${totalCost}${amountChanged ? '  (改)' : ''}\n` +
      `    status:  ${ap.status} -> ${newStatus}${statusChanged ? '  (改)' : ''}\n` +
      `    已付:    ${receivedPaid}`
    )

    if (apply) {
      // 只寫 amount / status，不碰 balance（generated column）
      const { error: updErr } = await supabase
        .from('partner_accounts')
        .update({ amount: totalCost, status: newStatus })
        .eq('id', ap.id)

      if (updErr) {
        failed++
        console.log(`    ✗ 更新失敗：${updErr.message}`)
      } else {
        fixed++
        console.log(`    ✓ 已更新`)
      }
    }
  }

  console.log('\n=== 摘要 ===')
  console.log(`官方賞總數：      ${kujis.length}`)
  console.log(`有 AP 的：        ${checked}`)
  console.log(`需要修正的：      ${toFix}`)
  if (apply) {
    console.log(`成功更新：        ${fixed}`)
    console.log(`更新失敗：        ${failed}`)
  } else {
    console.log('（DRY-RUN，未寫入。確認無誤後加 --apply 執行實際更新）')
  }
  if (missingAp.length > 0) {
    console.log(`\n⚠ 以下官方賞沒有對應的 AP（可能建立時 vendor_code 空或成本為 0）：`)
    for (const k of missingAp) console.log(`    - ${k.name} (total_cost=${k.total_cost})`)
  }
  console.log('')
}

main().catch((e) => {
  console.error('執行錯誤：', e)
  process.exit(1)
})
