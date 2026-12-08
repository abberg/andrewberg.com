// The patterns used, by Alexander's numbers, grouped into the levels the slider steps
// through. Patterns marked solar are this sketch's own additions for a solarpunk
// reading of the language; they have no number.

export interface Pattern {
  id: string;
  name: string;
  level: number;
  solar?: boolean;
  /** The pattern's idea, in a sentence or two (paraphrased, not quoted). */
  about: string;
  /** What the pattern does in this sketch. */
  here: string;
}

export const LEVELS = [
  'Site',
  'Wings',
  'Roofs',
  'Rooms & walls',
  'Entrance',
  'Edges',
  'Garden',
];

export const PATTERNS: Pattern[] = [
  { id: '104', name: 'Site Repair', level: 1, about: 'Build on the parts of the site in the worst condition, and leave the healthiest, most beautiful parts alone.', here: 'The plan is placed to keep as many of the lot\'s existing trees as it can, and the ground is graded only under the house.' },
  { id: '105', name: 'South Facing Outdoors', level: 1, about: 'Put buildings to the north of the outdoor spaces that go with them, so those spaces are in the sun.', here: 'The house takes the north side of its zone and leaves the sunny south for the court and garden.' },
  { id: '107', name: 'Wings of Light', level: 2, about: 'Keep wings narrow, so every room is close to daylight, instead of making one deep block.', here: 'Every wing is a few rooms deep at most, and wings branch off to wrap the court.' },
  { id: '106', name: 'Positive Outdoor Space', level: 2, about: 'Outdoor spaces should be partly enclosed and have a definite shape, not be leftovers around a building.', here: 'Wings close the court on two or three sides. A side with no wing gets a hedge.' },
  { id: '96', name: 'Number of Stories', level: 2, about: 'Let the number of storeys vary across a building, following what each part needs.', here: 'The household decides the storeys. Rooms for a grandparent, a studio or a lodger stay at ground level.' },
  { id: '116', name: 'Cascade of Roofs', level: 2, about: 'The tallest roof covers the most important room, and lower roofs step down and lean against it.', here: 'Lower volumes lean against the taller ones they touch, and the arcade is the last, lowest step.' },
  { id: '117', name: 'Sheltering Roof', level: 3, about: 'A roof should be visible and sheltering, with the top storey living inside it.', here: 'The heart\'s top floor sits inside its roof, lit by a clerestory band above low knee walls.' },
  { id: 'solar', name: 'Solar Roof', level: 3, solar: true, about: 'This sketch\'s addition: roofs that make power as well as shelter.', here: 'Panels go on every slope that doesn\'t face north, and on racks on flat roofs.' },
  { id: '118', name: 'Roof Garden', level: 3, about: 'Make flat roofs into gardens people can use, stepping down from the higher parts.', here: 'Lower flat roofs get planting, decking and a railing.' },
  { id: '127', name: 'Intimacy Gradient', level: 4, about: 'Arrange rooms so they become more private the further they are from the entrance.', here: 'Rooms get smaller and more private further in and higher up. Upstairs, the private rooms show the street only a high band of glass; turned off, every room is dressed alike.' },
  { id: '129', name: 'Common Areas at the Heart', level: 4, about: 'Put the shared rooms at the centre of gravity of the house, where every path passes.', here: 'The heart is one open shared room, glass through from street to court, and its court wall is glass for two storeys.' },
  { id: '159', name: 'Light on Two Sides of Every Room', level: 4, about: 'Give every room daylight from at least two sides.', here: 'Rooms get windows on two walls, not only on the south face.' },
  { id: '221', name: 'Natural Doors and Windows', level: 4, about: 'Size and place doors and windows to suit each room, not as a uniform grid.', here: 'Windows vary with the room behind them, and some turn the corner.' },
  { id: '110', name: 'Main Entrance', level: 5, about: 'Make the main entrance easy to see from the street, with a clear form of its own.', here: 'A canopy on posts marks the front door.' },
  { id: '112', name: 'Entrance Transition', level: 5, about: 'Mark the change from street to house with a transition: a gate, a turn in the path, a change of light.', here: 'A gate in a low wall, then a path that turns once before the door.' },
  { id: '119', name: 'Arcades', level: 6, about: 'A covered walk along the edge of a building is a place half inside and half out.', here: 'A colonnade runs along the court side of the main wing.' },
  { id: '167', name: 'Six-Foot Balcony', level: 6, about: 'A balcony must be at least six feet deep, or no one will use it.', here: 'Upper rooms facing the court get deep balconies with planters.' },
  { id: '180', name: 'Window Place', level: 6, about: 'Give rooms a window place: a seat or alcove by the light where people want to linger.', here: 'Some windows become bays with a seat.' },
  { id: '223', name: 'Deep Reveals', level: 6, about: 'Thick window surrounds soften the contrast between the bright window and the wall around it.', here: 'Some windows sit in deep, splayed reveals.' },
  { id: '238', name: 'Filtered Light', level: 6, about: 'Filter strong light through leaves, screens or louvres instead of letting it fall raw.', here: 'Vertical louvres shade east and west windows from low sun, and a breeze block screen stands between the street and the ground floor, so the rooms see out without being seen.' },
  { id: '115', name: 'Courtyards Which Live', level: 7, about: 'Courtyards come alive with a view out, more than one way in, and places to sit.', here: 'The court is paved, with a tree to sit under and a seat facing the sun.' },
  { id: '171', name: 'Tree Places', level: 7, about: 'Use trees to make places: a tree with a seat beneath it, a ring of trees, an avenue.', here: 'New trees are planted in the garden, each with a seat.' },
  { id: '172', name: 'Garden Growing Wild', level: 7, about: 'Let part of the garden grow on its own terms, not trimmed into lawn.', here: 'Shrubs drift along the edges of the lot and around the trees.' },
  { id: '174', name: 'Trellised Walk', level: 7, about: 'A trellised walk makes a path into a place, half in and half out of shade.', here: 'A trellis runs from the court out into the garden, stepping with the ground.' },
  { id: '177', name: 'Vegetable Garden', level: 7, about: 'Give a household a vegetable garden in full sun, close to the kitchen.', here: 'Raised beds sit in the sunniest part of the garden.' },
  { id: 'living', name: 'Living Walls', level: 7, solar: true, about: 'This sketch\'s addition: walls that carry planting.', here: 'Climbers grow up the blank walls.' },
];

export const byId = new Map(PATTERNS.map((p) => [p.id, p]));

export function label(id: string): string {
  const p = byId.get(id);
  if (!p) return id;
  return p.solar ? `☀ ${p.name}` : `${p.id} ${p.name}`;
}
