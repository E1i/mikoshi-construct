import { Buffer } from 'node:buffer'
import process from 'node:process'

export const STAMP_ENV = 'BUS_LOG_STAMP'
export const AGENT_ENV_FLAG = '--agent-env'

const LEFT_BARE_BY_URI_ENCODING = /[!'()*~]/g

function encodedForAnyShellQuoting(value: string): string {
  return encodeURIComponent(value).replace(LEFT_BARE_BY_URI_ENCODING, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function agentEnvStamp(names: readonly string[], env: NodeJS.ProcessEnv): string[] {
  return names.flatMap((name) => {
    const value = env[name]
    return value === undefined || value === '' ? [] : [`${AGENT_ENV_FLAG}.${name}.${encodedForAnyShellQuoting(value)}`]
  })
}

export class LineStamper {
  private atLineStart = true

  constructor(private readonly clock: () => Date) {}

  stamp(chunk: string): string {
    if (chunk === '')
      return ''
    const prefix = this.atLineStart ? this.mark() : ''
    this.atLineStart = chunk.endsWith('\n')
    const body = this.atLineStart ? chunk.slice(0, -1) : chunk
    return `${prefix}${body.replaceAll('\n', `\n${this.mark()}`)}${this.atLineStart ? '\n' : ''}`
  }

  private mark(): string {
    return `${this.clock().toISOString()} `
  }
}

function isText(encoding: unknown): boolean {
  return typeof encoding !== 'string' || encoding === 'utf8' || encoding === 'utf-8'
}

export function stampStream(stream: NodeJS.WritableStream, stamper: LineStamper): void {
  const write = stream.write.bind(stream) as (...args: unknown[]) => boolean
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (!isText(rest[0]))
      return write(chunk, ...rest)
    if (typeof chunk === 'string')
      return write(stamper.stamp(chunk), ...rest)
    if (chunk instanceof Uint8Array)
      return write(stamper.stamp(Buffer.from(chunk).toString('utf8')), ...rest)
    return write(chunk, ...rest)
  }) as typeof stream.write
}

export function stampLogOutput(env: NodeJS.ProcessEnv, clock: () => Date): void {
  if (env[STAMP_ENV] !== '1')
    return
  delete env[STAMP_ENV]
  stampStream(process.stdout, new LineStamper(clock))
  stampStream(process.stderr, new LineStamper(clock))
}
