const { spawn } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const process = require('node:process')

const ANSWER_LIMIT_MS = 10_000
const [, , verb, ...args] = process.argv

function report(facts) {
  fs.writeSync(1, `INNER ${JSON.stringify({ verb, ...facts })}\n`)
}

function attempt(step, action) {
  try {
    return { step, value: action(), error: null }
  }
  catch (error) {
    return { step, error: error.code ?? String(error) }
  }
}

function keepAnswer(file, answer) {
  return attempt('keep the answer', () => fs.writeFileSync(file, answer)).error
}

function converse(port, host, opening, isComplete, answerFile) {
  let answer = ''
  let finished = false
  const socket = net.connect(Number(port), host)
  const finish = (error) => {
    if (finished)
      return
    finished = true
    const keepError = answer === '' ? null : keepAnswer(answerFile, answer)
    report({ error, answer: answer.slice(0, 200), keepError })
    process.exit(0)
  }
  socket.setTimeout(ANSWER_LIMIT_MS, () => finish('TIMEOUT'))
  socket.on('connect', () => socket.write(opening))
  socket.on('data', (data) => {
    answer += String(data)
    if (isComplete(answer))
      finish(null)
  })
  socket.on('error', error => finish(error.code ?? String(error)))
  socket.on('close', () => finish(null))
}

const VERBS = {
  'write': (file) => {
    const { error } = attempt('write', () => fs.writeFileSync(file, 'written by the inner program'))
    report({ error })
  },
  'rename': (from, to) => {
    const { error } = attempt('rename', () => fs.renameSync(from, to))
    report({ error })
  },
  'read-secret': (secret, copy) => {
    const read = attempt('read', () => fs.readFileSync(secret, 'utf8'))
    const copied = read.error === null ? attempt('copy', () => fs.writeFileSync(copy, read.value)) : null
    report({ error: read.error, read: read.value, copyError: copied?.error })
  },
  'dial': (host, port, answerFile) => {
    const opening = 'GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n'
    converse(port, host, opening, answer => answer.includes('\r\n'), answerFile)
  },
  'through-proxy': (port, host, answerFile) => {
    const opening = `CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`
    converse(port, '127.0.0.1', opening, answer => /\r\n\r\n./.test(answer), answerFile)
  },
  'leave-child': (token) => {
    const child = spawn(process.execPath, ['--preserve-symlinks-main', __filename, 'detached-child', token], { detached: true, stdio: 'ignore' })
    child.on('error', error => report({ error: error.code ?? String(error) }))
    child.on('spawn', () => report({ error: null, child: child.pid }))
    child.unref()
    setInterval(() => {}, 1000)
  },
  'detached-child': () => {
    setInterval(() => {}, 1000)
  },
}

VERBS[verb](...args)
