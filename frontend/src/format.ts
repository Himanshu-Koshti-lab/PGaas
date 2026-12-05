export function ms(v: number): string {
  if (v >= 60_000) return `${v / 60_000} min`
  if (v >= 1000) return `${v / 1000} s`
  return `${v} ms`
}
