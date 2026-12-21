// Zusatzübungen ohne Gerät: Kraft, Rumpf und Dehnen. Der Einbau in die Pläne folgt.

export type ExerciseId =
  | 'squat'
  | 'lunge'
  | 'pushup'
  | 'glute_bridge'
  | 'plank'
  | 'crunch'
  | 'calf_stretch'
  | 'hamstring_stretch'
  | 'hip_flexor_stretch'
  | 'childs_pose'
export type Segment = 'calf' | 'thigh' | 'torso' | 'arm'
export type ExerciseGroup = 'kraft' | 'rumpf' | 'dehnen'

/** Haltung von der Seite, Blick nach rechts. Der Boden liegt bei y = 155, Paare sind [vorne, hinten]. */
export interface Pose {
  hip: [number, number]
  torso: number // Richtung Hüfte → Schulter in Grad (−90 = aufrecht, 180 = liegend, Kopf links)
  hands: [[number, number], [number, number]]
  feet: [[number, number], [number, number]] // Knöchel
  footAngle: number | [number, number] // Richtung Knöchel → Zehen in Grad (0 = flach, Zehen nach rechts)
}

export interface Exercise {
  name: string
  group: ExerciseGroup
  muscles: string
  dose: string // Richtwert für Einsteiger
  cues: string[]
  focus: Segment[]
  start: Pose
  end: Pose
  knee: 1 | -1 // Beugerichtung
  elbow: 1 | -1
  cycleMs: number
  hold: number // Anteil des Ablaufs in der Endposition
  wallX?: number
}

export const GROUP_LABEL: Record<ExerciseGroup, string> = { kraft: 'Kraft', rumpf: 'Rumpf & Bauch', dehnen: 'Dehnen' }

