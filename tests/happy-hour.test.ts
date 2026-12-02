import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

async function hoi(at: string) {
  return request(createApp()).get('/stats/happy-hour').query({ at })
}

describe('GET /stats/happy-hour', () => {
  it.each([
    ['2026-03-02T14:00:00+07:00', true], // thứ Hai 14:00 VN
    ['2026-03-02T16:00:00+07:00', false], // hết khung giờ
    ['2026-03-02T15:59:59+07:00', true], // giây cuối của khung giờ
    ['2026-03-02T13:59:59+07:00', false], // ngay trước khung giờ
    ['2026-03-07T14:30:00+07:00', false], // thứ Bảy
    ['2026-03-08T14:30:00+07:00', false], // Chủ nhật
    ['2026-03-02T07:30:00Z', true], // 14:30 VN, đổi từ UTC
    ['2026-03-06T08:00:00Z', true], // thứ Sáu 15:00 VN
  ])('at=%s → happyHour=%s', async (at, expected) => {
    const res = await hoi(at)
    expect(res.status).toBe(200)
    expect(res.body.happyHour).toBe(expected)
  })

  it('at không hợp lệ → 400 INVALID_AT', async () => {
    const res = await hoi('abc')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AT' })
  })

  it('thiếu at → 400 INVALID_AT', async () => {
    const res = await request(createApp()).get('/stats/happy-hour')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AT' })
  })
})
