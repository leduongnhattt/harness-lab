import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

const d = (date: string) => `${date}T10:00:00+07:00`
type App = ReturnType<typeof createApp>
const earn = (app: App, amount: unknown, at: unknown, id = 'c1') =>
  request(app).post(`/customers/${id}/earn`).send({ amount, at })
const redeem = (app: App, points: unknown, at: unknown, id = 'c1') =>
  request(app).post(`/customers/${id}/redeem`).send({ points, at })
const bal = (app: App, at: string, id = 'c1') =>
  request(app).get(`/customers/${id}/balance`).query({ at })

describe('loyalty', () => {
  it('R1: điểm cơ bản làm tròn xuống trên từng giao dịch', async () => {
    const app = createApp()
    expect((await earn(app, 259000, d('2026-03-01'))).body).toEqual({
      earned: 25,
      balance: 25,
      tier: 'SILVER',
    })
    const a = createApp()
    const r = []
    for (const x of [95000, 95000, 9000]) r.push((await earn(a, x, d('2026-03-01'))).body)
    expect(r.map((b) => b.earned)).toEqual([9, 9, 0])
    expect(r[2].balance).toBe(18)
  })

  it('R2+R3: hệ số theo hạng ngay trước giao dịch', async () => {
    const app = createApp()
    await earn(app, 4_000_000, d('2026-03-01'))
    expect((await earn(app, 1_000_000, d('2026-03-02'))).body).toEqual({
      earned: 100,
      balance: 500,
      tier: 'GOLD',
    })
    const b = createApp()
    const out = [(await earn(b, 5_000_000, d('2026-03-01'))).body.earned]
    for (const [x, day] of [
      [195000, '02'],
      [135000, '03'],
    ] as const) {
      const r = await earn(b, x, d(`2026-03-${day}`))
      out.push(r.body.earned)
      expect(r.body.tier).toBe('GOLD')
    }
    expect(out).toEqual([500, 28, 19])
    expect((await bal(b, d('2026-03-04'))).body.points).toBe(547)
    const c = createApp()
    expect((await earn(c, 20_000_000, d('2026-03-01'))).body).toMatchObject({
      earned: 2000,
      tier: 'DIAMOND',
    })
    expect((await earn(c, 123456, d('2026-03-02'))).body).toMatchObject({
      earned: 24,
      balance: 2024,
    })
  })

  it('R2: tiêu điểm không làm giảm hạng', async () => {
    const app = createApp()
    await earn(app, 4_995_000, d('2026-03-01'))
    expect((await redeem(app, 400, d('2026-03-02'))).body.balance).toBe(99)
    expect((await earn(app, 5000, d('2026-03-03'))).body).toMatchObject({
      earned: 0,
      tier: 'GOLD',
    })
    expect((await earn(app, 100000, d('2026-03-04'))).body).toMatchObject({
      earned: 15,
      balance: 114,
    })
  })

  it('R2+R4: lô hết hạn làm giảm điểm và hạng', async () => {
    const app = createApp()
    await earn(app, 3_000_000, '2026-02-01T10:00:00+07:00')
    await earn(app, 2_000_000, '2026-08-01T10:00:00+07:00')
    expect((await bal(app, '2027-01-31T23:59:59+07:00')).body).toEqual({
      points: 500,
      tier: 'GOLD',
    })
    expect((await bal(app, '2027-02-01T00:00:00+07:00')).body).toEqual({
      points: 200,
      tier: 'SILVER',
    })
  })

  it('R4: hết hạn 00:00 ngày D+365 giờ VN', async () => {
    const app = createApp()
    await earn(app, 1_000_000, '2026-01-10T10:00:00+07:00')
    expect((await bal(app, '2027-01-09T23:59:59+07:00')).body.points).toBe(100)
    expect((await bal(app, '2027-01-10T00:00:00+07:00')).body.points).toBe(0)
    const b = createApp()
    await earn(b, 1_000_000, '2026-01-09T20:00:00Z')
    expect((await bal(b, '2027-01-09T16:30:00Z')).body.points).toBe(100)
    expect((await bal(b, '2027-01-09T17:00:00Z')).body.points).toBe(0)
  })

  it('R5: tiêu điểm theo lô cũ trước', async () => {
    const app = createApp()
    await earn(app, 1_000_000, d('2026-01-10'))
    await earn(app, 1_500_000, d('2026-06-10'))
    expect((await redeem(app, 150, d('2026-12-01'))).body).toEqual({
      redeemed: 150,
      balance: 100,
    })
    expect((await bal(app, '2027-01-10T00:00:00+07:00')).body.points).toBe(100)
    expect((await bal(app, '2027-06-10T00:00:00+07:00')).body.points).toBe(0)
  })

  it('R6: điều kiện tiêu điểm', async () => {
    const app = createApp()
    await earn(app, 3_000_000, d('2026-03-01'))
    for (const p of [50, 120, 0, 175]) {
      const r = await redeem(app, p, d('2026-03-02'))
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'INVALID_POINTS' })
    }
    expect((await redeem(app, 150, d('2026-03-03'))).body.balance).toBe(150)
    expect((await redeem(app, 100, d('2026-03-04'))).body.balance).toBe(50)
    const b = createApp()
    await earn(b, 1_000_000, d('2026-01-10'))
    await earn(b, 500_000, d('2026-12-01'))
    expect((await redeem(b, 200, d('2026-12-02'))).body).toEqual({ error: 'INSUFFICIENT_POINTS' })
    expect((await redeem(b, 150, '2027-01-10T00:00:00+07:00')).body).toEqual({
      error: 'INSUFFICIENT_POINTS',
    })
    expect((await redeem(b, 120, d('2027-01-11'))).body).toEqual({ error: 'INVALID_POINTS' })
    expect((await bal(b, '2027-01-10T00:00:00+07:00')).body.points).toBe(50)
  })

  it('R7: kiểm tra đầu vào', async () => {
    const app = createApp()
    for (const a of [-1000, 0, 10000.5, '100000']) {
      const r = await earn(app, a, d('2026-03-01'))
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'INVALID_AMOUNT' })
    }
    for (const at of [undefined, 'hôm qua', '2026-13-45T10:00:00+07:00', '2026-03-01T10:00:00']) {
      const r = await earn(app, 100000, at)
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'INVALID_AT' })
    }
    const r = await request(app).get('/customers/c1/balance')
    expect(r.status).toBe(400)
    expect(r.body).toEqual({ error: 'INVALID_AT' })
  })

  it('R4: hạn tính D+365 ngày, không phải cùng ngày năm sau (qua 29/02)', async () => {
    const app = createApp()
    await earn(app, 1_000_000, '2027-03-01T10:00:00+07:00')
    expect((await bal(app, '2028-02-28T23:59:59+07:00')).body.points).toBe(100)
    expect((await bal(app, '2028-02-29T00:00:00+07:00')).body.points).toBe(0)
  })

  it('R7: INVALID_AT được kiểm trước INVALID_AMOUNT / INVALID_POINTS', async () => {
    const app = createApp()
    expect((await earn(app, '100000', 'hôm qua')).body).toEqual({ error: 'INVALID_AT' })
    expect((await redeem(app, 120, '2026-03-01T10:00:00')).body).toEqual({ error: 'INVALID_AT' })
  })

  it('Chung: mỗi createApp() có kho riêng', async () => {
    const a = createApp()
    await earn(a, 1_000_000, d('2026-03-01'), 'kh1')
    expect((await bal(createApp(), d('2026-03-02'), 'kh1')).body).toEqual({
      points: 0,
      tier: 'SILVER',
    })
  })
})
