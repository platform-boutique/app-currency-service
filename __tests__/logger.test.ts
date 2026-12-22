import { context, INVALID_SPAN_CONTEXT, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { createLogger, levelFromEnv, severityOf } from '../src/logger';
import { fatalLine, warningLine } from '../src/fatal';
import { MAX_STACK_CHARS } from '../src/stack';

class DeprecationWarning extends Error {
  name = 'DeprecationWarning';
}

function capture(opts: Parameters<typeof createLogger>[2] = {}) {
  const lines: string[] = [];
  const logger = createLogger(
    'currency-service',
    { write: (l: string) => void lines.push(l) },
    {
      version: '1.2.3',
      now: () => new Date('2026-11-13T10:00:00.123Z'),
      ...opts,
    },
  );
  return { logger, parsed: () => lines.map((l) => JSON.parse(l)) };
}

describe('log shape', () => {
  it('golden line outside a span: no trace ids', () => {
    const { logger, parsed } = capture();
    logger.warn({ from: 'USD' }, 'Conversion failed');
    expect(parsed()).toEqual([
      {
        severity: 'warning',
        timestamp: '2026-11-13T10:00:00.123Z',
        service: 'currency-service',
        version: '1.2.3',
        from: 'USD',
        message: 'Conversion failed',
      },
    ]);
  });

  it.each([
    ['debug', 'debug'],
    ['info', 'info'],
    ['warn', 'warning'],
    ['error', 'error'],
    ['fatal', 'error'],
    ['trace', 'debug'],
  ])('pino %s -> severity %s', (label, want) => {
    expect(severityOf(label)).toBe(want);
  });

  it('an Error becomes one string, its stack a string inside the same object', () => {
    const { logger, parsed } = capture();
    logger.error({ error: new TypeError('boom') }, 'failed');
    logger.error(new RangeError('bare'), 'failed too');
    const [a, b] = parsed();
    expect(a.error).toBe('TypeError: boom');
    expect(a.stack).toMatch(/^TypeError: boom\n\s+at /);
    expect(b.error).toBe('RangeError: bare');
    expect(b.stack).toMatch(/^RangeError: bare\n\s+at /);
  });

  it('an expected failure (a string) has no stack', () => {
    const { logger, parsed } = capture();
    logger.warn({ error: 'unsupported currency' }, 'Conversion failed');
    expect(parsed()[0]).not.toHaveProperty('stack');
  });

  it('a stack is bounded', () => {
    const error = new Error('deep');
    error.stack = `Error: deep\n${'    at f (file.ts:1:1)\n'.repeat(2000)}`;
    const { logger, parsed } = capture();
    logger.error({ error }, 'failed');
    expect(parsed()[0].stack.length).toBe(MAX_STACK_CHARS);
  });

  it.each([
    [undefined, 'info'],
    ['', 'info'],
    ['debug', 'debug'],
    [' WARNING ', 'warn'],
    ['warn', 'warn'],
    ['error', 'error'],
    ['verbose', 'info'],
  ])('LOG_LEVEL %j -> %s', (raw, want) => {
    expect(levelFromEnv(raw === undefined ? {} : { LOG_LEVEL: raw })).toBe(want);
  });

  it('LOG_LEVEL filters', () => {
    const { logger, parsed } = capture({ level: 'warn' });
    logger.info('hidden');
    logger.warn('shown');
    expect(parsed().map((l) => l.message)).toEqual(['shown']);
  });
});

describe('trace correlation', () => {
  const cm = new AsyncLocalStorageContextManager().enable();
  beforeAll(() => context.setGlobalContextManager(cm));
  afterAll(() => context.disable());

  it('trace_id and span_id inside a span (also after an await), absent outside', async () => {
    const tracer = new BasicTracerProvider().getTracer('t');
    const { logger, parsed } = capture();
    logger.info('before');
    await tracer.startActiveSpan('work', async (span) => {
      logger.info('inside');
      await new Promise((r) => setTimeout(r, 1));
      logger.info('after await');
      const ctx = span.spanContext();
      expect(parsed()[1]).toMatchObject({ trace_id: ctx.traceId, span_id: ctx.spanId });
      expect(parsed()[2]).toMatchObject({ trace_id: ctx.traceId, span_id: ctx.spanId });
      expect(ctx.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(ctx.spanId).toMatch(/^[0-9a-f]{16}$/);
      span.end();
    });
    logger.info('outside');
    const lines = parsed();
    expect(lines[0]).not.toHaveProperty('trace_id');
    expect(lines[3]).not.toHaveProperty('trace_id');
    expect(lines[3]).not.toHaveProperty('span_id');
  });

  it('a non-recording invalid span writes no ids', () => {
    const { logger, parsed } = capture();
    context.with(trace.setSpan(context.active(), trace.wrapSpanContext(INVALID_SPAN_CONTEXT)), () =>
      logger.info('x'),
    );
    expect(parsed()[0]).not.toHaveProperty('trace_id');
  });
});

describe('fatal line', () => {
  it('is one JSON object in the shared shape', () => {
    const line = fatalLine(
      new Error('bad port'),
      'uncaught exception',
      {},
      new Date('2026-11-13T10:00:00.000Z'),
    );
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toEqual({
      timestamp: '2026-11-13T10:00:00.000Z',
      severity: 'error',
      message: 'uncaught exception',
      service: 'currency-service',
      version: 'dev',
      error: 'Error: bad port',
      stack: expect.stringMatching(/^Error: bad port\n\s+at /),
    });
  });

  it('keeps a multi-line message and the stack inside one line', () => {
    const fatal = fatalLine(new Error('boom\nsecond line'), 'uncaught exception', {});
    expect(fatal.trimEnd()).not.toContain('\n');
    expect(JSON.parse(fatal)).toMatchObject({
      severity: 'error',
      error: 'Error: boom\nsecond line',
      stack: expect.stringContaining('    at '),
    });
  });

  it('a value that is not an Error has no stack', () => {
    const line = JSON.parse(fatalLine('just text', 'unhandled rejection', {}));
    expect(line.error).toBe('just text');
    expect(line).not.toHaveProperty('stack');
  });

  it('a process warning is one JSON line with severity warning and no stack', () => {
    const line = warningLine(new DeprecationWarning('old thing'), {});
    expect(line.trimEnd()).not.toContain('\n');
    const parsed = JSON.parse(line);
    expect(parsed).toMatchObject({
      severity: 'warning',
      message: 'process warning',
      service: 'currency-service',
      error: 'DeprecationWarning: old thing',
    });
    expect(parsed).not.toHaveProperty('stack');
  });
});
