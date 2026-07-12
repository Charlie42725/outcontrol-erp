/**
 * 清理「(自) LULU豬 家族」重複賞項
 * - 刪除 7 個數字代碼的重複賞項（與已售出的字母代碼賞項同商品、且 0 銷售）
 * - 刪除前再次確認每個 prize 沒有任何 sale_items（雙保險）
 * - 刪除後依 App 公式重算 total_draws / avg_cost / total_cost
 *
 * 用法：
 *   node scripts/cleanup-lulu-dupes.js          # dry-run（不寫入）
 *   node scripts/cleanup-lulu-dupes.js --apply  # 實際寫入
 */
const fs = require('fs')
const path = require('path')
const { createClient } = require('@supabase/supabase-js')
function loadEnv() {
  const content = fs.readFileSync(path.join(__dirname, '..', '.env.local'), 'utf8')
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim(); if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('='); if (eq === -1) continue
    const key = line.slice(0, eq).trim(); let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1)
    if (!(key in process.env)) process.env[key] = val
  }
}

const KUJI_ID = '213becfc-b871-49fc-882a-4e0f8b9dc0d7'
const TO_DELETE = [
  { tier: '8',     id: '609d1b0f-9dea-437b-859d-2d2a1eb70d8a' },
  { tier: '10',    id: 'ced790c4-3e1c-494b-8400-6fc56194aaec' },
  { tier: '9',     id: '069653da-528d-44b4-9673-694b7673748c' },
  { tier: '7',     id: 'e387a854-b659-4b87-b164-0704f8556be4' },
  { tier: '12-31', id: 'da4ff672-f03a-47e1-93fe-5fb473e6720b' },
  { tier: '11',    id: 'ab8d25a9-4dd8-4ed2-815d-d10c9f9c941e' },
  { tier: '6',     id: 'a3f332dc-8964-491b-9f65-c514423b5a82' },
]

async function main() {
  loadEnv()
  const apply = process.argv.includes('--apply')
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  console.log(`\n=== 清理 LULU豬家族 重複賞項 (${apply ? 'APPLY 實際寫入' : 'DRY-RUN 僅預覽'}) ===\n`)

  // 1. 安全檢查：每個要刪的 prize 必須 0 sale_items
  for (const d of TO_DELETE) {
    const { count } = await supabase.from('sale_items').select('*', { count: 'exact', head: true }).eq('ichiban_kuji_prize_id', d.id)
    if ((count || 0) > 0) {
      console.error(`✗ 中止：賞項[${d.tier}] (${d.id}) 竟有 ${count} 筆銷售，不刪。`)
      process.exit(1)
    }
    console.log(`✓ 賞項[${d.tier}] 0 銷售，可刪`)
  }

  // 2. 刪除（options 會 CASCADE）
  if (apply) {
    const ids = TO_DELETE.map(d => d.id)
    const { error } = await supabase.from('ichiban_kuji_prizes').delete().in('id', ids)
    if (error) { console.error('刪除失敗：', error.message); process.exit(1) }
    console.log(`\n已刪除 ${ids.length} 個重複賞項`)
  } else {
    console.log(`\n[DRY-RUN] 將刪除 ${TO_DELETE.length} 個賞項：${TO_DELETE.map(d => `[${d.tier}]`).join(' ')}`)
  }

  // 3. 重算 total_draws / total_cost / avg_cost（依 App 公式）
  const { data: kuji } = await supabase.from('ichiban_kuji').select('id, last_prize_product_id, price, total_draws, avg_cost, total_cost').eq('id', KUJI_ID).single()

  // 讀取（刪除後的）剩餘賞項；dry-run 時手動排除待刪的
  let { data: prizes } = await supabase
    .from('ichiban_kuji_prizes')
    .select('id, prize_tier, quantity, product_id')
    .eq('kuji_id', KUJI_ID)
  if (!apply) {
    const delIds = new Set(TO_DELETE.map(d => d.id))
    prizes = prizes.filter(p => !delIds.has(p.id))
  }

  // 蒐集商品成本（含選項、最後賞）
  const prizeIds = prizes.map(p => p.id)
  const { data: allOpts } = await supabase.from('ichiban_kuji_prize_options').select('prize_id, product_id').in('prize_id', prizeIds)
  const optsByPrize = {}
  for (const o of allOpts || []) (optsByPrize[o.prize_id] = optsByPrize[o.prize_id] || []).push(o.product_id)

  const productIds = new Set()
  for (const p of prizes) { if (p.product_id) productIds.add(p.product_id) }
  for (const arr of Object.values(optsByPrize)) for (const pid of arr) productIds.add(pid)
  if (kuji.last_prize_product_id) productIds.add(kuji.last_prize_product_id)
  const { data: products } = await supabase.from('products').select('id, cost').in('id', [...productIds])
  const costMap = new Map((products || []).map(p => [p.id, p.cost]))

  let totalDraws = 0, totalCost = 0
  for (const p of prizes) {
    const opts = optsByPrize[p.id]
    if (opts && opts.length > 0) {
      const avg = opts.reduce((s, pid) => s + (costMap.get(pid) || 0), 0) / opts.length
      totalDraws += p.quantity; totalCost += avg * p.quantity
    } else {
      totalDraws += p.quantity; totalCost += (costMap.get(p.product_id) || 0) * p.quantity
    }
  }
  if (kuji.last_prize_product_id) totalCost += costMap.get(kuji.last_prize_product_id) || 0
  const avgCost = totalDraws > 0 ? totalCost / totalDraws : 0

  console.log(`\n重算結果：`)
  console.log(`  total_draws : ${kuji.total_draws}  ->  ${totalDraws}`)
  console.log(`  total_cost  : ${kuji.total_cost}  ->  ${totalCost.toFixed(2)}`)
  console.log(`  avg_cost    : ${kuji.avg_cost}  ->  ${avgCost.toFixed(4)}`)

  if (apply) {
    const { error } = await supabase.from('ichiban_kuji').update({
      total_draws: totalDraws, total_cost: totalCost, avg_cost: avgCost,
    }).eq('id', KUJI_ID)
    if (error) { console.error('更新統計失敗：', error.message); process.exit(1) }
    console.log(`\n✓ 已更新統計欄位`)
  } else {
    console.log(`\n[DRY-RUN] 未寫入。加 --apply 實際執行。`)
  }
}
main().catch(e => { console.error(e); process.exit(1) })
