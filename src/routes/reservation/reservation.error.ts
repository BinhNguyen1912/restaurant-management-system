import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'

export const NotFoundReservationException = new NotFoundException({
  message: 'Error.NotFoundReservation',
  path: 'id',
})
export const ForbiddenAccessException = new ForbiddenException({
  message: 'Error.ForbiddenAccess',
})
export const TableNodeNotFoundException = new NotFoundException({
  message: 'Error.TableNodeNotFound',
})

/**
 * Khung giờ đã có lượt khác giữ bàn (ticket #02).
 *
 * 409 chứ không phải 400: dữ liệu gửi lên hợp lệ, chỉ là người khác giữ cái bàn đó trước. Kèm tên
 * bàn và khung giờ đã kín để lễ tân báo được "bàn A2 kín 19:00–21:00", không chỉ "hết bàn".
 */
export const reservationSlotTakenException = (payload: {
  tableNodeId: number
  tableName: string
  conflictFrom: string
  conflictTo: string
}) =>
  new ConflictException({
    message: 'Error.ReservationSlotTaken',
    path: 'reservationTime',
    ...payload,
  })
