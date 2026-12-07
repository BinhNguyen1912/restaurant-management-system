/**
 * Phân tích câu hỏi ngày/kỳ bằng TIẾNG VIỆT, tất định, không dùng model.
 *
 * Vì sao phải làm ở đây: model nhỏ (mistral-small) đọc "hôm nay" thành câu hỏi thiếu ngày và
 * "7 tuần vừa qua" thành khoảng >31 ngày rồi hỏi lại — đo được trên trình duyệt. Việc đổi
 * "hôm nay" → 2026-12-06 là bài toán chuỗi, không phải bài toán suy luận: làm bằng regex thì đúng
 * 100% trên các mẫu đã biết, tốn 0 token, và không phụ thuộc model nào.
 *
 * Nguyên tắc: chỉ nhận những mẫu DIỄN ĐẠT RÕ. Câu mơ hồ vẫn để `unresolved` để service hỏi lại —
 * đoán bừa một khoảng ngày rồi báo số tiền là kiểu sai tệ nhất.
 */

export interface ResolvedRange {
  fromDate: string
  toDate: string
  /** Mô tả để trả lời người dùng, ví dụ "hôm nay", "7 tuần vừa qua". */
  label: string
  /** `true` khi khoảng dài hơn giới hạn cho phép — service phải hỏi lại, không tự cắt. */
  tooWide: boolean
  source: 'relative' | 'explicit'
}

export interface RangeResolution {
  /** Khoảng đã hiểu được và nằm trong giới hạn. */
  range?: ResolvedRange
  /** Hiểu được khoảng nhưng vượt giới hạn (cần hỏi lại, KHÔNG tự thu hẹp). */
  tooWide?: ResolvedRange
}

export const MAX_RANGE_DAYS = 31

const DAY_MS = 86_400_000

/** `yyyy-MM-dd` từ một `Date` UTC (đã chuẩn hoá về 00:00 UTC của ngày nghiệp vụ). */
const iso = (date: Date): string => date.toISOString().slice(0, 10)

/** Ngày hôm nay theo múi giờ nghiệp vụ, dạng `yyyy-MM-dd`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // `en-CA` cho đúng thứ tự yyyy-MM-dd. Dùng Intl để không phụ thuộc TZ của tiến trình.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

const toUtc = (day: string): Date => new Date(`${day}T00:00:00Z`)

const addDays = (day: string, amount: number): string => iso(new Date(toUtc(day).getTime() + amount * DAY_MS))

const spanDays = (from: string, to: string): number =>
  Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / DAY_MS) + 1

const build = (from: string, to: string, label: string, source: ResolvedRange['source']): RangeResolution => {
  const range: ResolvedRange = {
    fromDate: from,
    toDate: to,
    label,
    tooWide: spanDays(from, to) > MAX_RANGE_DAYS,
    source,
  }
  return range.tooWide ? { tooWide: range } : { range }
}

/** Thứ Hai = đầu tuần, giống `date-presets.ts` của FE và thói quen làm việc ở VN. */
const startOfWeek = (day: string): string => {
  const weekday = (toUtc(day).getUTCDay() + 6) % 7 // 0 = Thứ Hai
  return addDays(day, -weekday)
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** Nhận `dd/mm/yyyy`, `dd-mm-yyyy`, `yyyy-mm-dd`. Trả `yyyy-MM-dd` hoặc `null` nếu không hợp lệ. */
function normalizeDay(input: string): string | null {
  const match = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/.exec(input)
  if (match) {
    const day = `${match[3]}-${pad(Number(match[2]))}-${pad(Number(match[1]))}`
    return isValidDay(day) ? day : null
  }
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input)
  if (isoMatch) {
    const day = `${isoMatch[1]}-${pad(Number(isoMatch[2]))}-${pad(Number(isoMatch[3]))}`
    return isValidDay(day) ? day : null
  }
  return null
}

function isValidDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const parsed = toUtc(day)
  return Number.isFinite(parsed.getTime()) && iso(parsed) === day
}

