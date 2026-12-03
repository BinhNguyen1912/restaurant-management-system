import { Logger } from '@nestjs/common'

import { WS_EVENTS } from '@/shared/constants/others.constant'

/**
 * Báo cho chi nhánh biết một loạt đơn vừa được thu tiền.
 *
 * Vì sao phải có: sau khi thu tiền mặt, `payOrdersByGuest` chỉ phát sự kiện cho **socket của khách**.
 * Máy bếp và trang Orders của nhân viên không nhận được gì, nên thẻ của bàn đã thanh toán vẫn nằm
 * trên bảng bếp và bảng đơn vẫn ghi "chờ thanh toán" cho tới khi ai đó bấm tải lại. Khách thì ngồi
 * chờ một thông báo mà hệ thống đã gửi cho người khác.
 *
 * Ba điều kiện của hàm này, mỗi điều là một lỗi đã từng xảy ra ở chỗ khác:
 *  - **theo CHI NHÁNH**, không phải room toàn chuỗi: bếp A không được thấy đơn của bếp B;
 *  - **sau commit**: phát trong transaction là báo cho người ta một việc còn có thể rollback;
 *  - **không ném lỗi**: tiền đã ghi sổ, sổ đã cân; một socket chết không được biến khoản thu thành
 *    lỗi trả về cho thu ngân (họ sẽ bấm lại và tưởng chưa thu được).
 *
 * Payload cố ý chỉ có `orderIds` + `status`: client nhận rồi tự tải lại snapshot của mình. Gửi kèm
 * cả đơn thì mỗi màn hình phải giữ một bản sao thứ hai của dữ liệu, và hai bản sao sẽ lệch nhau.
 */
export function notifyBranchSettlement({
  emit,
  branchId,
  orderIds,
  logger,
}: {
  /** hàm phát sự kiện; tách ra để thay được trong test */
  emit: (room: string, event: string, payload: unknown) => void
  branchId: number
  orderIds: number[]
  logger?: Logger
}): boolean {
  if (orderIds.length === 0) return false
  try {
    emit(`branch:${branchId}`, WS_EVENTS.ORDER_STATUS_UPDATED, {
      branchId,
      orderIds,
      status: 'PAID',
      message: 'Đơn đã được thanh toán',
    })
    return true
  } catch (error: unknown) {
    logger?.warn(
      `Không báo được chi nhánh #${branchId} về đơn đã thu tiền [${orderIds.join(',')}]: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    return false
  }
}
