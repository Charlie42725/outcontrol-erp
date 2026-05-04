import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'
import { getAccountTransactions } from '@/lib/account-service'

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params
    const searchParams = request.nextUrl.searchParams
    const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : 20
    const page = searchParams.get('page') ? parseInt(searchParams.get('page')!) : 1
    const startDate = searchParams.get('startDate') || undefined
    const endDate = searchParams.get('endDate') || undefined
    const transactionType = searchParams.get('transactionType') as 'purchase_payment' | 'customer_payment' | 'sale' | 'expense' | 'adjustment' | 'points_redemption' | null

    // Use supabaseServer directly as it is the initialized client in this project
    const { data, count, error } = await getAccountTransactions(supabaseServer, id, {
        limit,
        page,
        startDate,
        endDate,
        transactionType: transactionType || undefined
    })

    if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    }

    // Enrich transactions with customer/vendor info
    const enrichedData = await enrichTransactions(data || [])

    return NextResponse.json({
        ok: true,
        data: enrichedData,
        meta: {
            total: count,
            page,
            limit,
            totalPages: count ? Math.ceil(count / limit) : 0
        }
    })
}

type TransactionRecord = {
    id: string
    ref_type: string
    ref_id: string
    ref_no: string | null
    transaction_type: string
    amount: number
    balance_before: number
    balance_after: number
    note: string | null
    created_at: string
}

type EnrichedTransaction = TransactionRecord & {
    customer_name?: string | null
    customer_code?: string | null
    vendor_name?: string | null
    vendor_code?: string | null
    original_payment_method?: string | null
}