/**
 * Khoảng ngày viết tay: "từ 30/11 đến 04/12", "30/11/2026 - 4/12/2026", "ngày 2/12".
 * Thiếu năm thì lấy năm của `today` (và lùi một năm nếu ngày đó còn ở tương lai, để "từ 30/12"
 * vào đầu tháng 1 vẫn hiểu là năm trước).
 */
function explicitRange(message: string, today: string): RangeResolution | null {
  const body = message.replace(/\s+/g, ' ')
  const pair =
    /(\d{1,2}[/\-.]\d{1,2}(?:[/\-.]\d{4})?)\s*(?:đến|tới|-|–|—|->)\s*(\d{1,2}[/\-.]\d{1,2}(?:[/\-.]\d{4})?)/i.exec(body)
  const withYear = (raw: string): string | null => {
    const day = normalizeDay(raw)
    if (day) return day
    if (/^\d{1,2}[/\-.]\d{1,2}$/.test(raw)) return normalizeDay(`${raw}/${today.slice(0, 4)}`)
    return null
  }
  if (pair) {
    let from = withYear(pair[1])
    let to = withYear(pair[2])
    if (!from || !to) return null
    if (from > to) {
      // Cùng thiếu năm mà from > to nghĩa là vắt qua năm mới: lùi `from` một năm.
      if (!/\d{4}/.test(pair[1])) from = addDays(from, -365)
      else [from, to] = [to, from]
    }
    if ((from ?? '') > (to ?? '')) return null
    return build(from, to, `${from} đến ${to}`, 'explicit')
  }
  // Một ngày cụ thể: "ngày 2/12", "hôm 30/11".
  const single = /(?:ngày|hôm)\s+(\d{1,2}[/\-.]\d{1,2}(?:[/\-.]\d{4})?)/i.exec(body)
  if (single) {
    const day = withYear(single[1])
    if (day) return build(day, day, day, 'explicit')
  }
  return null
}

/** "7 tuần vừa qua", "3 tháng gần đây", "10 ngày trước"… Số viết bằng chữ cũng nhận. */
const WORD_NUMBERS: Record<string, number> = {
  một: 1,
  hai: 2,
  ba: 3,
  bốn: 4,
  bon: 4,
  năm: 5,
  nam: 5,
  sáu: 6,
  sau: 6,
  bảy: 7,
  bay: 7,
  tám: 8,
  tam: 8,
  chín: 9,
  chin: 9,
  mười: 10,
  muoi: 10,
}

function countBefore(unit: RegExp, text: string): number | null {
  const match = new RegExp(`(\\d{1,3}|${Object.keys(WORD_NUMBERS).join('|')})\\s*(?:${unit.source})`, 'i').exec(text)
  if (!match) return null
  const raw = match[1].toLowerCase()
  return /^\d+$/.test(raw) ? Number(raw) : (WORD_NUMBERS[raw] ?? null)
}

