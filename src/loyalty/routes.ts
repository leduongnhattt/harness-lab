import express from 'express'
import type {
  BalanceResponse,
  EarnResponse,
  ErrorCode,
  ErrorResponse,
  RedeemResponse,
} from '../../contracts/api'
import {
  type LedgerEvent,
  earnPoints,
  isValidAmount,
  isValidPoints,
  parseAt,
  snapshot,
} from './ledger'

/** Mỗi lần gọi tạo một kho dữ liệu riêng, nên mỗi createApp() độc lập. */
export function loyaltyRouter(): express.Router {
  const router = express.Router()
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
  const bodyOf = (req: express.Request): Record<string, unknown> =>
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {}

  // R7: kiểm INVALID_AT trước, rồi INVALID_AMOUNT.
  router.post('/customers/:id/earn', (req, res: express.Response<EarnResponse | ErrorResponse>) => {
    const { amount, at } = bodyOf(req)
    const t = parseAt(at)
    if (t === null) return fail(res, 'INVALID_AT')
    if (!isValidAmount(amount)) return fail(res, 'INVALID_AMOUNT')
    const events = eventsOf(req.params.id)
    const earned = earnPoints(amount, snapshot(events, t).tier)
    events.push({ kind: 'earn', at: t, amount, points: earned })
    const after = snapshot(events, t)
    return res.json({ earned, balance: after.balance, tier: after.tier })
  })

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

  router.get(
    '/customers/:id/balance',
    (req, res: express.Response<BalanceResponse | ErrorResponse>) => {
      const t = parseAt(req.query.at)
      if (t === null) return fail(res, 'INVALID_AT')
      const { balance, tier } = snapshot(store.get(req.params.id) ?? [], t)
      return res.json({ points: balance, tier })
    },
  )

  return router
}
