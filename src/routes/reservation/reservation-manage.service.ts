import { BadRequestException, ConflictException, Injectable } from '@nestjs/common'
import { ReservationRepo } from './reservation.repo'
import { StaffReservationQueryType } from './reservation.model'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { roleName } from '@/shared/constants/role.constant'
import { ForbiddenAccessException, NotFoundReservationException } from './reservation.error'
import { PrismaService } from '@/shared/service/prisma.service'
import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { nextReservationStatus, reservationActionType, reservationActionsFor } from './reservation-state'

@Injectable()
export class ReservationManageService {
  constructor(
    private readonly reservationRepo: ReservationRepo,
    private readonly prismaService: PrismaService,
  ) {}

  private buildStaffWhere(query: StaffReservationQueryType) {
    const where: any = {}

    if (query.userId) where.userId = query.userId
    if (query.status) where.status = query.status
    if (query.customerPhone) where.customerPhone = { contains: query.customerPhone }
    if (query.tableNodeId) where.tableNodeId = query.tableNodeId
    if (query.search) {
      where.OR = [{ customerName: { contains: query.search } }, { customerPhone: { contains: query.search } }]
    }

    if (query.fromDate || query.toDate) {
      where.reservationTime = {}
      if (query.fromDate) where.reservationTime.gte = new Date(query.fromDate)
      if (query.toDate) where.reservationTime.lte = new Date(query.toDate)
    } else if (query.date) {
      where.reservationTime = {
        gte: new Date(query.date),
        lt: new Date(new Date(query.date).getTime() + 24 * 60 * 60 * 1000),
      }
    }

    return where
  }
  async list(query: StaffReservationQueryType, user: AccessTokenPayload) {
    if (user.roleName != roleName.USER) {
      throw ForbiddenAccessException
    }
    const where = await this.buildStaffWhere(query)
    return await this.reservationRepo.list(query, where)
  }

  /**
   * Chuyển trạng thái một lượt đặt bàn bằng hành động nghiệp vụ (ticket #01).
   *
   * Ba lớp chặn, cố ý tách nhau:
   *  1. **chi nhánh** — ADMIN xem mọi chi nhánh; vai trò khác chỉ đụng được lượt của chi nhánh
   *     mình, lượt của chi nhánh khác trả 404 (không lộ là nó có tồn tại).
   *  2. **chiều chuyển** — ma trận ở `reservation-state.ts`; sai chiều trả 400 và không ghi gì.
   *  3. **đua** — repo chỉ ghi khi trạng thái cũ còn đúng; người thứ hai nhận 409, nhờ vậy
   *     `check_in_time` không bị ghi đè.
   */
  async transition(id: number, action: reservationActionType, user: { userId: number; roleName: string }) {
    /**
     * Token GUEST mang `userId = Guest.id`, không phải `User.id` (xem cảnh báo ở `branch.resolver.ts`),
     * nên để nó đi tiếp thì phép tra bảng `User` bên dưới có ngày khớp sang một nhân viên cùng id.
     * Năm route này là thao tác của lễ tân; tầng quyền vốn không cấp `RESERVATION` cho khách
     * (`create-permissions.ts`), chặn thêm ở đây để một lần cấp nhầm quyền không thành ghi nhầm người.
     */
    if (user.roleName === roleName.GUEST) throw ForbiddenAccessException

    const branchId = await resolveBranchScope(this.prismaService, { userId: user.userId, roleName: user.roleName })
    const reservation = await this.reservationRepo.findByIdInBranch(id, branchId)
    if (!reservation) throw NotFoundReservationException

    const next = nextReservationStatus(action, reservation.status)
    if (!next) {
      throw new BadRequestException({
        message: 'Error.ReservationStatusTransitionInvalid',
        action,
        currentStatus: reservation.status,
        allowedActions: reservationActionsFor(reservation.status),
      })
    }

    const updated = await this.reservationRepo.applyTransition({
      reservation,
      action,
      next,
      actor: { userId: user.userId, roleName: user.roleName },
    })
    // Người khác vừa đổi trước trong lúc mình đọc: không ghi đè, báo cho người bấm biết để tải lại
    if (!updated) throw new ConflictException('Error.ReservationStatusChanged')

    return { message: 'Success.ReservationStatusUpdated', data: updated }
  }
}
