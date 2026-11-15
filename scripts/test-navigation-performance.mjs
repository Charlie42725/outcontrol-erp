import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

// Exercise the actual GET handlers without credentials or database writes.
function loadGet(file, fixtures) {
  const state = { queries: [], active: 0, maxActive: 0 }
  const supabaseServer = {
    from(table) {
      const query = { table, select: '', filters: [] }
      const builder = {
        select(columns) { query.select = columns; return builder },
        then(resolve, reject) {
          state.queries.push(query)
          state.active++
          state.maxActive = Math.max(state.maxActive, state.active)
          return new Promise(done => setTimeout(() => {
            state.active--
            done(structuredClone(fixtures(query)))
          }, 5)).then(resolve, reject)
        },
      }
      for (const method of ['eq', 'neq', 'gt', 'gte', 'lte', 'in', 'or', 'order', 'range', 'limit']) {
        builder[method] = (...args) => { query.filters.push([method, ...args]); return builder }
      }
      return builder
    },
  }
  const source = ts.transpileModule(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const compiledModule = { exports: {} }
  const mockRequire = name => {
    if (name === 'next/server') return { NextResponse: { json: (body, init) => Response.json(body, init) } }
    if (name === '@/lib/supabase/server') return { supabaseServer }
    // Other imports are used only by POST; these tests execute GET.
    return {}
  }
  new Function('require', 'module', 'exports', source)(mockRequire, compiledModule, compiledModule.exports)
  return { GET: compiledModule.exports.GET, state }
}

const success = data => ({ data, error: null })

function financeFixture(query) {
  if (query.table === 'accounts') return success([
    { id: 'cash', account_type: 'cash', balance: 1000, payment_method_code: 'cash' },
    { id: 'bank', account_type: 'bank', balance: 2000, payment_method_code: 'transfer' },
    { id: 'petty', account_type: 'petty_cash', balance: 50 },
  ])
  if (query.table === 'expenses') return success([{ amount: 100, account_id: 'cash' }, { amount: 50, account_id: 'bank' }])
  if (query.table === 'sales' && query.select.includes('sale_items')) return success([
    { total: 400, subtotal: 400, sale_date: new Date().toISOString().split('T')[0], sale_items: [{ cost: 50, quantity: 3, price: 150, store_credit_qty: 1, store_credit_amount: 25 }] },
  ])
  if (query.table === 'sales') return success([
    { total: 300, account_id: 'cash', payments: [{ method: 'cash', amount: 100 }, { method: 'transfer', amount: 200 }] },
    { total: 50, account_id: 'bank', payments: null },
  ])
  if (query.table === 'products') return success([{ stock: 3, avg_cost: 20 }, { stock: 2, avg_cost: 0 }])
  if (query.table === 'customers') return success([{ loyalty_points: 50 }, { loyalty_points: 30 }, { loyalty_points: 10 }])
  if (query.table === 'partner_accounts') {
    const direction = query.filters.find(f => f[1] === 'direction')[2]
    return success([{ balance: direction === 'AR' ? 100 : 200, due_date: new Date(Date.now() - 45 * 86400000).toISOString(), partner_code: 'TEST' }])
  }
  throw new Error(`Unexpected table ${query.table}`)
}

test('finance reads run concurrently and preserve balances, split payments, aging, stock and point values', async () => {
  const { GET, state } = loadGet('app/api/finance/dashboard/route.ts', financeFixture)
  const response = await GET()
  assert.equal(response.status, 200)
  const { data } = await response.json()
  assert.deepEqual(data.totals, { cash: 1000, bank: 2000, petty_cash: 50, total: 3050 })
  assert.deepEqual(data.today, {
    sales: 350, expenses: 150, netCashFlow: 200,
    expensesByAccount: { cash: 100, bank: 50 }, salesByAccount: { cash: 100, bank: 250 },
  })
  assert.equal(data.arAging.days31_60, 100)
  assert.equal(data.apAging.days31_60, 200)
  assert.deepEqual(data.inventory, { totalValue: 60, totalQuantity: 5 })
  assert.equal(data.pointsLiability.estimatedLiability, 30800)
  assert.equal(data.pointsLiability.customerCount, 3)
  const today = data.profitTrend.at(-1)
  assert.equal(today.revenue, 400)
  assert.equal(today.cost, 125)
  assert.equal(today.grossProfit, 275)
  assert.equal(state.queries.length, 8)
  assert.equal(state.maxActive, 8)
  assert.match(response.headers.get('Server-Timing'), /db;dur=\d/)
})

test('finance still returns a failure when account or expense reads fail', async () => {
  for (const table of ['accounts', 'expenses']) {
    const { GET } = loadGet('app/api/finance/dashboard/route.ts', query =>
      query.table === table ? { data: null, error: { message: 'Read failed' } } : financeFixture(query)
    )
    const response = await GET()
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { ok: false, error: 'Read failed' })
  }
})

