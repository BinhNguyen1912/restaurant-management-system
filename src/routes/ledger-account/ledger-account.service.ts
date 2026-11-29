import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { LedgerAccountRepo } from '@/routes/ledger-account/ledger-account.repo'
import {
  CreateLedgerAccountType,
  LedgerAccountActorType,
  LedgerAccountQueryType,
  UpdateLedgerAccountType,
} from '@/routes/ledger-account/ledger-account.model'
import { AuditLogService } from '@/shared/service/audit-log.service'

/**
 * Danh mục tài khoản kế toán.
 *
 * Quy tắc (chốt với chủ dự án 2026-11-23):
 * - Tài khoản hệ thống (`isSystem`): code được code tham chiếu trực tiếp -> CẤM đổi code/type,
 *   CẤM tắt, CẤM xoá. Chỉ đổi được `name` hiển thị.
 * - Tài khoản chi tiết (tự tạo): đổi được name/type/tắt, xoá được nếu CHƯA có bút toán nào.
 * - `code` bất biến với mọi tài khoản vì báo cáo gom theo code.
 * - **Đã có bút toán thì `type` cũng bất biến** (§M2 #6): loại quyết định chiều số dư tự nhiên và
 *   cách lên báo cáo của MỌI dòng đã ghi, nên đổi loại một tài khoản đã có bút toán là viết lại sổ.
 *   Muốn đọc theo loại khác thì tạo tài khoản mới rồi chuyển số dư bằng một bút toán.
 * - Mọi thay đổi danh mục ghi `AuditLog`: danh mục là thứ báo cáo dựa vào, sửa nó phải giải trình
 *   được như sửa quyền.
 */
@Injectable()
export class LedgerAccountService {
  constructor(
    private readonly ledgerAccountRepo: LedgerAccountRepo,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(query: LedgerAccountQueryType) {
    const data = await this.ledgerAccountRepo.list(query)
    return {
      message: 'Success.GetLedgerAccounts',
      data,
    }
  }

  async create(data: CreateLedgerAccountType, actor: LedgerAccountActorType) {
    const existing = await this.ledgerAccountRepo.findByCode(data.code)
    if (existing) {
      throw new BadRequestException(`Mã tài khoản "${data.code}" đã tồn tại`)
    }

    const account = await this.ledgerAccountRepo.create(data)
    await this.auditLog.recordSafe({
      actorId: actor.userId,
      actorRole: actor.roleName,
      action: 'LEDGER_ACCOUNT_CREATED',
      entityType: 'LEDGER_ACCOUNT',
      entityId: account.id,
      after: { code: account.code, name: account.name, type: account.type },
    })
    return { message: 'Success.CreateLedgerAccount', data: account }
  }

  async update(id: number, data: UpdateLedgerAccountType, actor: LedgerAccountActorType) {
    const account = await this.ledgerAccountRepo.findById(id)
    if (!account) throw new NotFoundException(`Không tìm thấy tài khoản #${id}`)

    const typeChanged = data.type !== undefined && data.type !== account.type

    if (account.isSystem) {
      if (typeChanged) {
        throw new BadRequestException(
          `"${account.code}" là tài khoản hệ thống: không đổi được loại (code đang được dùng trong bút toán tự động)`,
        )
      }
      if (data.isActive === false) {
        throw new BadRequestException(
          `"${account.code}" là tài khoản hệ thống: không tắt được vì luồng thu tiền cần nó`,
        )
      }
    } else if (typeChanged) {
      const lineCount = await this.ledgerAccountRepo.countLines(id)
      if (lineCount > 0) {
        throw new BadRequestException(
          `"${account.code}" đã có ${lineCount} dòng bút toán: không đổi được loại (chỉ đổi được tên). ` +
            'Loại quyết định chiều số dư và cách lên báo cáo của mọi dòng đã ghi, nên đổi loại là viết lại sổ. ' +
            'Cần đọc theo loại khác thì tạo tài khoản mới rồi chuyển số dư bằng một bút toán.',
        )
      }
    }

    const updated = await this.ledgerAccountRepo.update(id, {
      name: data.name,
      type: data.type,
      isActive: data.isActive,
    })

    // Nhật ký chỉ ghi TRƯỜNG đã đổi: một dòng toàn giá trị cũ làm loãng bằng chứng, còn PUT không
    // đổi gì thì không phải là thay đổi danh mục.
    const before: Record<string, string | boolean> = {}
    const after: Record<string, string | boolean> = {}
    if (updated.name !== account.name) {
      before.name = account.name
      after.name = updated.name
    }
    if (typeChanged) {
      before.type = account.type
      after.type = updated.type
    }
    if (updated.isActive !== account.isActive) {
      before.isActive = account.isActive
      after.isActive = updated.isActive
    }
    if (Object.keys(after).length) {
      await this.auditLog.recordSafe({
        actorId: actor.userId,
        actorRole: actor.roleName,
        action: 'LEDGER_ACCOUNT_UPDATED',
        entityType: 'LEDGER_ACCOUNT',
        entityId: id,
        before,
        after,
      })
    }

    return { message: 'Success.UpdateLedgerAccount', data: updated }
  }

  async delete(id: number, actor: LedgerAccountActorType) {
    const account = await this.ledgerAccountRepo.findById(id)
    if (!account) throw new NotFoundException(`Không tìm thấy tài khoản #${id}`)

    if (account.isSystem) {
      throw new BadRequestException(`"${account.code}" là tài khoản hệ thống: không xoá được`)
    }

    const lineCount = await this.ledgerAccountRepo.countLines(id)
    if (lineCount > 0) {
      throw new BadRequestException(
        `Tài khoản đã có ${lineCount} dòng bút toán: không xoá được. Hãy tắt (isActive = false) thay vì xoá.`,
      )
    }

    await this.ledgerAccountRepo.delete(id)
    await this.auditLog.recordSafe({
      actorId: actor.userId,
      actorRole: actor.roleName,
      action: 'LEDGER_ACCOUNT_DELETED',
      entityType: 'LEDGER_ACCOUNT',
      entityId: id,
      before: { code: account.code, name: account.name, type: account.type },
    })
    return { message: 'Success.DeleteLedgerAccount', data: { id } }
  }
}
