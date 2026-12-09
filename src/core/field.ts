export const fieldWidth = 3566.4
export const halfField = fieldWidth / 2
export const wall = { thickness: 50.8, height: 293 }
/**
 * Height of a seated pin's centre above the top of its goal: where its taper meets the round seat opening
 * (30.05 mm at the top, narrowing 0.16 mm per mm down).
 */
export const goalSeatOffset = 15
/**
 * Height of a nested pin's centre above its cup's centre: where the pin's shoulder meets the inner edge of the
 * cup's lip (35.5 mm).
 */
export const nestedPinOffsetMm = 92.2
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
/**
 * Loader, from Appendix A "Loader Specifications" (2026-04-27) and "Field Element Locations": a clear tube with an
 * 86 mm (3.39 in) opening that slides up and down in a black bracket hung on the inside of the field wall.
 * Lowered, the tube runs from 82.5 mm (3.25 in) to 365 mm (14.37 in) above the tiles; raised, its top is at
 * 583.5 mm (22.97 in), so it travels 218.5 mm and its bottom then sits at the top of the 301 mm (11.85 in) bracket.
 * The bracket is 102.1 mm (4.02 in) wide along the wall and its top collar reaches 95 mm (3.74 in) into the field.
 * The collar holds the tube between the bracket's back plate and its front bar, which puts the tube's axis 47.5 mm
 * from the wall face (the VEX VR Override playground has 43.2 mm: loaders at x = ±1740 mm).
 * Match Loads drop in through the top (or the back of a raised loader) and stand on the tiles; robots take them
 * out of the opening under the tube.
 * Not dimensioned in the drawing, so estimated from it: the tube wall, the plate thickness, the collar's front width,
 * the depth of the side plates and the height of the collar.
 */
export const loaderSpec = {
  bore: 86, tubeWall: 1.5, axis: 47.5, depth: 95,
  bracketWidth: 102.1, bracketHeight: 301, lowered: 82.5, tubeLength: 282.5, travel: 218.5,
  plate: 2.5, sideDepth: 52, collarFront: 69, collarHeight: 12, raiseS: .4,
}
export const loaders = [[0, 290.6], [0, 3275.8], [3566.4, 290.6], [3566.4, 3275.8]].map(([x, y], i) => ({
  ...position(x, y), i, side: i < 2 ? -1 : 1, color: (i < 2 ? 'red' : 'blue') as 'red' | 'blue',
  /** Tube axis on the field. */
  axisX: position(x, y).x - (i < 2 ? -1 : 1) * loaderSpec.axis,
  name: (i < 2 ? 'Red' : 'Blue') + ' ' + (y < halfField ? 'south' : 'north'),
}))
/** Height of the bottom of a loader's tube above the tiles, raised by `raise` mm (0 to loaderSpec.travel). */
export const loaderTubeBottom = (raise: number) => loaderSpec.lowered + raise
/**
 * Load Zones (Appendix A tape line detail C): each loader's corner, bounded by the wall and the outer edges of an
 * L of alliance tape. The tape along the wall's length has its outer edge on the centre of the first tile
 * (293.55 mm from the wall); the cross tape has its inner edge on the outer tips of the tile teeth at the first tile
 * seam (587.1 mm). Tape width (1 in, as each stripe of the 2.5 in autonomous line) and the teeth depth (10 mm past
 * the seam) are read from the drawing.
 */
export const loadZoneTape = { width: 25.4, toothMm: 10 }
export const loadZones = loaders.map(l => {
  const x = halfField - 293.55, y = halfField - 587.1 - loadZoneTape.toothMm - loadZoneTape.width
  const sx = Math.sign(l.x), sy = Math.sign(l.y)
  return { loader: l.i, color: l.color, minX: sx < 0 ? -halfField : x, maxX: sx < 0 ? -x : halfField, minY: sy < 0 ? -halfField : y, maxY: sy < 0 ? -y : halfField }
})
/**
 * A Match Load, or moving a loader's tube. pin: the color of the pin's upper half (its lower half is yellow), or
 * 'any': whichever pin the station still has, its own alliance's first. on: 'arrive' — done when the robot next
 * comes into this loader's Load Zone (in plan order) rather than at `time`.
 */
export type LoadItem = 'pin' | 'cup' | 'stack'
export type PinColor = 'red' | 'blue' | 'yellow'
export type LoaderAction = { time: number; loader: number; action: LoadItem | 'raise' | 'lower'; pin?: PinColor | 'any'; on?: 'arrive' }
export type LoadStock = { cups: number; red: number; blue: number; yellow: number }
/**
 * Match Loads waiting in each Alliance Station. Match (Field Overview): 10 cups and 10 alliance/yellow pins per
 * alliance, and the two yellow/yellow Match Load pins (one per alliance here). Robot Skills (RSC4): 3 red/yellow
 * pins, 4 blue/yellow pins and 7 cups, used at the red loaders only.
 */
export function matchLoadStock(layout: Layout): Record<'red' | 'blue', LoadStock> {
  if (layout === 'skills') return { red: { cups: 7, red: 3, blue: 4, yellow: 0 }, blue: { cups: 0, red: 0, blue: 0, yellow: 0 } }
  if (layout === 'match') return { red: { cups: 10, red: 10, blue: 0, yellow: 1 }, blue: { cups: 10, red: 0, blue: 10, yellow: 1 } }
  return { red: { cups: 0, red: 0, blue: 0, yellow: 0 }, blue: { cups: 0, red: 0, blue: 0, yellow: 0 } }
}
/** Which station a loader's items come from: its own alliance in a match; the red station in skills. */
export const stationOf = (layout: Layout, loader: number): 'red' | 'blue' => layout === 'skills' ? 'red' : loaders[loader].color
/** The pin an 'any' load takes: the station's own alliance color first, then the other, then yellow. */
export function resolvePin(stock: LoadStock, station: 'red' | 'blue'): PinColor | undefined {
  const order: PinColor[] = station === 'red' ? ['red', 'blue', 'yellow'] : ['blue', 'red', 'yellow']
  return order.find(c => stock[c] > 0)
}
/** What each action takes from the station (an 'any' pin must be resolved first). */
export function loadCost(a: Pick<LoaderAction, 'action' | 'pin'>): Partial<LoadStock> {
  const pin = a.pin === 'any' || !a.pin ? 'yellow' : a.pin
  if (a.action === 'cup') return { cups: 1 }
  if (a.action === 'pin') return { [pin]: 1 }
  if (a.action === 'stack') return { cups: 1, [pin]: 1 }
  return {}
}
/** Stock left after the given actions; actions that would run out are left out (they are refused). */
export function stockAfter(layout: Layout, actions: readonly LoaderAction[]) {
  const stock = matchLoadStock(layout)
  const refused: LoaderAction[] = []
  for (const a of actions) {
    const s = stock[stationOf(layout, a.loader)]
    const pin = a.pin === 'any' ? resolvePin(s, stationOf(layout, a.loader)) : a.pin
    if (a.pin === 'any' && !pin && a.action !== 'cup') { refused.push(a); continue }
    const cost = loadCost({ ...a, pin })
    if ((Object.keys(cost) as (keyof LoadStock)[]).some(k => s[k] < cost[k]!)) { refused.push(a); continue }
    for (const k of Object.keys(cost) as (keyof LoadStock)[]) s[k] -= cost[k]!
  }
  return { stock, refused }
}
/** The alliance the simulated robot plays for: red in skills, else by the half of the field it starts on. */
export const robotAlliance = (layout: Layout, startX: number): 'red' | 'blue' => layout === 'match' && startX > 0 ? 'blue' : 'red'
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
