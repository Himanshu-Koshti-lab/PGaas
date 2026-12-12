export function ms(v: number): string {
  if (v >= 60_000) return `${v / 60_000} min`
  if (v >= 1000) return `${v / 1000} s`
  return `${v} ms`
}

export function bytes(n: number): string {
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`
}
