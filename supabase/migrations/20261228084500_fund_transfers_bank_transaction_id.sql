ALTER TABLE public.fund_transfers
  ADD COLUMN IF NOT EXISTS bank_transaction_id text;

COMMENT ON COLUMN public.fund_transfers.bank_transaction_id IS
  'ID банківської транзакції, з якої створено переміщення на гаманець Петрович (закупівля сировини).';

CREATE UNIQUE INDEX IF NOT EXISTS fund_transfers_bank_transaction_id_uidx
  ON public.fund_transfers (bank_transaction_id)
  WHERE bank_transaction_id IS NOT NULL;
