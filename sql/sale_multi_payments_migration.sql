-- 多元付款分帳明細 migration
-- 問題：sales.payment_method / account_id 只存「金額最大」那筆主要付款方式，
--       多元付款時整筆金額會被算到單一付款方式，導致日結 / 財務儀表板的
--       付款方式分類錯誤（實際帳戶餘額是對的，只有報表分類錯）。
-- 解法：新增 payments JSONB 欄位，結帳時把分帳明細原封不動存進去；
--       報表分類時若 payments 有值就照它拆帳，否則 fallback 回 payment_method。

-- 1. 新增欄位（僅多元付款的銷售會有值，單一付款維持 NULL）
ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS payments JSONB;

COMMENT ON COLUMN sales.payments IS
  '多元付款分帳明細 [{"method":"cash","amount":500},{"method":"transfer_linepay","amount":300}]；單一付款為 NULL，改讀 payment_method';

-- 2. 回補舊資料
--    真正的分帳資料存在 account_transactions（transaction_type = 'sale'）。
--    同一筆 sale 若有 >1 筆 sale 交易，代表是多元付款，反推回 payments。
--    account_id 透過 accounts.payment_method_code 對回付款方式代碼。
WITH sale_tx AS (
  SELECT at.ref_id AS sale_id,
         a.payment_method_code AS method,
         at.amount AS amount
  FROM account_transactions at
  JOIN accounts a ON a.id = at.account_id
  WHERE at.transaction_type = 'sale'
    AND a.payment_method_code IS NOT NULL
),
grouped AS (
  SELECT sale_id,
         jsonb_agg(jsonb_build_object('method', method, 'amount', amount)) AS payments
  FROM sale_tx
  GROUP BY sale_id
  HAVING count(*) > 1          -- 只回補真正的多元付款（>1 筆入帳）
)
UPDATE sales s
SET payments = g.payments
FROM grouped g
WHERE s.id::text = g.sale_id   -- account_transactions.ref_id 是 text，sales.id 是 uuid
  AND s.payments IS NULL;      -- 不覆蓋既有值（可重複安全執行）
