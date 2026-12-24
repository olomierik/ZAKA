export type Tile<T> = { item: T; x: number; y: number; w: number; h: number }

/** A squarified treemap: areas in proportion to `weight`, tiles kept as close to square as they can be. */
export function treemap<T>(items: T[], weight: (t: T) => number, width: number, height: number): Tile<T>[] {
  const list = items.map(item => ({ item, value: weight(item) })).filter(i => i.value > 0).sort((a, b) => b.value - a.value)
  const total = list.reduce((s, i) => s + i.value, 0)
  if (!total || width <= 0 || height <= 0) return []
  const scale = (width * height) / total
  const out: Tile<T>[] = []
  let x = 0, y = 0, w = width, h = height
  let row: { item: T; area: number }[] = []

  const worst = (r: { area: number }[], side: number) => {
    const sum = r.reduce((s, i) => s + i.area, 0)
    let max = 0
    for (const i of r) max = Math.max(max, (side * side * i.area) / (sum * sum), (sum * sum) / (side * side * i.area))
    return max
  }
  const lay = () => {
    const sum = row.reduce((s, i) => s + i.area, 0)
    const vertical = w >= h
    const thick = sum / (vertical ? h : w)
    let at = 0
    for (const i of row) {
      const len = i.area / thick
      out.push(vertical ? { item: i.item, x, y: y + at, w: thick, h: len } : { item: i.item, x: x + at, y, w: len, h: thick })
      at += len
    }
    if (vertical) { x += thick; w -= thick } else { y += thick; h -= thick }
    row = []
  }

  for (const { item, value } of list) {
    const next = { item, area: value * scale }
    const side = Math.min(w, h)
    if (row.length && worst([...row, next], side) > worst(row, side)) lay()
    row.push(next)
  }
  if (row.length) lay()
  return out
}
