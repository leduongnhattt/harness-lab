import express from 'express'
import { loyaltyRouter } from './loyalty/routes'

export function createApp(): express.Express {
  const app = express()
  app.use(express.json())

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.use(loyaltyRouter())

  return app
}
