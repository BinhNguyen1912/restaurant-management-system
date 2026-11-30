import { Prisma } from '@prisma/client'
import { Injectable } from '@nestjs/common'

import { PrismaService } from '@/shared/service/prisma.service'
import {
  CreateSupplierType,
  SupplierQueryType,
  UpdateSupplierType,
  normalizeSupplierName,
} from '@/routes/supplier/supplier.model'

type SupplierRow = Prisma.SupplierGetPayload<{
  include: {
    _count: { select: { stockReceipts: true } }
    stockReceipts: { select: { receivedAt: true } }
  }
}>

/** Bảng ghi + thống kê phiếu nhập -> hình dạng API (bỏ hai khoá include, đổi tên thành trường thật) */
const toSupplier = (row: SupplierRow) => {
  const { _count, stockReceipts, ...supplier } = row
  return {
    ...supplier,
    receiptCount: _count.stockReceipts,
    lastReceivedAt: stockReceipts[0]?.receivedAt ?? null,
  }
}

const withStats = {
  _count: { select: { stockReceipts: true } },
  stockReceipts: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' }, take: 1 },
} satisfies Prisma.SupplierInclude

@Injectable()
export class SupplierRepo {
  constructor(private readonly prismaService: PrismaService) {}

  /**
   * Danh mục nhà cung cấp + số phiếu nhập của từng nhà cung cấp.
   *
   * `lastReceivedAt` để người dùng biết nhà cung cấp nào còn đang giao hàng: `isActive = true` mà
   * cả năm không có phiếu nào là dấu hiệu danh mục chưa được dọn.
   */
  async list(query: SupplierQueryType) {
    const where: Prisma.SupplierWhereInput = {}
    if (query.isActive !== undefined) where.isActive = query.isActive
    if (query.search) {
      const search = query.search
      where.OR = [
        { code: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
        { taxCode: { contains: search, mode: 'insensitive' } },
      ]
    }

    const rows = await this.prismaService.supplier.findMany({
      where,
      /** đang hoạt động lên trước, rồi theo tên — danh mục đọc như danh bạ */
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: withStats,
    })
    return rows.map(toSupplier)
  }

  async findById(id: number) {
    const row = await this.prismaService.supplier.findUnique({ where: { id }, include: withStats })
    return row ? toSupplier(row) : null
  }

  findByCode(code: string) {
    return this.prismaService.supplier.findUnique({ where: { code } })
  }

  /**
   * Tìm theo tên đã chuẩn hoá. Đọc cả danh mục rồi so trong bộ nhớ vì Postgres so chuỗi có dấu
   * không đủ tin cậy để chặn trùng (`Hải Nam` vs `hải  nam`), mà danh mục nhà cung cấp thì nhỏ.
   */
  async findByNormalizedName(name: string) {
    const target = normalizeSupplierName(name)
    const rows = await this.prismaService.supplier.findMany({ select: { id: true, code: true, name: true } })
    return rows.find((row) => normalizeSupplierName(row.name) === target) ?? null
  }

  countReceipts(id: number) {
    return this.prismaService.stockReceipt.count({ where: { supplierId: id } })
  }

  /**
   * Mã tự cấp: `NCC001`, `NCC002`… Dựa trên mã đã có chứ không dựa trên `id`, để mã đọc được và
   * không nhảy số khi xoá. Trùng do hai request đồng thời thì service bắt lỗi unique và thử lại.
   */
  async nextAutoCode() {
    const rows = await this.prismaService.supplier.findMany({
      where: { code: { startsWith: 'NCC' } },
      select: { code: true },
    })
    let max = 0
    for (const { code } of rows) {
      const matched = /^NCC(\d+)$/.exec(code)
      if (matched) max = Math.max(max, Number(matched[1]))
    }
    return `NCC${String(max + 1).padStart(3, '0')}`
  }

  /** `createdById = null` cho backfill chạy bằng script (không có người thao tác) */
  create(data: CreateSupplierType & { code: string }, createdById: number | null) {
    return this.prismaService.supplier.create({
      data: {
        code: data.code,
        name: data.name,
        phone: data.phone ?? null,
        taxCode: data.taxCode ?? null,
        note: data.note ?? null,
        openingBalance: new Prisma.Decimal(data.openingBalance ?? 0),
        isActive: data.isActive ?? true,
        createdById,
        updatedById: createdById,
      },
    })
  }

  update(id: number, data: UpdateSupplierType, updatedById: number) {
    const { openingBalance, ...rest } = data
    return this.prismaService.supplier.update({
      where: { id },
      data: {
        ...rest,
        ...(openingBalance === undefined ? {} : { openingBalance: new Prisma.Decimal(openingBalance) }),
        updatedById,
      },
    })
  }

  delete(id: number) {
    return this.prismaService.supplier.delete({ where: { id } })
  }

  /** Backfill: gắn phiếu nhập cũ (chỉ có chuỗi) vào nhà cung cấp vừa tạo/tìm được */
  assignReceipts(ids: number[], supplierId: number) {
    if (ids.length === 0) return { count: 0 }
    return this.prismaService.stockReceipt.updateMany({
      where: { id: { in: ids } },
      data: { supplierId },
    })
  }

  /**
   * Phiếu nhập còn nhà cung cấp dạng chuỗi mà chưa gắn FK — đầu vào của backfill.
   * Đọc theo lô để chạy được trên dữ liệu thật mà không nạp cả bảng vào bộ nhớ.
   */
  findUnlinkedReceipts(take = 1000) {
    return this.prismaService.stockReceipt.findMany({
      where: { supplierId: null, supplier: { not: null } },
      select: { id: true, supplier: true },
      orderBy: { id: 'asc' },
      take,
    })
  }
}
