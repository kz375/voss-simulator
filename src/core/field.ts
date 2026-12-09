export const fieldWidth = 3566.4
export const halfField = fieldWidth / 2
export const wall = { thickness: 50.8, height: 293 }
/**
 * Height of a seated pin's centre above the top of its goal: where its taper meets the round seat opening
 * (30.05 mm at the top, narrowing 0.16 mm per mm down).
 */
export const goalSeatOffset = 15
/**
 * Height of a nested pin's centre above its cup's centre: the pin's shoulder rests on the cup's lip (opening
 * 35.5 mm, a little less between the round collider's vertices).
 */
export const nestedPinOffsetMm = 93
export type Color = 'red' | 'blue' | 'yellow' | 'neutral'
export type Layout = 'relative' | 'match' | 'skills'
const position = (x: number, y: number) => ({ x: x - halfField, y: y - halfField })
const grid = [0, 587.1, 1185.1, 1783.2, 2381.3, 2979.3, 3566.4]
const gridPoint = (i: number, j: number) => position(grid[i], grid[j])
export const tileEdges = grid.map(n => n - halfField)
export const goals = ([
  [1, 2, 'red'], [2, 1, 'red'], [4, 5, 'blue'], [5, 4, 'blue'],
  [1, 4, 'neutral'], [2, 5, 'neutral'], [4, 1, 'neutral'], [5, 2, 'neutral'], [3, 3, 'neutral'],
] as const).map(([i, j, color], n) => ({
  ...gridPoint(i, j), id: 'G' + (n + 1), color, height: n === 8 ? 222.7 : color === 'neutral' ? 146.5 : 82.5, radius: 81.9, opening: 60.1,
}))
/**
 * Molded goal cup above its base height h: [height above h, half across the flats, half of a straight edge] (mm).
 * Rows 1-2 are the base flange; the cup then tapers to the seat opening at the top.
 */
export const goalProfile = [[0, 69, 40], [2, 71.25, 40.4], [8, 71.25, 40.4], [10, 69.7, 39], [12, 66.3, 38], [24, 61.8, 35.8],
  [66, 46.4, 26.5], [78.5, 44.3, 25.9], [82.5, 43.8, 25.5]] as const
/** Length of one straight edge of a goal's octagonal base (71.25 mm half across, 40.4 mm half edge). */
export const goalEdgeMm = 80.8
export const toggles = [[0, 1783.2], [1783.2, 0], [3566.4, 1783.2], [1783.2, 3566.4]].map(([x, y], i) => ({
  ...position(x, y), i, angle: i % 2 === 0 ? 90 : 0, length: 660.2, color: 'yellow' as Color,
}))
export const loaders = [[0, 290.6], [0, 3275.8], [3566.4, 290.6], [3566.4, 3275.8]].map(([x, y], i) => ({
  ...position(x, y), side: i < 2 ? -1 : 1, color: (i < 2 ? 'red' : 'blue') as Color,
}))
export const midfield = [gridPoint(3, 2), gridPoint(4, 3), gridPoint(3, 4), gridPoint(2, 3)]
export const palette = { red: '#ee465b', blue: '#3a83ff', yellow: '#f6c846', neutral: '#444d5b' }
export type Rotation = { x: number; y: number; z: number; w: number }
export type Piece = { id: string; kind: 'pin' | 'cup'; x: number; y: number; z: number; angle: number; horizontal: boolean; color: Color; bottom: Color; goal?: string; held?: boolean; clearUp?: boolean; stackOn?: string; orientation?: Rotation }

export function startingPieces(layout: Layout): Piece[] {
  if (layout === 'relative') return []
  const pieces: Piece[] = []
  const add = (kind: Piece['kind'], p: {x: number; y: number}, color: Color, angle = 0, horizontal = false, z?: number, goal?: string, bottom: Color = 'yellow', clearUp = false) => {
    const piece: Piece = { ...p, id: kind[0] + pieces.length, kind, angle, horizontal, z: z ?? (horizontal ? 40.15 : kind === 'pin' ? 82.5 : 82.25), color, bottom, goal, clearUp }
    pieces.push(piece)
    return piece
  }
  // Appendix A scoring-object drawing. Cluster centers use dimensioned tile intersections.
  // Pin center offsets within each four-way cluster are a provisional mesh spacing.
  for (const [i, j] of [[1,5],[2,4],[4,2],[5,1]]) {
    const p = gridPoint(i, j)
    add('cup', p, 'neutral', 0, false, undefined, undefined, 'neutral', true)
    for (const [dx, dy, angle, side] of [[0, 136, 0, 'blue'], [136, 0, 90, 'blue'], [0, -136, 180, 'red'], [-136, 0, 270, 'red']] as const) {
      add('pin', { x: p.x + dx, y: p.y + dy }, side, angle, true)
    }
  }
  for (const [i,j,color] of [[1,1,'yellow'],[2,2,'yellow'],[3,2,'red'],[2,3,'red'],[4,3,'blue'],[3,4,'blue'],[4,4,'yellow'],[5,5,'yellow']] as const) {
    const p = gridPoint(i,j)
    const cup = add('cup', p, 'neutral', 0, false, 82.25, undefined, 'neutral', true)
    add('pin', p, color, 0, false, cup.z+nestedPinOffsetMm, undefined, color === 'red' ? 'blue' : color === 'blue' ? 'red' : 'yellow').stackOn = cup.id
  }
  for (const c of [1185.1, 2381.3]) {
    // Against the wall per the drawing; 2.5 mm of clearance so the stacks do not start in contact with it
    // (a pin is 40.15 mm in radius, so 40.1 mm put it inside the wall).
    for (const edge of [42.6, 3523.8]) {
      for (const swap of [false, true]) {
        const p = (offset: number) => swap ? position(edge, c + offset) : position(c + offset, edge)
        add('cup', p(-80.2), 'neutral')
        add('cup', p(80.2), 'neutral')
        const cup = add('cup', p(0), 'neutral')
        add('pin', p(0), 'yellow', 0, false, cup.z+nestedPinOffsetMm).stackOn = cup.id
      }
    }
  }
  if (layout === 'match') {
    for (const goal of goals.filter(g => g.color === 'neutral')) add('pin', goal, 'yellow', 0, false, goal.height + goalSeatOffset, goal.id)
  }
  return pieces
}

export function partialScore(pieces: Piece[], layout: Layout) {
  if (layout === 'relative') return null
  const score = { red: 0, blue: 0, reviewedPins: 0 }
  for (const p of pieces) {
    if (p.kind !== 'pin' || !p.goal || p.held || p.horizontal) continue
    score.reviewedPins++
    if (p.color === 'red' || p.color === 'blue') score[p.color] += 5
  }
  return score
}
