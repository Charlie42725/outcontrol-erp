/**
 * 把「(自) LULU豬 家族」的英文代碼賞項改名為對應的數字代碼。
 * 英文那組帶著實際銷售記錄，直接刪會遺失金流/庫存連結，
 * 因此改用「改名」＝同一列只換 prize_tier，銷售完整保留，畫面上只剩數字。
 *
 * 對照（同商品）：B→8, D→10, E→9, F→7, G→12-31, H→11, I→6
 * C（LULU家小館）原本沒有數字對應，先不動。
 *
 * 用法：
 *   node scripts/rename-lulu-letters-to-numbers.js          # dry-run
 *   node scripts/rename-lulu-letters-to-numbers.js --apply  # 實際寫入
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
const RENAMES = [
  { from: 'B', to: '8',     id: '9c47f440-0215-4339-ba3c-e079f776f81c', product: '手機繩盲盒' },
  { from: 'D', to: '10',    id: '96700f8c-c30e-4937-b16f-cd1cc3993d7a', product: '捏捏球罐頭' },
  { from: 'E', to: '9',     id: 'f700a9ca-bd03-4ff6-ba86-0c1b111af117', product: '減肥絆腳石香薰' },
  { from: 'F', to: '7',     id: 'baaa5099-c547-4ac2-a905-e35b8f281a86', product: '緣份天使掛件' },
  { from: 'G', to: '12-31', id: '379b1314-9f79-4b45-913b-a58a185b64eb', product: '礦石收集所盲袋x20' },
  { from: 'H', to: '11',    id: 'ce931694-f9f6-474f-89e6-bbc7bee40af5', product: '毛絨捏捏樂掛件' },
  { from: 'I', to: '6',     id: 'da440bb1-5f01-4def-b668-6beb448f0ceb', product: '九木Mini吊卡驚喜盒' },
]

async function main() {
  loadEnv()
  const apply = process.argv.includes('--apply')
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  console.log(`\n=== LULU豬家族 英文代碼→數字代碼 (${apply ? 'APPLY' : 'DRY-RUN'}) ===\n`)

  // 安全檢查：確認每個要改名的 id 目前確實是那個英文代碼、且屬於此套
  const { data: prizes } = await supabase
    .from('ichiban_kuji_prizes')
    .select('id, prize_tier, kuji_id')
    .eq('kuji_id', KUJI_ID)
  const byId = new Map((prizes || []).map(p => [p.id, p]))

  for (const r of RENAMES) {
    const p = byId.get(r.id)
    if (!p) { console.error(`✗ 中止：找不到賞項 ${r.id}（${r.from}）`); process.exit(1) }
    if (p.prize_tier !== r.from) {
      console.error(`✗ 中止：賞項 ${r.id} 目前代碼是「${p.prize_tier}」，不是預期的「${r.from}」`); process.exit(1)
    }
    // 目標數字代碼不該已存在（先前已刪掉數字重複，應該是空的）
    const clash = (prizes || []).find(x => x.prize_tier === r.to && x.id !== r.id)
    if (clash) console.warn(`⚠ 注意：目標代碼「${r.to}」已存在另一筆賞項 ${clash.id}（改名後會有兩個 ${r.to}）`)
    console.log(`  [${r.from}] → [${r.to}]  ${r.product}`)
  }

  if (!apply) { console.log('\n[DRY-RUN] 未寫入。加 --apply 實際執行。'); return }

  for (const r of RENAMES) {
    const { error } = await supabase.from('ichiban_kuji_prizes').update({ prize_tier: r.to }).eq('id', r.id)
    if (error) { console.error(`✗ 改名失敗 ${r.from}→${r.to}:`, error.message); process.exit(1) }
  }
  console.log(`\n✓ 已改名 ${RENAMES.length} 個賞項（銷售記錄不受影響）`)
}
main().catch(e => { console.error(e); process.exit(1) })
