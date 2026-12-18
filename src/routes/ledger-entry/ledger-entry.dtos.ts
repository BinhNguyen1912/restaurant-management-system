import { createZodDto } from 'nestjs-zod'
import {
  CashBookQuerySchema,
  CashBookLineQuerySchema,
  CashBookLineResSchema,
  CashBookResSchema,
  LedgerEntryListResSchema,
  LedgerEntryQuerySchema,
  LedgerIntegrityResSchema,
  LedgerReconciliationQuerySchema,
  LedgerReconciliationResSchema,
  SettleVnpayClearingSchema,
  SettleStaffReceivableSchema,
  TrialBalanceQuerySchema,
  TrialBalanceResSchema,
} from '@/routes/ledger-entry/ledger-entry.model'

export class LedgerEntryQueryDTO extends createZodDto(LedgerEntryQuerySchema) {}
export class LedgerEntryListResDTO extends createZodDto(LedgerEntryListResSchema) {}
export class LedgerIntegrityResDTO extends createZodDto(LedgerIntegrityResSchema) {}

export class LedgerReconciliationQueryDTO extends createZodDto(LedgerReconciliationQuerySchema) {}
export class LedgerReconciliationResDTO extends createZodDto(LedgerReconciliationResSchema) {}
export class SettleVnpayClearingDTO extends createZodDto(SettleVnpayClearingSchema) {}
export class SettleStaffReceivableDTO extends createZodDto(SettleStaffReceivableSchema) {}

export class CashBookQueryDTO extends createZodDto(CashBookQuerySchema) {}
export class CashBookResDTO extends createZodDto(CashBookResSchema) {}

export class CashBookLineQueryDTO extends createZodDto(CashBookLineQuerySchema) {}
export class CashBookLineResDTO extends createZodDto(CashBookLineResSchema) {}
export class TrialBalanceQueryDTO extends createZodDto(TrialBalanceQuerySchema) {}
export class TrialBalanceResDTO extends createZodDto(TrialBalanceResSchema) {}
