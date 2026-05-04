-- ============================================================
-- 積分兌換模組 Migration
-- 執行方式：在 Supabase SQL Editor 貼上執行
-- ============================================================

-- 積分兌換紀錄表
CREATE TABLE IF NOT EXISTS points_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_code TEXT NOT NULL REFERENCES customers(customer_code) ON DELETE RESTRICT,
  points_used INTEGER NOT NULL CHECK (points_used > 0),
  redemption_type TEXT NOT NULL CHECK (redemption_type IN ('cash', 'store_credit')),
  value_amount NUMERIC(12, 2) NOT NULL,
  tier_label TEXT,
  account_id UUID REFERENCES accounts(id),  -- 換現金時記錄支出帳戶
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_points_redemptions_customer_code
  ON points_redemptions(customer_code);

CREATE INDEX IF NOT EXISTS idx_points_redemptions_created_at
  ON points_redemptions(created_at DESC);

-- 確認結果
SELECT COUNT(*) AS redemption_records FROM points_redemptions;
