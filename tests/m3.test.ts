import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

// Ngày không ghi giờ hiểu là 10:00:00+07:00 của ngày đó.
const d = (date: string) => `${date}T10:00:00+07:00`
type App = ReturnType<typeof createApp>
const earn = (app: App, id: string, amount: number, at: string) =>
  request(app).post(`/customers/${id}/earn`).send({ amount, at })
const redeem = (app: App, id: string, points: number, at: string) =>
  request(app).post(`/customers/${id}/redeem`).send({ points, at })
const transfer = (app: App, from: string, body: Record<string, unknown>) =>
  request(app).post(`/customers/${from}/transfer`).send(body)
const bal = (app: App, id: string, at: string) =>
  request(app).get(`/customers/${id}/balance`).query({ at })

describe('M3 – chuyển điểm', () => {
  it('R12: A earn 1.000.000, chuyển B 100 → { transferred: 100, fromBalance: 0, toBalance: 100 }', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, d('2026-03-01'))
    const res = await transfer(app, 'A', { to: 'B', points: 100, at: d('2026-03-02') })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ transferred: 100, fromBalance: 0, toBalance: 100 })
  })

  it('R13: điểm chuyển giữ nguyên hạn gốc của lô', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, '2026-01-10T10:00:00+07:00')
    await transfer(app, 'A', { to: 'B', points: 100, at: d('2026-12-01') })
    expect((await bal(app, 'B', '2027-01-09T23:59:59+07:00')).body.points).toBe(100)
    expect((await bal(app, 'B', '2027-01-10T00:00:00+07:00')).body.points).toBe(0)
  })

  it('R13: chuyển 150 từ hai lô → lấy 100 lô cũ + 50 lô mới, người nhận giữ hai hạn', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, d('2026-01-10'))
    await earn(app, 'A', 1_000_000, d('2026-06-10'))
    const res = await transfer(app, 'A', { to: 'B', points: 150, at: d('2026-12-01') })
    expect(res.body).toEqual({ transferred: 150, fromBalance: 50, toBalance: 150 })
    const later = '2027-01-10T00:00:00+07:00'
    expect((await bal(app, 'B', later)).body.points).toBe(50)
    expect((await bal(app, 'A', later)).body.points).toBe(50)
  })

  it('R14: người nhận tiêu lô hết hạn sớm nhất trước, dù nhận sau lô của mình', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, d('2026-01-10'))
    await earn(app, 'B', 1_000_000, d('2026-11-01'))
    await transfer(app, 'A', { to: 'B', points: 100, at: d('2026-12-01') })
    await redeem(app, 'B', 100, d('2026-12-02'))
    expect((await bal(app, 'B', '2027-01-10T00:00:00+07:00')).body.points).toBe(100)
  })

  it('R15: chuyển điểm không đổi chi tiêu của hai bên, người nhận không được nhân hệ số', async () => {
    const app = createApp()
    await earn(app, 'A', 5_000_000, d('2026-03-01'))
    await transfer(app, 'A', { to: 'B', points: 500, at: d('2026-03-02') })
    const bBefore = await earn(app, 'B', 100_000, d('2026-03-03'))
    expect((await bal(app, 'A', d('2026-03-03'))).body).toEqual({ points: 0, tier: 'GOLD' })
    expect(bBefore.body).toEqual({ earned: 10, balance: 510, tier: 'SILVER' })
  })

  it('R16: tối đa 1.000 điểm mỗi ngày giờ VN, sang ngày mới thì tính lại', async () => {
    const app = createApp()
    await earn(app, 'A', 20_000_000, d('2026-03-01'))
    const t1 = await transfer(app, 'A', {
      to: 'B',
      points: 600,
      at: '2026-03-02T09:00:00+07:00',
    })
    expect(t1.status).toBe(200)
    const t2 = await transfer(app, 'A', {
      to: 'C',
      points: 450,
      at: '2026-03-02T20:00:00+07:00',
    })
    expect(t2.status).toBe(400)
    expect(t2.body).toEqual({ error: 'TRANSFER_LIMIT_EXCEEDED' })
    const t3 = await transfer(app, 'A', {
      to: 'C',
      points: 400,
      at: '2026-03-02T23:59:59+07:00',
    })
    expect(t3.status).toBe(200)
    expect(t3.body.fromBalance).toBe(1000)
    const t4 = await transfer(app, 'A', {
      to: 'C',
      points: 100,
      at: '2026-03-02T17:00:00Z',
    })
    expect(t4.status).toBe(200)
    expect(t4.body.fromBalance).toBe(900)
  })

  it('R12: thứ tự lỗi SAME_CUSTOMER, INVALID_RECIPIENT, INVALID_POINTS, INSUFFICIENT_POINTS; không đổi gì', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, d('2026-03-01'))
    const at = d('2026-03-02')
    const cases: [Record<string, unknown>, string][] = [
      [{ to: 'A', points: 100, at }, 'SAME_CUSTOMER'],
      [{ to: '', points: 100, at }, 'INVALID_RECIPIENT'],
      [{ to: 'B', points: 120, at }, 'INVALID_POINTS'],
      [{ to: 'B', points: 200, at }, 'INSUFFICIENT_POINTS'],
    ]
    for (const [body, error] of cases) {
      const res = await transfer(app, 'A', body)
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error })
    }
    expect((await bal(app, 'A', at)).body.points).toBe(100)
    expect((await bal(app, 'B', at)).body.points).toBe(0)
  })

  it('R12, R4: chỉ tính điểm còn hạn → 400 INSUFFICIENT_POINTS (còn 50 điểm)', async () => {
    const app = createApp()
    await earn(app, 'A', 1_000_000, d('2026-01-10'))
    await earn(app, 'A', 500_000, d('2026-12-01'))
    const res = await transfer(app, 'A', {
      to: 'B',
      points: 100,
      at: '2027-01-10T00:00:00+07:00',
    })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INSUFFICIENT_POINTS' })
  })

  it('R12: thứ tự kiểm INVALID_AT → INVALID_POINTS → INVALID_RECIPIENT; thiếu to là INVALID_RECIPIENT', async () => {
    const app = createApp()
    const at = d('2026-03-02')
    const bad = async (body: Record<string, unknown>, error: string) => {
      const res = await transfer(app, 'A', body)
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error })
    }
    await bad({ to: 'B', points: 120 }, 'INVALID_AT')
    await bad({ to: 'B', points: 120, at: '2026-03-02T10:00:00' }, 'INVALID_AT')
    await bad({ to: '', points: 120, at }, 'INVALID_POINTS')
    await bad({ points: 100, at }, 'INVALID_RECIPIENT')
    await bad({ to: 5, points: 100, at }, 'INVALID_RECIPIENT')
  })

  it('R16: lỗi hạn mức được kiểm trước INSUFFICIENT_POINTS và không ghi nhận gì', async () => {
    const app = createApp()
    await earn(app, 'A', 5_000_000, d('2026-03-01')) // 500 điểm
    const at = d('2026-03-02')
    const res = await transfer(app, 'A', { to: 'B', points: 1050, at })
    expect(res.body).toEqual({ error: 'TRANSFER_LIMIT_EXCEEDED' })
    expect((await bal(app, 'A', at)).body.points).toBe(500)
  })
})