function relativeRange(message: string, today: string): RangeResolution | null {
  const text = message.toLowerCase()
  if (/\b(hôm nay|hôm ni|bữa nay|hom nay|today)\b/.test(text)) return build(today, today, 'hôm nay', 'relative')
  if (/\b(hôm qua|hôm qa|hom qua|yesterday)\b/.test(text)) {
    const day = addDays(today, -1)
    return build(day, day, 'hôm qua', 'relative')
  }
  if (/\b(hôm kia|hôm trước)\b/.test(text)) {
    const day = addDays(today, -2)
    return build(day, day, 'hôm kia', 'relative')
  }
  if (/\b(tuần này|tuần nay|this week)\b/.test(text)) {
    return build(startOfWeek(today), today, 'tuần này', 'relative')
  }
  if (/\b(tuần trước|tuần rồi|last week)\b/.test(text)) {
    const start = addDays(startOfWeek(today), -7)
    return build(start, addDays(start, 6), 'tuần trước', 'relative')
  }
  if (/\b(tháng này|tháng nay|this month)\b/.test(text)) {
    return build(`${today.slice(0, 8)}01`, today, 'tháng này', 'relative')
  }
  if (/\b(tháng trước|tháng rồi|last month)\b/.test(text)) {
    const year = Number(today.slice(0, 4))
    const month = Number(today.slice(5, 7))
    const prevYear = month === 1 ? year - 1 : year
    const prevMonth = month === 1 ? 12 : month - 1
    const first = `${prevYear}-${pad(prevMonth)}-01`
    const last = iso(new Date(Date.UTC(prevYear, prevMonth, 0)))
    return build(first, last, 'tháng trước', 'relative')
  }
  if (/\b(năm nay|this year)\b/.test(text)) return build(`${today.slice(0, 4)}-01-01`, today, 'năm nay', 'relative')

  /*
   * "tháng 11", "tháng 11/2026", "thang 11". Cố ý đứng SAU các mốc tương đối ở trên để "tháng này"/
   * "tháng trước" không bị nhánh này bắt sai, và trước "N tháng vừa qua" để "3 tháng vừa qua" vẫn là
   * khoảng trượt chứ không phải tháng 3.
   */
  const namedMonth = /\bth[áa]ng\s*(\d{1,2})(?:\s*[/\-]\s*(\d{4}))?\b/i.exec(text)
  if (namedMonth) {
    const month = Number(namedMonth[1])
    if (month >= 1 && month <= 12) {
      const year = namedMonth[2] ? Number(namedMonth[2]) : Number(today.slice(0, 4))
      const first = `${year}-${pad(month)}-01`
      const last = iso(new Date(Date.UTC(year, month, 0)))
      return build(first, last, `tháng ${month}${namedMonth[2] ? `/${year}` : ''}`, 'relative')
    }
  }

  // "N ngày/tuần/tháng vừa qua" — vẫn hiểu, nhưng >31 ngày thì service hỏi lại thay vì tự cắt.
  const weeks = countBefore(/tuần|week/, text)
  if (weeks !== null && weeks > 0) {
    const days = weeks * 7
    const from = addDays(today, -(days - 1))
    return build(from, today, `${weeks} tuần vừa qua`, 'relative')
  }
  const months = countBefore(/tháng|month/, text)
  if (months !== null && months > 0) {
    const from = addDays(today, -(months * 30 - 1))
    return build(from, today, `${months} tháng vừa qua`, 'relative')
  }
  const days = countBefore(/ngày|day/, text)
  if (days !== null && days > 0) {
    return build(addDays(today, -(days - 1)), today, `${days} ngày vừa qua`, 'relative')
  }
  return null
}

/**
 * Thử hiểu kỳ từ câu hỏi. Trả `null` khi không có mẫu nào khớp — người gọi phải hỏi lại.
 * Khoảng viết tay được ưu tiên hơn mốc tương đối (câu thường nói rõ ngày khi có ngày).
 */
export function resolveRange(message: string, today: string): RangeResolution | null {
  return explicitRange(message, today) ?? relativeRange(message, today)
}

/** Câu chào hỏi / xã giao — không phải yêu cầu tra số, không phải "unsupported". */
export const GREETING_PATTERN =
  /^(chào|chao|hello|hi|hey|alo|a lô|alô|xin chào|chào bạn|chào em|có ai( đó)? không|bot ơi|trợ lý ơi|xin chao)[\s!.,?]*$/i

/**
 * Câu hỏi về NĂNG LỰC của trợ lý ("bạn làm được gì", "bạn là ai").
 *
 * Cố ý KHÔNG chứa chữ "hướng dẫn" trần. Lỗi đã xảy ra: "hướng dẫn nhập hàng" khớp pattern rộng nên
 * được trả lời bằng đoạn "Tôi tra báo cáo doanh thu, top món…" — người dùng hỏi CÁCH LÀM một việc
 * mà nhận câu giới thiệu bản thân. Chữ "hướng dẫn" phải đi kèm chủ đề, và chủ đề đó được xử lý bởi
 * `HELP_PATTERN` bên dưới.
 */
