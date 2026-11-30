import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'

import { isUniqueConstraintPrisma } from '@/shared/helper'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { SupplierRepo } from '@/routes/supplier/supplier.repo'
import {
  CreateSupplierType,
  SupplierActorType,
  SupplierQueryType,
  UpdateSupplierType,
  normalizeSupplierName,
} from '@/routes/supplier/supplier.model'

/**
 * Danh mục nhà cung cấp (ticket #07, F2.1).
 *
 * Quy tắc:
 * - `code` bất biến sau khi tạo: phiếu nhập và (đợt 3) công nợ tham chiếu bằng mã; đổi mã là làm
 *   đứt tham chiếu của dữ liệu đã ghi. Cần mã khác thì tạo nhà cung cấp mới.
 * - Không tạo hai nhà cung cấp cùng tên (so sau khi chuẩn hoá khoảng trắng/hoa thường) — đây đúng
 *   là lỗi mà danh mục này sinh ra để dẹp.
 * - Đã có phiếu nhập thì KHÔNG xoá được: tắt `isActive`. Lịch sử mua phải còn đọc được (cùng kiểu
 *   `LedgerAccount`).
 * - Mọi thay đổi ghi `AuditLog`: danh mục là thứ báo cáo mua hàng dựa vào.
 */
@Injectable()
export class SupplierService {
  constructor(
    private readonly supplierRepo: SupplierRepo,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(query: SupplierQueryType) {
    const data = await this.supplierRepo.list(query)
    return { message: 'Success.GetSuppliers', data }
  }

  async findById(id: number) {
    const data = await this.supplierRepo.findById(id)
    if (!data) throw new NotFoundException(`Không tìm thấy nhà cung cấp #${id}`)
    return { message: 'Success.GetSupplier', data }
  }

  async create(body: CreateSupplierType, actor: SupplierActorType) {
    if (body.code) {
      const byCode = await this.supplierRepo.findByCode(body.code)
      if (byCode) {
        throw new BadRequestException(
          `Mã nhà cung cấp "${body.code}" đã dùng cho "${byCode.name}" — mã phải duy nhất.`,
        )
      }
    }

    const duplicate = await this.supplierRepo.findByNormalizedName(body.name)
    if (duplicate) {
      throw new BadRequestException(
        `Đã có nhà cung cấp "${duplicate.name}" (mã ${duplicate.code}) với cùng tên này. ` +
          'Dùng lại nhà cung cấp đó thay vì tạo bản trùng — trùng danh mục là thứ danh mục này sinh ra để dẹp.',
      )
    }

    /** Mã tự cấp có thể đụng mã vừa được request khác cấp -> thử lại một lần với số kế tiếp */
    const code = body.code ?? (await this.supplierRepo.nextAutoCode())
    let supplier
    try {
      supplier = await this.supplierRepo.create({ ...body, code }, actor.userId)
    } catch (error) {
      if (body.code || !isUniqueConstraintPrisma(error)) throw error
      const retryCode = await this.supplierRepo.nextAutoCode()
      supplier = await this.supplierRepo.create({ ...body, code: retryCode }, actor.userId)
    }

    await this.auditLog.recordSafe({
      actorId: actor.userId,
      actorRole: actor.roleName,
      action: 'SUPPLIER_CREATED',
      entityType: 'SUPPLIER',
      entityId: supplier.id,
      after: { code: supplier.code, name: supplier.name, phone: supplier.phone, taxCode: supplier.taxCode },
    })

    const data = await this.supplierRepo.findById(supplier.id)
    return { message: 'Success.CreateSupplier', data }
  }

  async update(id: number, body: UpdateSupplierType, actor: SupplierActorType) {
    const before = await this.supplierRepo.findById(id)
    if (!before) throw new NotFoundException(`Không tìm thấy nhà cung cấp #${id}`)

    if (body.name && normalizeSupplierName(body.name) !== normalizeSupplierName(before.name)) {
      const duplicate = await this.supplierRepo.findByNormalizedName(body.name)
      if (duplicate && duplicate.id !== id) {
        throw new BadRequestException(
          `Đã có nhà cung cấp "${duplicate.name}" (mã ${duplicate.code}) với cùng tên này.`,
        )
      }
    }

    await this.supplierRepo.update(id, body, actor.userId)

    /** nhật ký chỉ ghi trường đã đổi — một dòng toàn giá trị cũ làm loãng bằng chứng */
    const changedBefore: Record<string, string | number | boolean | null> = {}
    const changedAfter: Record<string, string | number | boolean | null> = {}
    const fields = ['name', 'phone', 'taxCode', 'note', 'openingBalance', 'isActive'] as const
    for (const field of fields) {
      if (body[field] === undefined) continue
      const after = body[field] as string | number | boolean | null
      const previous = before[field] as string | number | boolean | null
      if (String(after ?? '') === String(previous ?? '')) continue
      changedBefore[field] = previous
      changedAfter[field] = after
    }
    if (Object.keys(changedAfter).length) {
      await this.auditLog.recordSafe({
        actorId: actor.userId,
        actorRole: actor.roleName,
        action: body.isActive === false ? 'SUPPLIER_DEACTIVATED' : 'SUPPLIER_UPDATED',
        entityType: 'SUPPLIER',
        entityId: id,
        before: changedBefore,
        after: changedAfter,
      })
    }

    return await this.findById(id).then((res) => ({ ...res, message: 'Success.UpdateSupplier' }))
  }

  async delete(id: number, actor: SupplierActorType) {
    const supplier = await this.supplierRepo.findById(id)
    if (!supplier) throw new NotFoundException(`Không tìm thấy nhà cung cấp #${id}`)

    const receiptCount = await this.supplierRepo.countReceipts(id)
    if (receiptCount > 0) {
      throw new BadRequestException(
        `Nhà cung cấp "${supplier.name}" đã có ${receiptCount} phiếu nhập: không xoá được. ` +
          'Hãy tắt hoạt động (isActive = false) thay vì xoá — lịch sử mua phải còn đọc được.',
      )
    }

    await this.supplierRepo.delete(id)
    await this.auditLog.recordSafe({
      actorId: actor.userId,
      actorRole: actor.roleName,
      action: 'SUPPLIER_DELETED',
      entityType: 'SUPPLIER',
      entityId: id,
      before: { code: supplier.code, name: supplier.name },
    })
    return { message: 'Success.DeleteSupplier', data: { id } }
  }

}
