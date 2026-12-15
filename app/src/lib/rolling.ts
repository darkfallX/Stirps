// Character slots for rolling digits. Pure (tested with Node).
// Slots are keyed from the RIGHT, so "$9.99" to "$10.01" keeps the cents
// columns in place and only adds a column on the left.

export type Slot = { key: string; kind: 'digit'; digit: number } | { key: string; kind: 'static'; char: string }

export function digitSlots(value: string): Slot[] {
  const chars = [...value]
  return chars.map((c, i) => {
    const key = `s${chars.length - 1 - i}`
    return /[0-9]/.test(c) ? { key, kind: 'digit', digit: Number(c) } : { key, kind: 'static', char: c }
  })
}

/** translateY that shows `digit` in a column of 0 to 9 stacked rows of `lineHeight`. */
export const digitOffset = (digit: number, lineHeight: number) => -digit * lineHeight
