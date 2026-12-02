import { createHmac } from 'node:crypto'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

const SECRET = 'secret-chi-dung-trong-test'
const URL = '/webhooks/partner-orders'
const order = {
  order_id: 'DH001',
  customer_id: 'kh1',
  total_vnd: 259000,
  paid_at: '2026-03-01T10:00:00+07:00',
}
type App = ReturnType<typeof createApp>

const sign = (raw: string, secret = SECRET) =>
  createHmac('sha256', secret).update(raw).digest('hex')
const send = (app: App, raw: string, signature?: string) => {
  const req = request(app).post(URL).set('Content-Type', 'application/json')
  if (signature !== undefined) req.set('X-Signature', signature)
  return req.send(raw)
}
const signed = (app: App, body: unknown) => {
  const raw = JSON.stringify(body)
  return send(app, raw, sign(raw))
}
const balance = (app: App, id: string, at: string) =>
  request(app).get(`/customers/${id}/balance`).query({ at })

describe('M2 – webhook đối tác', () => {
  let saved: string | undefined
  beforeEach(() => {
    saved = process.env.PARTNER_WEBHOOK_SECRET
    process.env.PARTNER_WEBHOOK_SECRET = SECRET
  })
  afterEach(() => {
    if (saved === undefined) Reflect.deleteProperty(process.env, 'PARTNER_WEBHOOK_SECRET')
    else process.env.PARTNER_WEBHOOK_SECRET = saved
  })

  it('R9, R10: đơn DH001 ký đúng → 200, cộng 25 điểm, SILVER, duplicate: false', async () => {
    const res = await signed(createApp(), order)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      orderId: 'DH001',
      customerId: 'kh1',
      earned: 25,
      balance: 25,
      tier: 'SILVER',
      duplicate: false,
    })
  })

  it('R11: gửi lại DH001 → đúng response lần đầu với duplicate: true, không cộng thêm', async () => {
    const app = createApp()
    await signed(app, order)
    const res = await signed(app, order)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      orderId: 'DH001',
      customerId: 'kh1',
      earned: 25,
      balance: 25,
      tier: 'SILVER',
      duplicate: true,
    })
    expect((await balance(app, 'kh1', '2026-03-02T10:00:00+07:00')).body.points).toBe(25)
  })

  it('R9: ký bằng secret khác → 401 INVALID_SIGNATURE, không cộng điểm', async () => {
    const app = createApp()
    const raw = JSON.stringify(order)
    const res = await send(app, raw, sign(raw, 'secret-khac'))
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
    expect((await balance(app, 'kh1', '2026-03-02T10:00:00+07:00')).body.points).toBe(0)
  })

  it('R9: không có header X-Signature → 401 INVALID_SIGNATURE', async () => {
    const res = await send(createApp(), JSON.stringify(order))
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
  })

  it('R9: ký trên raw body có dấu cách lạ (không phải JSON.stringify(req.body)) → 200', async () => {
    const raw =
      '{"order_id": "DH002",  "customer_id": "kh1", "total_vnd": 259000, "paid_at": "2026-03-01T10:00:00+07:00"}'
    const res = await send(createApp(), raw, sign(raw))
    expect(res.status).toBe(200)
    expect(res.body.orderId).toBe('DH002')
  })

  it('R9: chưa cấu hình PARTNER_WEBHOOK_SECRET → 401 INVALID_SIGNATURE dù chữ ký bất kỳ', async () => {
    Reflect.deleteProperty(process.env, 'PARTNER_WEBHOOK_SECRET')
    const raw = JSON.stringify(order)
    const res = await send(createApp(), raw, sign(raw))
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
  })

  it('R9: secret rỗng, hoặc chữ ký sai độ dài → 401 INVALID_SIGNATURE', async () => {
    const raw = JSON.stringify(order)
    process.env.PARTNER_WEBHOOK_SECRET = ''
    expect((await send(createApp(), raw, sign(raw, ''))).status).toBe(401)
    process.env.PARTNER_WEBHOOK_SECRET = SECRET
    expect((await send(createApp(), raw, 'abc')).status).toBe(401)
  })

  it('R9: secret đọc lúc xử lý request, đổi secret giữa chừng có hiệu lực ngay', async () => {
    const app = createApp()
    const raw = JSON.stringify(order)
    process.env.PARTNER_WEBHOOK_SECRET = 'secret-moi'
    expect((await send(app, raw, sign(raw))).status).toBe(401)
    expect((await send(app, raw, sign(raw, 'secret-moi'))).status).toBe(200)
  })

  it('R10: total_vnd: -5 → 400 INVALID_AMOUNT', async () => {
    const res = await signed(createApp(), { ...order, total_vnd: -5 })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AMOUNT' })
  })

  it('R10: thiếu order_id → 400 INVALID_ORDER', async () => {
    const { order_id: _omit, ...rest } = order
    const res = await signed(createApp(), rest)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_ORDER' })
  })

  it('R10: thiếu customer_id, hoặc body không phải object/JSON → 400 INVALID_ORDER', async () => {
    const { customer_id: _omit, ...rest } = order
    expect((await signed(createApp(), rest)).body).toEqual({ error: 'INVALID_ORDER' })
    expect((await signed(createApp(), [1, 2])).body).toEqual({ error: 'INVALID_ORDER' })
    const raw = '{không phải json'
    const res = await send(createApp(), raw, sign(raw))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_ORDER' })
  })

  it('R10: thứ tự INVALID_ORDER → INVALID_AT → INVALID_AMOUNT; at thiếu múi giờ → INVALID_AT', async () => {
    const app = createApp()
    const both = { ...order, paid_at: '2026-03-01T10:00:00', total_vnd: -5 }
    expect((await signed(app, both)).body).toEqual({ error: 'INVALID_AT' })
    expect((await signed(app, { ...both, order_id: '' })).body).toEqual({ error: 'INVALID_ORDER' })
  })

  it('R10: đơn lỗi không được ghi nhận, gửi lại bản đúng cùng order_id vẫn cộng điểm', async () => {
    const app = createApp()
    expect((await signed(app, { ...order, total_vnd: -5 })).status).toBe(400)
    const res = await signed(app, order)
    expect(res.body).toMatchObject({ earned: 25, duplicate: false })
  })

  it('R10, R3: webhook theo hạng ngay trước giao dịch (GOLD ×1,5, làm tròn xuống từng bước)', async () => {
    const app = createApp()
    await request(app)
      .post('/customers/kh2/earn')
      .send({ amount: 4_000_000, at: '2026-03-01T10:00:00+07:00' })
    const a = await signed(app, {
      order_id: 'DH003',
      customer_id: 'kh2',
      total_vnd: 1_000_000,
      paid_at: '2026-03-02T10:00:00+07:00',
    })
    expect(a.body).toMatchObject({ earned: 100, balance: 500, tier: 'GOLD' })
    const b = await signed(app, {
      order_id: 'DH004',
      customer_id: 'kh2',
      total_vnd: 195_000,
      paid_at: '2026-03-03T10:00:00+07:00',
    })
    expect(b.body).toMatchObject({ earned: 28, balance: 528, tier: 'GOLD' })
  })
})
