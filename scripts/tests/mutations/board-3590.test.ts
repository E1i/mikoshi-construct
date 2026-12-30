/* eslint-disable test/prefer-lowercase-title -- card #3590 asks each title to be the id of its mutation */
import type { CardDropPort } from '../../../src/commands/board/server.js'
import { Buffer } from 'node:buffer'
import { EventEmitter } from 'node:events'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { BEARER, DROP_PATH, NO_SHELL, terminalHandler } from '../../../src/commands/board/server.js'

const TOKEN = 'secret'
const CARD = 7
const FIRST_CARD = 1
const REASON = 'not needed'
const LARGEST_DROP_BODY = 16_384

interface OpenDrop {
  request: EventEmitter
  drop: ReturnType<typeof vi.fn<CardDropPort['drop']>>
  answered: () => Promise<{ status: number, body: unknown }>
}

function openDrop(): OpenDrop {
  const drop = vi.fn<CardDropPort['drop']>(async () => ({ status: 'dropped', request: 1 }))
  const handler = terminalHandler(TOKEN, NO_SHELL, () => false, { version: '1.0.0', stop: () => {} }, undefined, undefined, { drop })
  const request = Object.assign(new EventEmitter(), { method: 'POST', url: DROP_PATH, headers: { authorization: `${BEARER}${TOKEN}` }, socket: { localPort: 4242 }, resume: () => {} })
  const writeHead = vi.fn()
  const end = vi.fn()
  const handled = handler(request as unknown as Parameters<typeof handler>[0], { writeHead, end } as unknown as Parameters<typeof handler>[1])
  return {
    request,
    drop,
    answered: async () => {
      await handled
      return { status: writeHead.mock.calls[0]![0] as number, body: JSON.parse(end.mock.calls[0]![0] as string) }
    },
  }
}

async function dropOf(body: string): Promise<{ status: number, asked: unknown[][] }> {
  const { request, drop, answered } = openDrop()
  request.emit('data', Buffer.from(body))
  request.emit('end')
  const { status } = await answered()
  return { status, asked: drop.mock.calls }
}

function dropBody(card: number, reason: string, bytes = 0): string {
  return JSON.stringify({ card, reason }).padEnd(bytes, ' ')
}

class CountedChunk extends Uint8Array {}

function sendCountedChunk(request: EventEmitter): void {
  request.emit('data', new CountedChunk(LARGEST_DROP_BODY))
}

function countedChunksKept(): number {
  return queryObjects(CountedChunk, { format: 'count' })
}

it('Md0cd3e3767ae4e2458d9bc8d6bda2f68d2081f9e8aa9dbee8bd3e977207ddb82', async () => {
  const { request, answered } = openDrop()
  sendCountedChunk(request)
  expect(countedChunksKept()).toBe(1)
  sendCountedChunk(request)
  expect(countedChunksKept()).toBe(1)
  request.emit('end')
  expect(await answered()).toMatchObject({ status: 400 })
})

it('Mb389aa69a26fad9d49cd222454a902bbfad5593190c1bb83f1e1c00da7ea58e6', async () => {
  const body = dropBody(CARD, REASON, LARGEST_DROP_BODY)
  expect(Buffer.byteLength(body)).toBe(LARGEST_DROP_BODY)
  expect(await dropOf(body)).toEqual({ status: 200, asked: [[null, CARD, REASON]] })
})

it('Mdc828388385d587df8860ea9f98acce8e528744ef42cc624675e4782159ee7e6', async () => {
  const { request, drop, answered } = openDrop()
  request.emit('data', Buffer.from(dropBody(CARD, REASON)))
  request.emit('data', Buffer.alloc(LARGEST_DROP_BODY, ' '))
  request.emit('end')
  expect(await answered()).toMatchObject({ status: 400, body: { refused: 'body' } })
  expect(drop).not.toHaveBeenCalled()
})

it('M1eb880e654cf52b5b6221e97535190efb16cfda7886d512a1cc617bf381fc21f', async () => {
  const { request, answered } = openDrop()
  request.emit('error', new Error('the client went away'))
  expect(await answered()).toEqual({ status: 500, body: { drop: 'failed', reason: 'the client went away' } })
})

it('M8fcd17f8dfb68531d7de649dee26a49d2acfe25bd595c961006cfb753545cc2b', async () => {
  expect(await dropOf(dropBody(CARD, `  ${REASON}\n`))).toEqual({ status: 200, asked: [[null, CARD, REASON]] })
})

it('Mf52a92327025a6513a40416047ba20faab0502025be33e72a5ec99277e36da86', async () => {
  expect(await dropOf(dropBody(FIRST_CARD, REASON))).toEqual({ status: 200, asked: [[null, FIRST_CARD, REASON]] })
})
