/**
 * Output discipline, copied from the thing that makes `cf` pleasant to script:
 * STDOUT carries the result and nothing else, STDERR carries everything a human
 * reads. A pipeline gets clean JSON; a person still gets the explanation.
 */
const isTty = () => process.stdout.isTTY === true;

export function result(data: unknown): void {
  if (data === undefined || data === null) return;
  process.stdout.write(JSON.stringify(data, null, isTty() ? 2 : 0) + "\n");
}

export function note(msg: string): void {
  process.stderr.write(msg + "\n");
}

export function fail(msg: string, code = 1): never {
  process.stderr.write(msg + "\n");
  process.exit(code);
}