export const CAPABILITY_PATTERN =
  /(làm được gì|lam duoc gi|giúp (được )?gì|giup (duoc )?gi|bạn là ai|ban la ai|bạn làm gì|ban lam gi|có chức năng gì|co chuc nang gi)/i

/**
 * Câu hỏi CÁCH LÀM nhưng KHÔNG nêu chủ đề cụ thể: "hướng dẫn", "cách dùng hệ thống", "sử dụng thế nào".
 * Chỉ khớp khi không có chủ đề đi kèm — nếu có chủ đề thì `HELP_PATTERN` xử lý trước.
 */
export const HELP_GENERIC_PATTERN =
  /^\s*(hướng d\u1eabn|huong dan|cách dùng|cach dung|sử dụng|su dung|trợ giúp|tro giup)\s*(hệ thống|he thong|thế nào|the nao|ra sao|với)?\s*[?!.]*\s*$/i

/**
 * Trích CHỦ ĐỀ hướng dẫn từ câu hỏi. Trả `null` khi không có chủ đề nào khớp.
 *
 * Thứ tự mảng quan trọng: chủ đề cụ thể đứng trước để "nhập hàng" thắng "hàng". So khớp trên câu đã
 * bỏ dấu để người dùng gõ không dấu vẫn đúng.
 */
/**
 * Danh sách chủ đề được ĐỊNH NGHĨA MỘT CHỖ trong `assistant-tools.ts` (nơi có nội dung). Ở đây chỉ
 * re-export để tầng phân loại không phải import vòng.
 */
export { HELP_TOPIC_VALUES as HELP_TOPICS } from './assistant-tools'
import type { HelpTopicKey } from './assistant-tools'

export type HelpTopic = HelpTopicKey

/** Bỏ dấu tiếng Việt để so khớp không phân biệt dấu. */
export function deaccent(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
}

const TOPIC_KEYWORDS: Record<HelpTopic, string[]> = {
  stock_receipt: ['nhap hang', 'nhap kho', 'phieu nhap', 'nhap nguyen lieu', 'stock receipt'],
  purchase_order: ['don mua', 'dat hang nha cung cap', 'purchase order', 'mua hang'],
  stocktake: ['kiem ke', 'stocktake', 'hao hut', 'thua thieu'],
  recipe: ['cong thuc', 'recipe', 'dinh luong'],
  cash_shift: ['ca quy', 'ca lam', 'mo ca', 'dong ca', 'ket tien', 'cash shift'],
  reservation: ['dat ban', 'reservation', 'giu ban', 'coc'],
  order_split: ['tach hoa don', 'tach don', 'order split', 'tra tung phan'],
  kitchen: ['man hinh bep', 'kds', 'gui bep', 'kitchen'],
  invoice: ['phieu tinh tien', 'hoa don', 'in phieu', 'invoice'],
  voucher: ['voucher', 'ma giam gia', 'khuyen mai'],
  transfer_table: ['chuyen ban', 'doi ban', 'transfer table'],
  revenue_definitions: ['doanh thu thuan', 'net la gi', 'grand total', 'chi tieu doanh thu'],
  privacy: ['quyen rieng tu', 'du lieu ca nhan', 'privacy', 'bao mat du lieu'],
}

/** Câu hỏi "làm sao / cách / hướng dẫn + <việc>" — dấu hiệu người dùng muốn BIẾT CÁCH LÀM. */
export const HOW_TO_PATTERN =
  /(hư\u1edbng d\u1eabn|huong dan|làm sao|lam sao|làm thế nào|lam the nao|cách|cach|quy trình|quy trinh|thao tác|thao tac|sử dụng|su dung|bấm vào đâu|bam vao dau|ở đâu|o dau)/i

/**
 * Chủ đề hướng dẫn khớp trong câu hỏi, hoặc `null`.
 *
 * Chỉ nhận khi câu CÓ dấu hiệu hỏi cách làm (`HOW_TO_PATTERN`) hoặc chủ đề xuất hiện kèm từ hỏi —
 * nếu không thì "đơn mua tháng này bao nhiêu" (số liệu) sẽ bị biến thành câu hỏi hướng dẫn.
 */
