import express from 'express'
import { PARTNER_SIGNATURE_HEADER } from '../../contracts/api'
import type {
  BalanceResponse,
  EarnResponse,
  ErrorCode,
  ErrorResponse,
  PartnerOrderWebhookRequest,
  PartnerOrderWebhookResponse,
  RedeemResponse,
} from '../../contracts/api'
import {
  DAILY_TRANSFER_LIMIT,
  type LedgerEvent,
  earnPoints,
  isValidAmount,
  isValidPoints,
  parseAt,
  planTransfer,
  snapshot,
  transferredOnDay,
} from './ledger'
import { isValidSignature } from './webhook'

/** M3: contracts/api.ts chưa có kiểu cho M3 và không được sửa, nên khai báo cục bộ. */
type TransferErrorCode =
  | ErrorCode
  | 'INVALID_RECIPIENT'
  | 'SAME_CUSTOMER'
  | 'TRANSFER_LIMIT_EXCEEDED'
interface TransferResponse {
  transferred: number
  fromBalance: number
  toBalance: number
}

/**
 * Mỗi lần gọi tạo một kho dữ liệu riêng, nên mỗi createApp() độc lập.
 * `webhook` đọc raw body để kiểm chữ ký (R9), phải gắn trước express.json();
 * `api` là các route nhận JSON đã parse. Hai router dùng chung một kho.
 */
export function createLoyalty(): { webhook: express.Router; api: express.Router } {
  const router = express.Router()
  const webhook = express.Router()
  const orders = new Map<string, PartnerOrderWebhookResponse>()
  const store = new Map<string, LedgerEvent[]>()
  const eventsOf = (id: string): LedgerEvent[] => {
    let list = store.get(id)
    if (!list) {
      list = []
      store.set(id, list)
    }
    return list
  }
  const fail = (res: express.Response<ErrorResponse>, error: ErrorCode) =>
    res.status(400).json({ error })
  const failTransfer = (res: express.Response<{ error: TransferErrorCode }>, error: TransferErrorCode) =>
    res.status(400).json({ error })
  const bodyOf = (req: express.Request): Record<string, unknown> =>
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {}

  /** R3: hệ số theo hạng ngay trước giao dịch; response mang hạng sau giao dịch. */
  const applyEarn = (id: string, amount: number, t: number): EarnResponse => {
    const events = eventsOf(id)
    const earned = earnPoints(amount, snapshot(events, t).tier)
    events.push({ kind: 'earn', at: t, amount, points: earned })
    const after = snapshot(events, t)
    return { earned, balance: after.balance, tier: after.tier }
  }

  // R7: kiểm INVALID_AT trước, rồi INVALID_AMOUNT.
  router.post('/customers/:id/earn', (req, res: express.Response<EarnResponse | ErrorResponse>) => {
    const { amount, at } = bodyOf(req)
    const t = parseAt(at)
    if (t === null) return fail(res, 'INVALID_AT')
    if (!isValidAmount(amount)) return fail(res, 'INVALID_AMOUNT')
    return res.json(applyEarn(req.params.id, amount, t))
  })

  // R9–R11: chữ ký trước mọi kiểm tra khác; sau đó INVALID_ORDER → trùng order_id
  // → INVALID_AT → INVALID_AMOUNT. Secret đọc từ process.env lúc xử lý request.
  webhook.post(
    '/webhooks/partner-orders',
    express.raw({ type: () => true, limit: '1mb' }),
    (req, res: express.Response<PartnerOrderWebhookResponse | ErrorResponse>) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      const signature = req.get(PARTNER_SIGNATURE_HEADER)
      if (!isValidSignature(raw, signature, process.env.PARTNER_WEBHOOK_SECRET)) {
        return res.status(401).json({ error: 'INVALID_SIGNATURE' })
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(raw.toString('utf8'))
      } catch {
        return fail(res, 'INVALID_ORDER')
      }
      const body = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<
        Record<keyof PartnerOrderWebhookRequest, unknown>
      >
      const { order_id: orderId, customer_id: customerId } = body
      if (typeof orderId !== 'string' || orderId === '') return fail(res, 'INVALID_ORDER')
      if (typeof customerId !== 'string' || customerId === '') return fail(res, 'INVALID_ORDER')
      const first = orders.get(orderId)
      if (first) return res.json({ ...first, duplicate: true })
      const t = parseAt(body.paid_at)
      if (t === null) return fail(res, 'INVALID_AT')
      if (!isValidAmount(body.total_vnd)) return fail(res, 'INVALID_AMOUNT')
      const result: PartnerOrderWebhookResponse = {
        orderId,
        customerId,
        ...applyEarn(customerId, body.total_vnd, t),
        duplicate: false,
      }
      orders.set(orderId, result)
      return res.json(result)
    },
  )

  // R7 + R6: INVALID_AT → INVALID_POINTS → INSUFFICIENT_POINTS.
  router.post(
    '/customers/:id/redeem',
    (req, res: express.Response<RedeemResponse | ErrorResponse>) => {
      const { points, at } = bodyOf(req)
      const t = parseAt(at)
      if (t === null) return fail(res, 'INVALID_AT')
      if (!isValidPoints(points)) return fail(res, 'INVALID_POINTS')
      const events = eventsOf(req.params.id)
      if (snapshot(events, t).balance < points) return fail(res, 'INSUFFICIENT_POINTS')
      events.push({ kind: 'redeem', at: t, points })
      return res.json({ redeemed: points, balance: snapshot(events, t).balance })
    },
  )

  // R12: INVALID_AT → INVALID_POINTS → INVALID_RECIPIENT → SAME_CUSTOMER
  // → TRANSFER_LIMIT_EXCEEDED → INSUFFICIENT_POINTS.
  router.post(
    '/customers/:id/transfer',
    (req, res: express.Response<TransferResponse | { error: TransferErrorCode }>) => {
      const { to, points, at } = bodyOf(req)
      const t = parseAt(at)
      if (t === null) return failTransfer(res, 'INVALID_AT')
      if (!isValidPoints(points)) return failTransfer(res, 'INVALID_POINTS')
      if (typeof to !== 'string' || to === '') return failTransfer(res, 'INVALID_RECIPIENT')
      if (to === req.params.id) return failTransfer(res, 'SAME_CUSTOMER')
      const from = eventsOf(req.params.id)
      if (transferredOnDay(from, t) + points > DAILY_TRANSFER_LIMIT) {
        return failTransfer(res, 'TRANSFER_LIMIT_EXCEEDED')
      }
      const portions = planTransfer(from, t, points)
      if (!portions) return failTransfer(res, 'INSUFFICIENT_POINTS')
      const dest = eventsOf(to)
      from.push({ kind: 'transferOut', at: t, points })
      dest.push({ kind: 'transferIn', at: t, lots: portions })
      return res.json({
        transferred: points,
        fromBalance: snapshot(from, t).balance,
        toBalance: snapshot(dest, t).balance,
      })
    },
  )

  router.get(
    '/customers/:id/balance',
    (req, res: express.Response<BalanceResponse | ErrorResponse>) => {
      const t = parseAt(req.query.at)
      if (t === null) return fail(res, 'INVALID_AT')
      const { balance, tier } = snapshot(store.get(req.params.id) ?? [], t)
      return res.json({ points: balance, tier })
    },
  )

  return { webhook, api: router }
}
