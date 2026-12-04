export type ZodiacSign =
  | 'aries'
  | 'taurus'
  | 'gemini'
  | 'cancer'
  | 'leo'
  | 'virgo'
  | 'libra'
  | 'scorpio'
  | 'sagittarius'
  | 'capricorn'
  | 'aquarius'
  | 'pisces'

export interface CosmicSignSpec {
  sign: ZodiacSign
  label: string
  glyph: string
  element: 'fire' | 'earth' | 'air' | 'water'
  modality: 'cardinal' | 'fixed' | 'mutable'
  visualMotif: string
  visualAccent: string
  visualSecondary: string
  headline: string
  reading: string
  energy: string
  luckyColour: string
  luckyNumber: number
  compatibleSign: string
}

export const cosmicSignSpecs: readonly CosmicSignSpec[] = [
  {
    sign: 'aries',
    label: 'Aries',
    glyph: '♈︎',
    element: 'fire',
    modality: 'cardinal',
    visualMotif: 'curved ram horns forged from teal and violet nebula glass around a controlled ember core',
    visualAccent: '#FF6B4A',
    visualSecondary: '#B79CFF',
    headline: 'Move first, but do not rush',
    reading: 'The day rewards a clean opening move. Choose one target, cut the noise, and let momentum do the talking.',
    energy: 'Directed spark',
    luckyColour: 'Ember red',
    luckyNumber: 1,
    compatibleSign: 'Leo',
  },
  {
    sign: 'taurus',
    label: 'Taurus',
    glyph: '♉︎',
    element: 'earth',
    modality: 'fixed',
    visualMotif: 'a circular bull-horn arc suspended above mossy stone, dark soil and low constellation light',
    visualAccent: '#7EA26B',
    visualSecondary: '#8FC7B0',
    headline: 'Luxury is a slower answer',
    reading: 'Do not let urgency borrow your voice. The best choice is the one that still feels correct after the room goes quiet.',
    energy: 'Grounded patience',
    luckyColour: 'Moss green',
    luckyNumber: 6,
    compatibleSign: 'Virgo',
  },
  {
    sign: 'gemini',
    label: 'Gemini',
    glyph: '♊︎',
    element: 'air',
    modality: 'mutable',
    visualMotif: 'twin parallel columns and mirrored ribbons of cyan starlight crossing without touching',
    visualAccent: '#43D7E8',
    visualSecondary: '#A78BFA',
    headline: 'Say the quieter thing twice',
    reading: 'A message lands when it is simple enough to survive repetition. Keep the wit, drop the static.',
    energy: 'Quick silver',
    luckyColour: 'Electric cyan',
    luckyNumber: 5,
    compatibleSign: 'Libra',
  },
  {
    sign: 'cancer',
    label: 'Cancer',
    glyph: '♋︎',
    element: 'water',
    modality: 'cardinal',
    visualMotif: 'a protective crab-shell spiral holding moonlit tide pools inside a violet night sky',
    visualAccent: '#B9D6F2',
    visualSecondary: '#9D8CFF',
    headline: 'Home is a boundary too',
    reading: 'Care does not require access. Protect the soft part of the day and let the right people meet you there.',
    energy: 'Lunar shelter',
    luckyColour: 'Moon silver',
    luckyNumber: 2,
    compatibleSign: 'Scorpio',
  },
  {
    sign: 'leo',
    label: 'Leo',
    glyph: '♌︎',
    element: 'fire',
    modality: 'fixed',
    visualMotif: 'a golden solar mane crown burning through deep blue cosmic haze',
    visualAccent: '#F6C453',
    visualSecondary: '#FF7A59',
    headline: 'The room already sees you',
    reading: 'You do not need a bigger entrance. Hold the centre, choose generosity over performance, and let presence settle.',
    energy: 'Solar confidence',
    luckyColour: 'Solar gold',
    luckyNumber: 8,
    compatibleSign: 'Sagittarius',
  },
  {
    sign: 'virgo',
    label: 'Virgo',
    glyph: '♍︎',
    element: 'earth',
    modality: 'mutable',
    visualMotif: 'ordered wheat-sheaf geometry and precise mineral star charts etched into dark earth',
    visualAccent: '#8FA6C9',
    visualSecondary: '#A8C686',
    headline: 'One clean system beats ten fixes',
    reading: 'The small correction matters today. Put the moving parts in order before you explain them to anyone else.',
    energy: 'Precise repair',
    luckyColour: 'Slate blue',
    luckyNumber: 4,
    compatibleSign: 'Capricorn',
  },
  {
    sign: 'libra',
    label: 'Libra',
    glyph: '♎︎',
    element: 'air',
    modality: 'cardinal',
    visualMotif: 'balanced glass scales and level horizon beams suspended in a teal violet gradient',
    visualAccent: '#B79CFF',
    visualSecondary: '#65D6CE',
    headline: 'Beauty can still be a decision',
    reading: 'Harmony is not avoidance. Choose the arrangement that costs less energy and tell the truth about why it works.',
    energy: 'Elegant balance',
    luckyColour: 'Soft violet',
    luckyNumber: 7,
    compatibleSign: 'Gemini',
  },
  {
    sign: 'scorpio',
    label: 'Scorpio',
    glyph: '♏︎',
    element: 'water',
    modality: 'fixed',
    visualMotif: 'a curved scorpion-tail arc of violet light circling a deep-water eclipse',
    visualAccent: '#A30F45',
    visualSecondary: '#7A5CFF',
    headline: 'Privacy is not the same as silence',
    reading: 'You do not owe the whole story. Share the part that creates trust and keep the rest until it has a purpose.',
    energy: 'Magnetic depth',
    luckyColour: 'Black cherry',
    luckyNumber: 9,
    compatibleSign: 'Pisces',
  },
  {
    sign: 'sagittarius',
    label: 'Sagittarius',
    glyph: '♐︎',
    element: 'fire',
    modality: 'mutable',
    visualMotif: 'an abstract arrow constellation of starfire crossing a wide indigo horizon',
    visualAccent: '#FF8A3D',
    visualSecondary: '#6D7DFF',
    headline: 'Aim farther than the mood',
    reading: 'A bigger frame changes the day. Before you react, ask what this looks like from the version of you six months out.',
    energy: 'Expansive fire',
    luckyColour: 'Indigo flame',
    luckyNumber: 3,
    compatibleSign: 'Aries',
  },
  {
    sign: 'capricorn',
    label: 'Capricorn',
    glyph: '♑︎',
    element: 'earth',
    modality: 'cardinal',
    visualMotif: 'a sea-goat spiral formed from a mountain ridge descending into cold dark water',
    visualAccent: '#4C6FFF',
    visualSecondary: '#88A67D',
    headline: 'The long game is still flirting',
    reading: 'Progress does not need applause today. Make the structural move, then let consistency become the attractive part.',
    energy: 'Quiet ascent',
    luckyColour: 'Midnight blue',
    luckyNumber: 10,
    compatibleSign: 'Taurus',
  },
  {
    sign: 'aquarius',
    label: 'Aquarius',
    glyph: '♒︎',
    element: 'air',
    modality: 'fixed',
    visualMotif: 'layered water-bearer waves translated into signal lines and orbiting ultraviolet fragments',
    visualAccent: '#8A5CFF',
    visualSecondary: '#4BDDEB',
    headline: 'Different does not mean detached',
    reading: 'Your odd angle is useful when people can feel the care inside it. Translate the vision without flattening it.',
    energy: 'Future signal',
    luckyColour: 'Ultraviolet',
    luckyNumber: 11,
    compatibleSign: 'Libra',
  },
  {
    sign: 'pisces',
    label: 'Pisces',
    glyph: '♓︎',
    element: 'water',
    modality: 'mutable',
    visualMotif: 'two mirrored fish-like currents circling through violet deep-sea mist',
    visualAccent: '#8F7CFF',
    visualSecondary: '#62C7D8',
    headline: 'Let the feeling finish its sentence',
    reading: 'The first wave is information, not instruction. Give it a minute and the second wave will tell you what to do.',
    energy: 'Dream current',
    luckyColour: 'Sea violet',
    luckyNumber: 12,
    compatibleSign: 'Cancer',
  },
] as const

export function cosmicSignSpecForName(sign: string): CosmicSignSpec {
  const spec = cosmicSignSpecs.find((candidate) => candidate.sign === sign)
  if (!spec) throw new Error(`Unknown zodiac sign: ${sign}`)
  return spec
}

export function cosmicSignSpecFor(sign: ZodiacSign): CosmicSignSpec {
  return cosmicSignSpecForName(sign)
}

export function buildCosmicArtworkPrompt(spec: CosmicSignSpec, format: 'feed' | 'story' = 'feed'): string {
  const orientation = format === 'story' ? 'vertical 9:16 composition' : 'vertical 4:5 composition'
  return [
    `Premium editorial astrology artwork for ${spec.label}, inspired by ${spec.visualMotif}.`,
    `${orientation}, cinematic depth, near-black cosmic field, restrained teal and violet DVNT gradient lighting, subtle ${spec.element} symbolism and ${spec.modality} movement.`,
    'Abstract celestial illustration, elegant and expensive, high detail, atmospheric haze, glassy light, no photorealistic people, no faces, no zodiac wheel chart, no text, no letters, no numbers, no glyph overlay, no logo, no watermark, no frame, no border.',
    'Leave calm negative space in the centre for editorial typography to be composited later.',
  ].join(' ')
}