export const EXERCISES: Record<ExerciseId, Exercise> = {
  squat: {
    name: 'Kniebeuge',
    group: 'kraft',
    muscles: 'Oberschenkel und Po',
    dose: '10–15 Wiederholungen',
    cues: ['Füße schulterbreit, Fersen bleiben am Boden', 'Po nach hinten, als wolltest du dich setzen', 'Rücken gerade, Blick nach vorn'],
    focus: ['thigh'],
    start: { hip: [106, 78], torso: -88, hands: [[112, 78], [106, 78]], feet: [[106, 149], [101, 149]], footAngle: 14 },
    end: { hip: [83, 110], torso: -60, hands: [[153, 66], [151, 69]], feet: [[106, 149], [101, 149]], footAngle: 14 },
    knee: -1,
    elbow: 1,
    cycleMs: 3400,
    hold: 0.12,
  },
  lunge: {
    name: 'Ausfallschritt',
    group: 'kraft',
    muscles: 'Oberschenkel, Po und Gleichgewicht',
    dose: '8–12 je Bein',
    cues: ['Großer Schritt nach vorn', 'Hinteres Knie sinkt Richtung Boden', 'Vorderes Knie bleibt über dem Fuß'],
    focus: ['thigh'],
    start: { hip: [105, 88], torso: -90, hands: [[110, 86], [104, 86]], feet: [[140, 149], [70, 149]], footAngle: [14, 60] },
    end: { hip: [102, 112], torso: -90, hands: [[107, 110], [101, 110]], feet: [[140, 149], [70, 149]], footAngle: [14, 60] },
    knee: -1,
    elbow: 1,
    cycleMs: 3400,
    hold: 0.12,
  },
  pushup: {
    name: 'Liegestütz',
    group: 'kraft',
    muscles: 'Brust, Arme und Rumpf',
    dose: '5–12 Wiederholungen',
    cues: ['Hände unter den Schultern', 'Körper bleibt eine gerade Linie', 'Leichter: Knie am Boden'],
    focus: ['arm'],
    start: { hip: [100, 123], torso: -19.8, hands: [[143, 154], [147, 153]], feet: [[32.3, 147.4], [32.3, 147.4]], footAngle: 75 },
    end: { hip: [104, 141.9], torso: -4.4, hands: [[143, 154], [147, 153]], feet: [[32.3, 147.4], [32.3, 147.4]], footAngle: 75 },
    knee: -1,
    elbow: 1,
    cycleMs: 3000,
    hold: 0.1,
  },
  glute_bridge: {
    name: 'Beckenheben',
    group: 'kraft',
    muscles: 'Po und Oberschenkel-Rückseite',
    dose: '12–15 Wiederholungen',
    cues: ['Rückenlage, Füße hüftbreit aufgestellt', 'Becken heben, bis Knie, Hüfte und Schulter eine Linie bilden', 'Oben kurz halten, langsam absenken'],
    focus: ['thigh'],
    start: { hip: [110, 146], torso: 180, hands: [[100, 151], [96, 151]], feet: [[150, 148], [146, 148]], footAngle: 0 },
    end: { hip: [110, 124], torso: 152.3, hands: [[100, 151], [96, 151]], feet: [[150, 148], [146, 148]], footAngle: 0 },
    knee: -1,
    elbow: 1,
    cycleMs: 3400,
    hold: 0.2,
  },
  plank: {
    name: 'Unterarmstütz (Plank)',
    group: 'rumpf',
    muscles: 'Bauch, Rücken und Schultern',
    dose: '20–45 s halten',
    cues: ['Ellbogen unter den Schultern', 'Bauch und Po anspannen, kein Hohlkreuz', 'Ruhig weiteratmen'],
    focus: ['torso'],
    start: { hip: [104.7, 135.8], torso: -9.76, hands: [[174, 152], [170, 152]], feet: [[33.7, 148], [33.7, 148]], footAngle: 75 },
    end: { hip: [104.7, 135.8], torso: -9.76, hands: [[174, 152], [170, 152]], feet: [[33.7, 148], [33.7, 148]], footAngle: 75 },
    knee: -1,
    elbow: 1,
    cycleMs: 4000,
    hold: 0.5,
  },
  crunch: {
    name: 'Crunch',
    group: 'rumpf',
    muscles: 'Gerade Bauchmuskeln',
    dose: '12–20 Wiederholungen',
    cues: ['Rückenlage, Beine aufgestellt', 'Schultern langsam vom Boden heben, Blick zur Decke', 'Hände nur an den Schläfen, nicht am Kopf ziehen'],
    focus: ['torso'],
    start: { hip: [110, 146], torso: 180, hands: [[50, 139], [47, 141]], feet: [[160, 148], [156, 148]], footAngle: 0 },
    end: { hip: [110, 146], torso: 205, hands: [[57, 114], [54, 116]], feet: [[160, 148], [156, 148]], footAngle: 0 },
    knee: -1,
    elbow: 1,
    cycleMs: 3000,
    hold: 0.15,
  },
  calf_stretch: {
    name: 'Wadendehnung',
    group: 'dehnen',
    muscles: 'Wade des hinteren Beins',
    dose: '30 s je Seite',
    cues: ['Hände an die Wand, ein Bein nach hinten', 'Hintere Ferse fest am Boden, Knie gestreckt', 'Hüfte langsam nach vorn schieben und halten'],
    focus: ['calf'],
    start: { hip: [108, 83.7], torso: -72, hands: [[169, 50], [169, 46]], feet: [[78, 149], [138, 149]], footAngle: 14 },
    end: { hip: [126, 95.5], torso: -62, hands: [[169, 50], [169, 46]], feet: [[78, 149], [138, 149]], footAngle: 14 },
    knee: -1,
    elbow: 1,
    cycleMs: 6000,
    hold: 0.5,
    wallX: 173,
  },
  hamstring_stretch: {
    name: 'Oberschenkel hinten',
    group: 'dehnen',
    muscles: 'Rückseite des vorderen Beins',
    dose: '30 s je Seite',
    cues: ['Ein Bein nach vorn, Ferse am Boden, Zehen hoch', 'Hinteres Knie leicht beugen', 'Mit geradem Rücken nach vorn neigen, Hände auf dem Oberschenkel'],
    focus: ['thigh', 'calf'],
    start: { hip: [104, 88], torso: -85, hands: [[110, 90], [104, 90]], feet: [[138, 149], [100, 149]], footAngle: [-55, 14] },
    end: { hip: [92, 95], torso: -40, hands: [[124, 108], [120, 110]], feet: [[138, 149], [100, 149]], footAngle: [-55, 14] },
    knee: -1,
    elbow: 1,
    cycleMs: 6000,
    hold: 0.5,
  },
  hip_flexor_stretch: {
    name: 'Hüftbeuger',
    group: 'dehnen',
    muscles: 'Vorderseite der Hüfte, hinteres Bein',
    dose: '30 s je Seite',
    cues: ['Kniestand, ein Fuß weit vorn', 'Oberkörper aufrecht, Po anspannen', 'Hüfte sanft nach vorn schieben'],
    focus: ['thigh'],
    start: { hip: [100, 110], torso: -90, hands: [[126, 104], [124, 106]], feet: [[62, 150], [150, 149]], footAngle: [180, 14] },
    end: { hip: [110, 112], torso: -92, hands: [[132, 106], [130, 108]], feet: [[62, 150], [150, 149]], footAngle: [180, 14] },
    knee: -1,
    elbow: 1,
    cycleMs: 6000,
    hold: 0.5,
  },
  childs_pose: {
    name: 'Kindhaltung',
    group: 'dehnen',
    muscles: 'Rücken, Schultern und Hüfte',
    dose: '30–60 s, ruhig atmen',
    cues: ['Aus dem Vierfüßlerstand den Po zu den Fersen schieben', 'Arme weit nach vorn, Stirn Richtung Boden', 'Tief in den Bauch atmen'],
    focus: ['torso'],
    start: { hip: [82, 112], torso: -5, hands: [[128, 152], [124, 152]], feet: [[48, 150], [48, 150]], footAngle: 180 },
    end: { hip: [52, 136], torso: -12, hands: [[140, 151], [136, 151]], feet: [[48, 150], [48, 150]], footAngle: 180 },
    knee: -1,
    elbow: 1,
    cycleMs: 6000,
    hold: 0.5,
  },
}