async function enrichTransactions(transactions: TransactionRecord[]): Promise<EnrichedTransaction[]> {
    if (!transactions || transactions.length === 0) return []

    type SaleRecord = { id: string; sale_no: string; customer_code: string | null; payment_method: string; customers: { customer_name: string } | null }
    type PurchaseRecord = { id: string; purchase_no: string; vendor_code: string; vendors: { vendor_name: string } | null }
    type SettlementRecord = { id: string; partner_code: string; partner_type: string }

    // Collect ref_ids by category
    // IMPORTANT: account-service stores ref_type='settlement' for customer_payment/purchase_payment
    // so we must use transaction_type (not ref_type) to determine enrichment strategy
    const saleRefIds: string[] = []
    const partnerAccountRefIds: string[] = [] // for customer_payment / purchase_payment
    const saleNos: string[] = []
    const purchaseNos: string[] = []

    for (const tx of transactions) {
        if (tx.transaction_type === 'sale') {
            if (tx.ref_id) saleRefIds.push(tx.ref_id)
        } else if (tx.transaction_type === 'customer_payment' || tx.transaction_type === 'purchase_payment') {
            if (tx.ref_id) partnerAccountRefIds.push(tx.ref_id)
            }
        if (tx.ref_no?.startsWith('S')) saleNos.push(tx.ref_no)
        if (tx.ref_no?.startsWith('P')) purchaseNos.push(tx.ref_no)
    }

    // Fetch sales by ref_id
    const salesMap: Record<string, SaleRecord> = {}
    if (saleRefIds.length > 0) {
        const { data: sales } = await supabaseServer
            .from('sales')
            .select('id, sale_no, customer_code, payment_method, customers(customer_name)')
            .in('id', saleRefIds)
        for (const s of (sales as unknown as SaleRecord[]) || []) {
            salesMap[s.id] = s
            salesMap[s.sale_no] = s
        }
    }

    // Fetch sales by sale_no (ref_no starting with S)
    const remainingSaleNos = saleNos.filter(n => !Object.values(salesMap).find(s => s.sale_no === n))
    if (remainingSaleNos.length > 0) {
        const { data: sales } = await supabaseServer
            .from('sales')
            .select('id, sale_no, customer_code, payment_method, customers(customer_name)')
            .in('sale_no', remainingSaleNos)
        for (const s of (sales as unknown as SaleRecord[]) || []) {
            salesMap[s.id] = s
            salesMap[s.sale_no] = s
        }
    }

    // Fetch purchases by purchase_no (ref_no starting with P)
    const purchasesMap: Record<string, PurchaseRecord> = {}
    if (purchaseNos.length > 0) {
        const { data: purchases } = await supabaseServer
            .from('purchases')
            .select('id, purchase_no, vendor_code, vendors(vendor_name)')
            .in('purchase_no', purchaseNos)
        for (const p of (purchases as unknown as PurchaseRecord[]) || []) {
            purchasesMap[p.id] = p
            purchasesMap[p.purchase_no] = p
        }
    }

    // Fetch settlements for customer_payment / purchase_payment
    // ref_id on those transactions = settlements.id (has partner_code + partner_type)
    const settlementMap: Record<string, SettlementRecord> = {}
    const uniqueSettlementIds = [...new Set(partnerAccountRefIds)]
    if (uniqueSettlementIds.length > 0) {
        const { data: settlements } = await supabaseServer
            .from('settlements')
            .select('id, partner_code, partner_type')
            .in('id', uniqueSettlementIds)

        for (const s of (settlements as unknown as SettlementRecord[]) || []) {
            settlementMap[s.id] = s
        }

        const customerCodes = [...new Set((settlements as unknown as SettlementRecord[] || []).filter(s => s.partner_type === 'customer').map(s => s.partner_code))]
        const vendorCodes = [...new Set((settlements as unknown as SettlementRecord[] || []).filter(s => s.partner_type === 'vendor').map(s => s.partner_code))]

        const customerNameMap: Record<string, string> = {}
        if (customerCodes.length > 0) {
            const { data: custs } = await supabaseServer
                .from('customers')
                .select('customer_code, customer_name')
                .in('customer_code', customerCodes)
            for (const c of (custs as any[]) || []) customerNameMap[c.customer_code] = c.customer_name
        }

        const vendorNameMap: Record<string, string> = {}
        if (vendorCodes.length > 0) {
            const { data: vends } = await supabaseServer
                .from('vendors')
                .select('vendor_code, vendor_name')
                .in('vendor_code', vendorCodes)
            for (const v of (vends as any[]) || []) vendorNameMap[v.vendor_code] = v.vendor_name
        }

        for (const s of Object.values(settlementMap) as any[]) {
            s.resolved_name = s.partner_type === 'customer'
                ? (customerNameMap[s.partner_code] || s.partner_code)
                : (vendorNameMap[s.partner_code] || s.partner_code)
        }
    }

    // Enrich each transaction
    return transactions.map(tx => {
        const enriched: EnrichedTransaction = { ...tx }

        // Sale (by ref_id or sale_no)
        const sale = salesMap[tx.ref_id] || (tx.ref_no ? salesMap[tx.ref_no] : undefined)
        if (sale) {
            enriched.customer_name = sale.customers?.customer_name || sale.customer_code || null
            enriched.customer_code = sale.customer_code
            enriched.original_payment_method = sale.payment_method
            return enriched
        }

        // Purchase (by ref_no starting with P)
        const purchase = purchasesMap[tx.ref_id] || (tx.ref_no ? purchasesMap[tx.ref_no] : undefined)
        if (purchase) {
            enriched.vendor_name = purchase.vendors?.vendor_name || purchase.vendor_code || null
            enriched.vendor_code = purchase.vendor_code
            return enriched
        }

        // customer_payment / purchase_payment — ref_id is settlements.id
        if (tx.transaction_type === 'customer_payment' || tx.transaction_type === 'purchase_payment') {
            const s = settlementMap[tx.ref_id] as any
            if (s) {
                if (s.partner_type === 'customer') {
                    enriched.customer_name = s.resolved_name || s.partner_code
                    enriched.customer_code = s.partner_code
                } else {
                    enriched.vendor_name = s.resolved_name || s.partner_code
                    enriched.vendor_code = s.partner_code
                }
            }
        }

        return enriched
    })
}
