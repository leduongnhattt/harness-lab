import express from 'express'
import { createLoyalty } from './loyalty/routes'
import { statsRouter } from './stats/happy-hour'

export function createApp(): express.Express {
  const app = express()
  const loyalty = createLoyalty()
  // Webhook cần raw body để kiểm chữ ký nên phải đứng trước express.json().
  app.use(loyalty.webhook)
  app.use(express.json())

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.use(loyalty.api)
  app.use(statsRouter)

  return app
}
