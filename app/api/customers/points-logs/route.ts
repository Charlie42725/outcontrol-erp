import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const customer_code = request.nextUrl.searchParams.get('customer_code')

  if (!customer_code) {
    return NextResponse.json({ ok: false, error: '請提供客戶編號' }, { status: 400 })
  }

  const { data, error } = await (supabaseServer
    .from('customer_points_logs') as any)
    .select('*')
    .eq('customer_code', customer_code)
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, data })
}
