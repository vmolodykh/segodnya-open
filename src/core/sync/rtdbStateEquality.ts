/** RTDB has no empty container/null child nodes; array keys are stored as child keys. */
function canonicalNode(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, canonicalNode(child)] as const)
      .filter(([, child]) => child !== null);
    return entries.length ? `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${child}`).join(',')}}` : null;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Non-finite RTDB value');
  const result = JSON.stringify(value);
  if (result === undefined) throw new TypeError('Unsupported RTDB value');
  return result;
}

export function sameRtdbValue(left: unknown, right: unknown): boolean {
  return canonicalNode(left) === canonicalNode(right);
}
