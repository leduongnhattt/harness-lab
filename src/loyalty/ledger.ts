import type { Tier } from '../../contracts/api'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Giờ Việt Nam: UTC+7, không có giờ mùa hè. */
const VN_OFFSET = 7 * HOUR
const VND_PER_POINT = 10_000
const GOLD_SPEND = 5_000_000
const DIAMOND_SPEND = 20_000_000
const LIFETIME_DAYS = 365

export const MIN_REDEEM = 100
export const REDEEM_STEP = 50

export type EarnEvent = { kind: 'earn'; at: number; amount: number; points: number }
export type RedeemEvent = { kind: 'redeem'; at: number; points: number }
/** R12–R13: điểm chuyển đi, trừ FIFO như tiêu điểm. */
export type TransferOutEvent = { kind: 'transferOut'; at: number; points: number }
/** R13: các phần lô người nhận được, giữ nguyên hạn gốc. */
export type TransferInEvent = { kind: 'transferIn'; at: number; lots: Portion[] }
export type LedgerEvent = EarnEvent | RedeemEvent | TransferOutEvent | TransferInEvent

export type Portion = { expiry: number; points: number }
type Lot = { expiry: number; remaining: number }

/** R16: hạn mức chuyển đi mỗi ngày (giờ VN). */
export const DAILY_TRANSFER_LIMIT = 1000

const AT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)$/

/** R7: ISO 8601 có ngày, giờ và múi giờ. Trả về epoch ms, hoặc null nếu sai. */
export function parseAt(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = AT_RE.exec(value)
  if (!m) return null
  const [, y, mo, d, h, mi, s, tz] = m
  const year = Number(y)
  const month = Number(mo)
  const day = Number(d)
  const hour = Number(h)
  const min = Number(mi)
  const sec = s === undefined ? 0 : Number(s)
  if (month < 1 || month > 12 || hour > 23 || min > 59 || sec > 59) return null
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null
  let offset = 0
  if (tz !== 'Z') {
    const digits = tz.slice(1).replace(':', '')
    const oh = Number(digits.slice(0, 2))
    const om = digits.length > 2 ? Number(digits.slice(2)) : 0
    if (oh > 23 || om > 59) return null
    offset = (oh * 60 + om) * 60_000 * (tz[0] === '-' ? -1 : 1)
  }
  const ms = Date.UTC(year, month - 1, day, hour, min, sec) - offset
  return Number.isFinite(ms) ? ms : null
}

/** R4: lô tích ngày D (giờ VN) hết hạn lúc 00:00 +07:00 của ngày D + 365. */
export function expiryOf(at: number): number {
  const local = new Date(at + VN_OFFSET)
  const startOfDay = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  return startOfDay + LIFETIME_DAYS * DAY - VN_OFFSET
}

/** R2: hạng theo tổng chi tiêu còn trong cửa sổ. */
export function tierOf(spend: number): Tier {
  if (spend >= DIAMOND_SPEND) return 'DIAMOND'
  if (spend >= GOLD_SPEND) return 'GOLD'
  return 'SILVER'
}

/** R1 + R3: điểm cơ bản làm tròn xuống trước, rồi nhân hệ số, làm tròn xuống. */
export function earnPoints(amount: number, tier: Tier): number {
  const base = Math.floor(amount / VND_PER_POINT)
  if (tier === 'DIAMOND') return base * 2
  if (tier === 'GOLD') return Math.floor((base * 3) / 2)
  return base
}

/** R6: số nguyên, tối thiểu 100, bội số của 50. */
export function isValidPoints(points: unknown): points is number {
  return (
    typeof points === 'number' &&
    Number.isInteger(points) &&
    points >= MIN_REDEEM &&
    points % REDEEM_STEP === 0
  )
}

/** R7: số nguyên (kiểu number) lớn hơn 0. */
export function isValidAmount(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isInteger(amount) && amount > 0
}

/** Ngày theo giờ VN (số ngày kể từ epoch), dùng cho hạn mức R16. */
export function vnDay(at: number): number {
  return Math.floor((at + VN_OFFSET) / DAY)
}

/** R5, R14: trừ vào lô còn hạn có hạn sớm nhất trước; trả về các phần đã lấy. */
function consume(lots: Lot[], points: number, at: number): Portion[] {
  const taken: Portion[] = []
  let need = points
  while (need > 0) {
    let next: Lot | undefined
    for (const lot of lots) {
      if (lot.remaining > 0 && lot.expiry > at && (!next || lot.expiry < next.expiry)) next = lot
    }
    if (!next) break
    const take = Math.min(next.remaining, need)
    next.remaining -= take
    need -= take
    taken.push({ expiry: next.expiry, points: take })
  }
  return taken
}

function replay(events: LedgerEvent[], t: number): { lots: Lot[]; spend: number } {
  const sorted = events.filter((e) => e.at <= t).sort((a, b) => a.at - b.at)
  const lots: Lot[] = []
  let spend = 0
  for (const e of sorted) {
    if (e.kind === 'earn') {
      const expiry = expiryOf(e.at)
      lots.push({ expiry, remaining: e.points })
      // R15: chỉ giao dịch tích điểm mới tính vào chi tiêu xét hạng.
      if (expiry > t) spend += e.amount
    } else if (e.kind === 'transferIn') {
      for (const p of e.lots) lots.push({ expiry: p.expiry, remaining: p.points })
    } else {
      consume(lots, e.points, e.at)
    }
  }
  return { lots, spend }
}

/**
 * Trạng thái tại thời điểm t: số dư (R4, R5) và hạng (R2).
 * Phát lại các sự kiện có at <= t; tiêu hoặc chuyển điểm trừ lô hết hạn sớm nhất còn hạn tại at của lệnh.
 */
export function snapshot(events: LedgerEvent[], t: number): { balance: number; tier: Tier } {
  const { lots, spend } = replay(events, t)
  let balance = 0
  for (const lot of lots) if (lot.expiry > t) balance += lot.remaining
  return { balance, tier: tierOf(spend) }
}

/** R13: các phần lô sẽ bị trừ khi chuyển `points` tại t, hoặc null nếu không đủ điểm còn hạn. */
export function planTransfer(events: LedgerEvent[], t: number, points: number): Portion[] | null {
  const { lots } = replay(events, t)
  const taken = consume(lots, points, t)
  return taken.reduce((sum, p) => sum + p.points, 0) === points ? taken : null
}

/** R16: tổng điểm đã chuyển đi trong cùng ngày giờ VN với t. */
export function transferredOnDay(events: LedgerEvent[], t: number): number {
  let sum = 0
  for (const e of events) if (e.kind === 'transferOut' && vnDay(e.at) === vnDay(t)) sum += e.points
  return sum
}
