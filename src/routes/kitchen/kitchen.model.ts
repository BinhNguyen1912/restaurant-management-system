import { z } from 'zod'

/**
 * Màn hình bếp (KDS) — ticket #11, F5.
 *
 * Hai điều định hình toàn bộ module:
 *  1. **Snapshot là nguồn sự thật, sự kiện chỉ là gợi ý.** `GET /kitchen/items` trả nguyên trạng
 *     các dòng đang làm; socket chỉ giúp màn hình khỏi phải hỏi lại liên tục. Mất mạng rồi vào lại
 *     mà chỉ tin chuỗi sự kiện thì món gửi trong lúc mất mạng sẽ biến mất khỏi bếp — đúng cái bẫy
 *     của vé.
 *  2. **Chưa gửi bếp ≠ đang chờ.** `sentToKitchenAt` NULL là món mới gọi, bếp không thấy; chỉ dòng
 *     đã gửi mới vào màn hình. Gộp hai nghĩa đó vào một enum là tự làm mờ đúng chỗ dễ sai.
 */

export const KitchenItemStatusSchema = z.enum(['PENDING', 'COOKING', 'READY'])
export type KitchenItemStatusType = z.infer<typeof KitchenItemStatusSchema>

/** Trạng thái bếp mà người dùng được phép ĐẶT (huỷ món đi đường khác: `voidedAt`) */
export const KitchenStatusUpdateSchema = z.enum(['COOKING', 'READY'])

/**
 * Một dòng món trên màn hình bếp.
 *
 * Không gửi `skuPrice`/tiền: bếp không cần biết giá, và màn hình đặt ở nơi khách nhìn thấy được.
 */
export const KitchenItemSchema = z.object({
  id: z.number(),
  orderId: z.number(),
  /** trạng thái đơn — bếp cần biết đơn đã huỷ/đã thu để không làm tiếp */
  orderStatus: z.string(),
  branchId: z.number(),
  tableName: z.string().nullable(),
  guestName: z.string().nullable(),
  productName: z.string(),
  skuValue: z.string(),
  quantity: z.number(),
  kitchenStatus: KitchenItemStatusSchema,
  sentToKitchenAt: z.coerce.date(),
})
export type KitchenItemType = z.infer<typeof KitchenItemSchema>

/**
 * `serverTime` để màn hình bếp đếm "đã chờ bao lâu" bằng đồng hồ của quán chứ không phải đồng hồ
 * máy tính bảng của bếp (máy chậm giờ sẽ hiện món chờ âm phút hoặc cả tiếng).
 */
export const KitchenSnapshotSchema = z.object({
  items: z.array(KitchenItemSchema),
  counts: z.object({
    PENDING: z.number(),
    COOKING: z.number(),
    READY: z.number(),
  }),
  serverTime: z.coerce.date(),
  /** chi nhánh đang xem — màn hình bếp luôn thuộc ĐÚNG MỘT chi nhánh (xem `KitchenService.scope`) */
  branchId: z.number(),
})
export type KitchenSnapshotType = z.infer<typeof KitchenSnapshotSchema>

export const KitchenQuerySchema = z.object({
  /** ADMIN chọn chi nhánh; STAFF bị ép về chi nhánh của mình (bỏ qua giá trị này) */
  branchId: z.coerce.number().int().positive().optional(),
})
export type KitchenQueryType = z.infer<typeof KitchenQuerySchema>

export const KitchenItemParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})
export type KitchenItemParamType = z.infer<typeof KitchenItemParamSchema>

/**
 * "Đã lên món": người phục vụ đã bưng món ra bàn.
 *
 * Đây là bước chốt làm đơn `COMPLETED`. Tách khỏi trạng thái bếp vì hai việc khác nhau và do hai
 * người khác nhau bấm: bếp nói "món xong", phục vụ nói "món đã tới bàn".
 */
export const ServeOrderSchema = z.object({
  /** bỏ trống = lên món cả đơn; có `itemIds` = chỉ những món vừa bưng (nhưng vẫn kiểm cả đơn đã xong) */
  itemIds: z.array(z.coerce.number().int().positive()).max(200).optional(),
})
export type ServeOrderType = z.infer<typeof ServeOrderSchema>

export const KitchenOrderParamSchema = z.object({
  orderId: z.coerce.number().int().positive(),
})
export type KitchenOrderParamType = z.infer<typeof KitchenOrderParamSchema>

/** Đổi trạng thái MỘT dòng món. Một chiều: PENDING → COOKING → READY (xem service). */
export const UpdateKitchenItemStatusSchema = z.object({
  status: KitchenStatusUpdateSchema,
})
export type UpdateKitchenItemStatusType = z.infer<typeof UpdateKitchenItemStatusSchema>

/**
 * Gửi bếp. `itemIds` bỏ trống = gửi mọi món chưa gửi của đơn (đúng thao tác "cả bàn ăn thế này").
 * Có `itemIds` = chỉ gửi mấy món vừa gọi thêm.
 */
export const SendToKitchenSchema = z.object({
  itemIds: z.array(z.coerce.number().int().positive()).max(200).optional(),
})
export type SendToKitchenType = z.infer<typeof SendToKitchenSchema>

/**
 * Kết quả gửi bếp — đủ dữ liệu để in phiếu bếp mà không phải hỏi thêm gì.
 *
 * Phiếu bếp KHÔNG phải hoá đơn: không giá, không thuế, không tổng tiền. In giá lên phiếu bếp là
 * vừa vô nghĩa với bếp vừa để lộ giá bán ở chỗ ai cũng đọc được.
 */
export const KitchenTicketSchema = z.object({
  orderId: z.number(),
  tableName: z.string().nullable(),
  guestName: z.string().nullable(),
  branchName: z.string(),
  sentAt: z.coerce.date(),
  sentByName: z.string(),
  items: z.array(
    z.object({
      id: z.number(),
      productName: z.string(),
      skuValue: z.string(),
      quantity: z.number(),
    }),
  ),
})

export const SendToKitchenResSchema = z.object({
  message: z.string(),
  data: z.object({
    items: z.array(KitchenItemSchema),
    ticket: KitchenTicketSchema,
  }),
})

export const KitchenSnapshotResSchema = z.object({
  message: z.string(),
  data: KitchenSnapshotSchema,
})

export const UpdateKitchenItemStatusResSchema = z.object({
  message: z.string(),
  data: KitchenItemSchema,
  /**
   * Trạng thái ĐƠN sau khi suy ra từ các dòng món; `null` = đơn không đổi.
   *
   * Trả về đây để màn hình Orders cập nhật được ngay mà không phải hỏi lại — trước đây panel
   * Orders đứng ở `PENDING` dù bếp đã xong từ lâu.
   */
  orderStatus: z.string().nullable().optional(),
})

export const ServeOrderResSchema = z.object({
  message: z.string(),
  data: z.object({
    orderId: z.number(),
    /** `COMPLETED` khi lên món thành công; `null` khi chưa đủ món xong để chốt */
    orderStatus: z.string().nullable(),
    items: z.array(KitchenItemSchema),
  }),
})
