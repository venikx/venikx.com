// Subset Iosevka into two faces per weight and write their @font-face CSS.
//
// The fontsource "latin" file is the whole font (~1 MB per weight). The core
// face holds what code blocks use every day. The symbols face holds every
// other block code, terminals and proof languages reach for, and the browser
// only fetches it when a page uses one of them (unicode-range). Other scripts
// (Cyrillic, Greek extended, ...) fall back to monospace.
//
// Run with `npm run fonts`.

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as fontkit from 'fontkit'
import subsetFont from 'subset-font'

type Range = readonly [first: number, last: number]

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = path.join(ROOT, 'node_modules/@fontsource/iosevka/files')
const OUT = path.join(ROOT, 'src/assets/fonts')
const WEIGHTS = [400, 700] as const

// Shaping features that apply without the page asking, ligatures (calt)
// included. Iosevka also ships hundreds of opt-in variants (ssXX, cvXX); with
// those the files are ~3x the size. Same as pyftsubset's defaults for these
// scripts.
const FEATURES = [
  'calt',
  'ccmp',
  'clig',
  'curs',
  'dnom',
  'frac',
  'kern',
  'liga',
  'locl',
  'mark',
  'mkmk',
  'numr',
  'rclt',
  'rlig',
  'rvrn',
]

const CORE: Range[] = [
  [0x0000, 0x00ff], // Basic Latin, Latin-1
  [0x0131, 0x0131],
  [0x0152, 0x0153],
  [0x02bb, 0x02bc],
  [0x02c6, 0x02c6],
  [0x02da, 0x02da],
  [0x02dc, 0x02dc],
  [0x2000, 0x206f], // General punctuation
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
  [0x2190, 0x21ff], // Arrows
  [0x2200, 0x22ff], // Math operators
  [0x2500, 0x25ff], // Box drawing, block elements, geometric shapes
  [0xfffd, 0xfffd],
]

const SYMBOLS: Range[] = [
  [0x0100, 0x024f], // Latin Extended-A/B
  [0x0250, 0x02ff], // IPA, spacing modifiers
  [0x0300, 0x036f], // Combining diacritics
  [0x0370, 0x03ff], // Greek: λ α Σ π in Haskell, Agda, math
  [0x1e00, 0x1eff], // Latin Extended Additional
  [0x2070, 0x209f], // Superscripts, subscripts
  [0x20a0, 0x20cf], // Currency
  [0x20d0, 0x20ff], // Combining marks for symbols
  [0x2100, 0x214f], // Letterlike: ℕ ℤ ℝ ℓ
  [0x2150, 0x218f], // Number forms
  [0x2300, 0x23ff], // Misc technical: ⌘ ⌥ ⏎ ⌫, APL
  [0x2400, 0x243f], // Control pictures: ␣ ␤
  [0x2460, 0x24ff], // Enclosed alphanumerics
  [0x2600, 0x26ff], // Misc symbols
  [0x2700, 0x27bf], // Dingbats: ✓ ✗
  [0x27c0, 0x27ef], // Misc math A: ⟨ ⟩ ⟦ ⟧
  [0x27f0, 0x27ff], // Supplemental arrows A: ⟶ ⟹
  [0x2800, 0x28ff], // Braille: TUI graphs, spinners
  [0x2900, 0x297f], // Supplemental arrows B
  [0x2980, 0x29ff], // Misc math B
  [0x2a00, 0x2aff], // Supplemental math operators
  [0x2b00, 0x2bff], // Misc symbols and arrows
  [0x2e00, 0x2e7f], // Supplemental punctuation
  [0xe000, 0xf8ff], // Private use: Powerline, Nerd Font glyphs
  [0xfb00, 0xfb06], // Ligatures: fi fl
  [0x1d400, 0x1d7ff], // Math alphanumerics: 𝔽 𝒞 𝕜 in Lean, Agda
  [0x1f780, 0x1f8ff], // Geometric shapes extended, supplemental arrows C
  [0x1fb00, 0x1fbff], // Legacy computing: sextants
]

// Codepoints in `ranges` that `available` has a glyph for.
function pick(ranges: Range[], available: Set<number>): number[] {
  return ranges
    .flatMap(([first, last]) =>
      Array.from({ length: last - first + 1 }, (_, i) => first + i)
    )
    .filter((cp) => available.has(cp))
}

// Collapses sorted codepoints into a CSS unicode-range value.
function unicodeRange(codepoints: number[]): string {
  const hex = (cp: number) => cp.toString(16).toUpperCase()
  const spans: Range[] = []
  for (const cp of codepoints) {
    const last = spans.at(-1)
    if (last && cp === last[1] + 1) spans[spans.length - 1] = [last[0], cp]
    else spans.push([cp, cp])
  }
  return spans
    .map(([a, b]) => (a === b ? `U+${hex(a)}` : `U+${hex(a)}-${hex(b)}`))
    .join(', ')
}

function fontFace(file: string, weight: number, codepoints: number[]): string {
  return `@font-face {
  font-family: 'Iosevka';
  font-style: normal;
  font-display: swap;
  font-weight: ${weight};
  src: url('./${file}') format('woff2');
  unicode-range: ${unicodeRange(codepoints)};
}
`
}

const faces: string[] = []
for (const weight of WEIGHTS) {
  const source = path.join(SOURCE, `iosevka-latin-${weight}-normal.woff2`)
  const font = fontkit.openSync(source)
  if (!('characterSet' in font)) throw new Error(`${source} is a collection`)
  const available = new Set(font.characterSet)

  const core = pick(CORE, available)
  const coreSet = new Set(core)
  const symbols = pick(SYMBOLS, available).filter((cp) => !coreSet.has(cp))

  const buffer = await fs.readFile(source)
  for (const [file, codepoints] of [
    [`iosevka-symbols-${weight}.woff2`, symbols],
    [`iosevka-${weight}.woff2`, core],
  ] as const) {
    const subset = await subsetFont(
      buffer,
      String.fromCodePoint(...codepoints),
      {
        targetFormat: 'woff2',
        keepFeatures: FEATURES,
      }
    )
    await fs.writeFile(path.join(OUT, file), subset)
    faces.push(fontFace(file, weight, codepoints))
  }
}

await fs.writeFile(
  path.join(OUT, 'iosevka.css'),
  `/* Generated by scripts/subset-iosevka.ts, do not edit. */\n\n${faces.join('\n')}`
)