export function resolveHelpTopic(message: string): HelpTopic | null {
  const text = deaccent(message)
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS) as [HelpTopic, string[]][]) {
    for (const keyword of keywords) {
      if (text.includes(keyword)) return topic
    }
  }
  return null
}

/**
 * Thao tác ghi (tạo/sửa/xoá/thanh toán) — luôn từ chối, không phụ thuộc ngày.
 *
 * Cố ý KHÔNG khớp các động từ trần như "đổi"/"chuyển": "chuyển bàn thế nào" là câu hỏi HƯỚNG DẪN
 * và phải được trả lời, không phải lệnh ghi. Chỉ khớp khi động từ đi kèm ĐỐI TƯỢNG cụ thể
 * ("chuyển bàn 3 sang 7", "huỷ đơn 5") hoặc là hành vi tiền/kho rõ ràng.
 */
export const WRITE_PATTERN =
  /(tạo\s+(đơn|don|bàn|ban|khách|khach|món|mon)|thêm\s+(món|mon|bàn|ban)|sửa\s+(đơn|don|giá|gia|bàn|ban)|xo[áa]\s+(đơn|don|bàn|ban)|hu[ỷy]\s+(đơn|don|bàn|ban|hóa đơn|hoa don)|đặt\s*bàn|dat\s*ban|thu\s*tiền|thu\s*tien|hoàn\s*tiền|hoan\s*tien|thanh\s*toán\s+đơn|thanh\s*toan\s+don|gộp\s*đơn|gop\s*don|tách\s*(đơn|hóa đơn)|tach\s*(don|hoa don))/i

/** Dấu hiệu người dùng đang hỏi về SỐ LIỆU (doanh thu / đơn / món). */
export const METRIC_PATTERN =
  /(doanh\s*thu|doanh\s*so|top\s*m[oó]n|b[aá]n\s*ch[aạ]y|đơn\s*h[aà]ng|don\s*hang|số\s*đơn|so\s*don|ho[áa]\s*đơn|hoa\s*don|ti[eề]n\s*kh[áa]ch|kh[áa]ch\s*thanh\s*to[áa]n|bao\s*nhiêu|bao\s*nhieu|tổng\s*cộng|tong\s*cong|thống\s*kê|thong ke)/i

/**
 * Câu hỏi về CHI TIÊU / THU CHI tiền mặt.
 *
 * Tách khỏi `METRIC_PATTERN` (doanh thu) vì đây là nguồn khác: `CashMovement` là tiền ra/vào két,
 * còn doanh thu đọc từ sổ cái. Trước đây "đã chi những gì, tổng bao nhiêu" rơi vào nhánh số liệu
 * nhưng không tool nào phục vụ được nên trả câu từ chối chung.
 */
export const CASH_MOVEMENT_PATTERN =
  /(đã chi|da chi|chi (những )?gì|chi gi|chi bao nhiêu|chi bao nhieu|chi tiền|chi tien|ai chi|tiền mặt|tien mat|thu chi|két tiền|ket tien|quỹ tiền|quy tien|nhân viên chi|nhan vien chi|phiếu chi|phieu chi|hoá đơn chi|hoa don chi)/i

/** Câu hỏi về CHI PHÍ nói chung (gồm giá vốn, hao hụt) — nguồn sổ cái. */
export const EXPENSE_PATTERN =
  /(chi phí|chi phi|giá vốn|gia von|cogs|hao hụt|hao hut|lãi gộp|lai gop|lợi nhuận|loi nhuan|lỗ|lỗ lãi|lo lai)/i

/** Câu hỏi về NGƯỜI/NHÂN VIÊN làm gì trong ngày — cần dữ liệu người tạo. */
export const STAFF_ACTIVITY_PATTERN = /(nhân viên|của ai|cua ai|ai chi|ai làm|ai lam|ai thu|người tạo|nguoi tao)/i
