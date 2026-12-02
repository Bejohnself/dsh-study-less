/**
 * The `/study-api` gate: only a loopback request addressed to a loopback host
 * may pass, and a POST must carry the panel's request marker.
 *
 * Requests go through `node:http` rather than `fetch` because the DOM layer
 * refuses to spoof the Host header, and a rebound DNS name is exactly that.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LibraryPaths } from '../src/core/paths.ts'
import { StudyService } from '../src/host/service.ts'
import { makeStudyRoutes } from '../src/host/routes.ts'

const root = await mkdtemp(join(tmpdir(), 'study-gate-'))
const routes = makeStudyRoutes(new StudyService(new LibraryPaths(root)))
const server = createServer((req, res) => {
  void routes[0]!.handler(req, res)
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as { port: number }).port

interface Reply {
  status: number
  body: string
}

function call(path: string, init: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: `/study-api${path}`,
        method: init.method ?? 'GET',
        headers: { host: init.host ?? `127.0.0.1:${port}`, ...init.headers },
      },
      res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', chunk => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })
}

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await rm(root, { recursive: true, force: true })
})

test('本机地址的请求被放行', async () => {
  const reply = await call('/library')
  assert.equal(reply.status, 200)
})

test('DNS rebinding 的 Host 被拒绝', async () => {
  const reply = await call('/library', {
    host: `evil.example:${port}`,
    headers: { origin: `http://evil.example:${port}` },
  })
  assert.equal(reply.status, 403)
})

test('非回环 Host 即使来自本机也被拒绝', async () => {
  const reply = await call('/library', { host: '192.168.1.10:3080' })
  assert.equal(reply.status, 403)
})

test('缺请求标记的 POST 被拒绝', async () => {
  const reply = await call('/nope', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(reply.status, 403)
})

test('旧客户端靠 Origin 通过门禁', async () => {
  const reply = await call('/nope', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
    body: '{}',
  })
  assert.equal(reply.status, 404)
})

test('旧客户端靠 Sec-Fetch-Site 通过门禁', async () => {
  const reply = await call('/nope', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: '{}',
  })
  assert.equal(reply.status, 404)
})

test('跨站 POST 无论有无标记都被拒绝', async () => {
  const reply = await call('/nope', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', origin: 'http://evil.example' },
    body: '{}',
  })
  assert.equal(reply.status, 403)
})

test('带请求标记的 POST 通过门禁', async () => {
  const reply = await call('/nope', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-study-request': '1' },
    body: '{}',
  })
  assert.equal(reply.status, 404)
})