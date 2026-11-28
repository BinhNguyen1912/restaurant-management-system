import { z } from 'zod'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '@/shared/service/audit-log.service'

/**
 * Đọc nhật ký thao tác nhạy cảm (ticket #10). CHỈ ĐỌC — không có endpoint sửa/xoá:
 * nhật ký sửa được thì không còn là bằng chứng.
 *
 * Hai enum dưới đây suy ra từ danh sách trong `audit-log.service.ts`, không chép tay: schema này
 * là schema TRẢ VỀ, nên một action ghi được vào DB mà thiếu ở đây là cả endpoint 500.
 */
export const AuditActionSchema = z.enum(AUDIT_ACTIONS)

export const AuditEntityTypeSchema = z.enum(AUDIT_ENTITY_TYPES)

export const AuditLogQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(30),
  action: AuditActionSchema.optional(),
  entityType: AuditEntityTypeSchema.optional(),
  entityId: z.coerce.number().int().positive().optional(),
  actorId: z.coerce.number().int().positive().optional(),
  branchId: z.coerce.number().int().positive().optional(),
  /** yyyy-MM-dd (giờ VN) */
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
})

export const AuditLogResSchema = z.object({
  message: z.string(),
  data: z.array(
    z.object({
      id: z.number(),
      actorId: z.number().nullable(),
      actorRole: z.string().nullable(),
      actorName: z.string().nullable(),
      action: AuditActionSchema,
      entityType: AuditEntityTypeSchema,
      entityId: z.number(),
      before: z.any().nullable(),
      after: z.any().nullable(),
      reason: z.string().nullable(),
      branchId: z.number().nullable(),
      createdAt: z.date(),
    }),
  ),
  totalItems: z.number(),
  page: z.number(),
  limit: z.number(),
})

export type AuditLogQueryType = z.infer<typeof AuditLogQuerySchema>