test('finance retains the existing zero-income fallback when the sales read fails', async () => {
  const { GET } = loadGet('app/api/finance/dashboard/route.ts', query =>
    query.table === 'sales' && !query.select.includes('sale_items')
      ? { data: null, error: { message: 'Read failed' } } : financeFixture(query)
  )
  const { data } = await (await GET()).json()
  assert.equal(data.today.sales, 0)
  assert.equal(data.today.netCashFlow, -150)
})

function productFixture(query) {
  if (query.table === 'products') return { ...success([{ id: 'p1', name: 'Test', stock: 10 }, { id: 'p2', name: 'Other', stock: 1 }]), count: 2 }
  if (query.table === 'sale_items') return success([
    { id: 's1', product_id: 'p1', quantity: 10, store_credit_qty: 2, delivery_items: [{ quantity: 1 }, { quantity: 2 }] },
    { id: 's2', product_id: 'p1', quantity: 2, store_credit_qty: 0, delivery_items: [{ quantity: 4 }] },
    { id: 's3', product_id: 'p2', quantity: 1, store_credit_qty: 1, delivery_items: [] },
  ])
  throw new Error(`Unexpected table ${query.table}`)
}

test('inventory still calculates pending deliveries, including deliveries and store credit deductions', async () => {
  const { GET, state } = loadGet('app/api/products/route.ts', productFixture)
  const response = await GET({ nextUrl: new URL('http://localhost/api/products?active=true&page=1') })
  const result = await response.json()
  assert.equal(result.data[0].pending_delivery, 5)
  assert.equal(result.data[1].pending_delivery, 0)
  assert.deepEqual(result.pagination, { page: 1, pageSize: 20, total: 2, totalPages: 1 })
  assert.deepEqual(state.queries.map(q => q.table), ['products', 'sale_items'])
  assert.ok(state.queries[1].filters.some(f => f[0] === 'eq' && f[1] === 'delivery_items.deliveries.status' && f[2] === 'confirmed'))
  assert.match(response.headers.get('Server-Timing'), /catalog;dur=\d/)
})

test('pending delivery errors return a failure instead of displaying incorrect zero quantities', async () => {
  const { GET } = loadGet('app/api/products/route.ts', query =>
    query.table === 'sale_items' ? { data: null, error: { message: 'Shipment read failed' } } : productFixture(query)
  )
  const response = await GET({ nextUrl: new URL('http://localhost/api/products') })
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { ok: false, error: 'Shipment read failed' })
})

test('POS catalog skips shipment queries while preserving products and pagination', async () => {
  const { GET, state } = loadGet('app/api/products/route.ts', productFixture)
  const result = await (await GET({ nextUrl: new URL('http://localhost/api/products?active=true&include_pending=false&pageSize=1000') })).json()
  assert.deepEqual(result.data, productFixture({ table: 'products' }).data)
  assert.equal(result.pagination.pageSize, 1000)
  assert.equal(result.pagination.total, 2)
  assert.deepEqual(state.queries.map(q => q.table), ['products'])
})
