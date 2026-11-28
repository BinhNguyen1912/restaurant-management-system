import { NotFoundException } from '@nestjs/common'

/** Chưa cấp phiếu cho đơn này (khác "đơn không tồn tại" — đơn có, phiếu chưa có). */
export const InvoiceNotFoundException = new NotFoundException('Error.InvoiceNotFound')
