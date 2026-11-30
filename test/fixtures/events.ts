type ConsoleSpy = { mock: { calls: unknown[][] } };

const isEvent = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && typeof (value as { event?: unknown }).event === 'string';

export const loggedEvents = (spy: ConsoleSpy): Record<string, unknown>[] =>
  spy.mock.calls.flatMap(([entry]) => (isEvent(entry) ? [entry] : []));

const textOf = (arg: unknown): string =>
  typeof arg === 'string' ? arg : arg instanceof Error ? `${arg.name}: ${arg.message}` : (JSON.stringify(arg) ?? String(arg));

export const loggedText = (spies: ConsoleSpy[]): string =>
  spies
    .flatMap((spy) => spy.mock.calls.map((args) => args.map((arg) => textOf(arg)).join(' ')))
    .join('\n');
