import { Prisma, PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

/**
 * Danh mục tài khoản kế toán tối thiểu (ADR 0001 D1/D6).
 *
 * Chỉ seed danh mục, KHÔNG ghi bút toán. Sổ cái chỉ sinh từ sự kiện nghiệp vụ,
 * không cho client ghi trực tiếp (ADR D3).
 *
 * Chạy lại nhiều lần vẫn an toàn (upsert theo `code`).
 */
type AccountSeed = {
  code: string
  name: string
  type: 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE' | 'EQUITY'
  isCash?: boolean
}

const ACCOUNTS: AccountSeed[] = [
  // Tiền và tương đương tiền
  { code: 'CASH', name: 'Tiền mặt tại quầy', type: 'ASSET', isCash: true },
  { code: 'BANK', name: 'Tiền gửi ngân hàng', type: 'ASSET' },
  { code: 'VNPAY_CLEARING', name: 'Tiền VNPay chờ về', type: 'ASSET' },
  /**
   * Tiền khách đã trả nhưng đang nằm ở tài khoản NHÂN VIÊN (chuyển khoản, ví điện tử vào tài khoản
   * cá nhân hoặc tài khoản khác của quán). Tiền chưa vào két nên không phải CASH; đây là khoản phải
   * thu từ nhân viên, tất toán khi họ nộp lại (Nợ CASH/BANK / Có STAFF_RECEIVABLE).
   *
   * Thiếu tài khoản này thì ca đó buộc phải thu giả làm tiền mặt, và đóng ca sẽ sinh khoản thiếu quỹ
   * giả đúng bằng số tiền đang nằm trong tài khoản nhân viên.
   */
  { code: 'STAFF_RECEIVABLE', name: 'Tiền nhân viên đang giữ (chờ nộp về)', type: 'ASSET' },
  { code: 'INVENTORY', name: 'Hàng tồn kho', type: 'ASSET' },

  // Nợ phải trả
  { code: 'TAX_PAYABLE', name: 'Thuế phải nộp', type: 'LIABILITY' },
  { code: 'DEPOSIT_LIABILITY', name: 'Tiền cọc khách trả trước', type: 'LIABILITY' },
  { code: 'TIP_PAYABLE', name: 'Tip phải trả nhân viên', type: 'LIABILITY' },
  /**
   * Công nợ phải trả nhà cung cấp: nhập hàng về kho làm tăng kho và phát sinh công nợ.
   *
   * Thiếu tài khoản này thì `INVENTORY` chỉ có vế Có (giảm khi bán) và âm dần, không bao giờ khớp
   * với số tiền thật đã trả cho nhà cung cấp. Trả tiền là nghiệp vụ riêng
   * (Nợ SUPPLIER_PAYABLE / Có CASH|BANK), chưa có luồng nên công nợ sẽ treo ở đây để còn đối chiếu.
   */
  { code: 'SUPPLIER_PAYABLE', name: 'Phải trả nhà cung cấp', type: 'LIABILITY' },

  // Doanh thu
  { code: 'REVENUE_FOOD', name: 'Doanh thu món ăn', type: 'REVENUE' },
  { code: 'SERVICE_CHARGE', name: 'Doanh thu phí phục vụ', type: 'REVENUE' },
  { code: 'DISCOUNT', name: 'Giảm giá', type: 'EXPENSE' },

  // Chi phí / điều chỉnh
  { code: 'COGS', name: 'Giá vốn hàng bán', type: 'EXPENSE' },
  { code: 'CASH_SHORTAGE', name: 'Thiếu tiền quỹ', type: 'EXPENSE' },
  { code: 'CASH_OVERAGE', name: 'Thừa tiền quỹ', type: 'REVENUE' },
  { code: 'ROUNDING_ADJUSTMENT', name: 'Chênh lệch làm tròn', type: 'REVENUE' },
  /**
   * Phạt cọc đặt bàn (ticket #03). Là thu nhập nhưng **không** phải doanh thu bán hàng: khách huỷ
   * lượt với cọc bảo đảm thì mất cọc, đó là khoản phạt vi phạm chứ không phải giá dịch vụ đã bán.
   */
  { code: 'DEPOSIT_FORFEIT', name: 'Thu nhập phạt cọc đặt bàn', type: 'REVENUE' },

  // Thu/chi tiền mặt TAY trong ca (không phải doanh thu bán hàng)
  { code: 'OTHER_INCOME', name: 'Thu nhập khác bằng tiền mặt', type: 'REVENUE' },
  { code: 'OTHER_EXPENSE', name: 'Chi phí khác bằng tiền mặt', type: 'EXPENSE' },

  // Nguồn tiền lẻ khi mở ca: Nợ CASH / Có CASH_FLOAT_SOURCE (không phải doanh thu)
  { code: 'CASH_FLOAT_SOURCE', name: 'Tiền lẻ đầu ca (nguồn quỹ)', type: 'EQUITY' },
]

async function main() {
  for (const account of ACCOUNTS) {
    await prisma.ledgerAccount.upsert({
      where: { code: account.code },
      update: {
        name: account.name,
        type: account.type,
        isCash: account.isCash ?? false,
      },
      create: {
        code: account.code,
        name: account.name,
        type: account.type,
        isCash: account.isCash ?? false,
        currency: 'VND',
      },
    })
  }

  const total = await prisma.ledgerAccount.count()
  console.log(`Đã seed ${ACCOUNTS.length} tài khoản kế toán (tổng trong DB: ${total})`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
