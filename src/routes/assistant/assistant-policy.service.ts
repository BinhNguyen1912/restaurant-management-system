import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { PrismaService } from '@/shared/service/prisma.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { AssistantToolName } from './assistant.model'

/**
 * Quyền tối thiểu cho từng tool, khớp CHÍNH XÁC `method:path` của route mà tool đó thay thế.
 *
 * `get_cash_movements` dùng `GET /cash-shifts`: đó là route màn Ca & két, nơi STAFF và ADMIN đều
 * có quyền xem ca của chi nhánh mình. Cố ý KHÔNG đòi `GET /ledger` — sổ cái là của ADMIN/KE_TOAN,
 * và khoản thu/chi tiền mặt trong ca là việc vận hành hằng ngày mà thu ngân phải xem được.
 *
 * `get_expense_summary` dùng `GET /ledger/entries`: đây là path THẬT của nhật ký sổ cái (controller
 * `@Controller('ledger')` + `@Get('entries')`). Bản đầu ghi `/ledger` — một path không tồn tại trong
 * bảng Permission, nên tool luôn bị từ chối dù người dùng có quyền. Bài học: path trong TOOL_PATHS
 * phải khớp chính xác route thật, không phải tên module.
 */
const TOOL_PATHS: Partial<Record<AssistantToolName, string>> = {
  get_revenue_summary: '/reports/revenue',
  get_revenue_by_item: '/reports/revenue/by-item',
  get_cash_movements: '/cash-shifts',
  get_expense_summary: '/ledger/entries',
}
export interface AssistantContext {
  actor: AccessTokenPayload
  branchId: number | undefined
  label: string
  allowed: AssistantToolName[]
}

@Injectable()
export class AssistantPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async authorize(actor: AccessTokenPayload, requestedBranch?: number): Promise<AssistantContext> {
    // Guest.id and User.id are separate namespaces. Never query User for a guest token.
    if (!actor || !['ADMIN', 'STAFF', 'KE_TOAN'].includes(actor.roleName)) {
      throw new ForbiddenException('Error.PermissionDenied')
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        branchId: true,
        roleId: true,
        role: {
          select: {
            name: true,
            isActive: true,
            deletedAt: true,
            permissions: {
              where: { deletedAt: null },
              select: { method: true, path: true },
            },
          },
        },
      },
    })
    if (
      !user ||
      user.deletedAt ||
      user.status === 'BLOCKED' ||
      !user.role.isActive ||
      user.role.deletedAt ||
      user.roleId !== actor.roleId ||
      user.role.name !== actor.roleName
    ) {
      throw new ForbiddenException('Error.PermissionDenied')
    }
    const permits = (method: string, path: string) =>
      user.role.permissions.some((p) => p.method === method && p.path === path)
    if (!permits('POST', '/assistant/messages')) throw new ForbiddenException('Error.PermissionDenied')

    let branchId: number | undefined
    if (actor.roleName === 'ADMIN') {
      branchId = requestedBranch
    } else {
      if (!user.branchId) throw new ForbiddenException('Error.BranchNotAssigned')
      if (requestedBranch !== undefined && requestedBranch !== user.branchId) {
        throw new ForbiddenException('Error.PermissionDenied')
      }
      branchId = user.branchId
    }
    const branch =
      branchId === undefined
        ? null
        : await this.prisma.branch.findFirst({
            where: { id: branchId, isActive: true },
            select: { name: true },
          })
    if (branchId !== undefined && !branch) throw new BadRequestException('Error.BranchNotConfigured')
    const allowed: AssistantToolName[] = ['search_help_docs', 'clarify']
    for (const [tool, path] of Object.entries(TOOL_PATHS)) {
      if (permits('GET', path)) allowed.push(tool as AssistantToolName)
    }
    return { actor, branchId, label: branch?.name ?? 'Tất cả chi nhánh', allowed }
  }

  async assertTool(actor: AccessTokenPayload, requestedBranch: number | undefined, tool: AssistantToolName) {
    // Recheck DB after the provider roundtrip: a revoked role must not survive in an old plan.
    const context = await this.authorize(actor, requestedBranch)
    if (!context.allowed.includes(tool)) throw new ForbiddenException('Error.PermissionDenied')
    return context
  }
}
