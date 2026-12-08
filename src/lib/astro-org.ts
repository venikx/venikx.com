import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Loader } from 'astro/loaders'
import type { Root as AstRoot } from 'hast'
import { visit } from 'unist-util-visit'
import { VFile } from 'vfile'
import { unified, type PluggableList } from 'unified'
import rehypeStringify from 'rehype-stringify'

import uniorg from 'uniorg-parse'
import uniorg2rehype, {
  type Options as UniorgRehypeOptions,
} from 'uniorg-rehype'
import { extractKeywords } from 'uniorg-extract-keywords'
import { uniorgSlug } from 'uniorg-slug'
import { visitIds } from 'orgast-util-visit-ids'
import type { OrgData } from 'uniorg'

declare module 'vfile' {
  interface DataMap {
    astro: {
      frontmatter: Record<string, string | undefined>
      ids?: Record<string, string>
    }
  }
}

export type Options = {
  uniorgPlugins?: PluggableList
  uniorgRehypeOptions?: UniorgRehypeOptions
  rehypePlugins?: PluggableList
}

export function createOrgProcessor(options: Options = {}) {
  const uniorgPlugins: PluggableList = [
    initFrontmatter,
    [extractKeywords, { name: 'keywords' }],
    keywordsToFrontmatter,
    uniorgSlug,
    saveIds,
    ...(options.uniorgPlugins ?? []),
  ]

  const rehypePlugins: PluggableList = [...(options.rehypePlugins ?? [])]

  const uniorgToHast = unified()
    .use(uniorg)
    .use(uniorgPlugins)
    .use(uniorg2rehype, options.uniorgRehypeOptions ?? {})
    .use(lintAccessibility)

  const hastToHtml = unified().use(rehypePlugins).use(rehypeStringify)

  return {
    async toHast(f: VFile) {
      return uniorgToHast.run(uniorgToHast.parse(f) as OrgData, f)
    },
    async toHtml(hast: AstRoot, f: VFile) {
      const imagePaths = collectLocalImagePaths(hast)
      markImagesForOptimization(hast)

      const tree = await hastToHtml.run(hast, f)
      const html = hastToHtml.stringify(tree as AstRoot, f)

      return { html, imagePaths }
    },
  }
}

// Ids match Astro's glob loader: `foo/index.org` is `foo`, `foo/bar.org` is
// `foo/bar`.
export function orgLoader({
  base,
  ...options
}: Options & { base: string }): Loader {
  const processor = createOrgProcessor(options)

  return {
    name: 'org',
    async load({ store, parseData, config, watcher, logger }) {
      const root = fileURLToPath(config.root)
      const dir = path.resolve(root, base)

      async function sync() {
        const names = (await fs.readdir(dir, { recursive: true })).filter(
          (name) => name.endsWith('.org')
        )

        store.clear()
        for (const name of names) {
          const filePath = path.join(dir, name)
          const file = new VFile({
            path: filePath,
            value: await fs.readFile(filePath, 'utf-8'),
          })
          const { html, imagePaths } = await processor.toHtml(
            await processor.toHast(file),
            file
          )
          file.messages.forEach((m) => logger.warn(`${name}: ${m.reason}`))
          const id = name.replace(/\.org$/, '').replace(/(^|\/)index$/, '')

          store.set({
            id,
            data: await parseData({
              id,
              data: file.data.astro?.frontmatter ?? {},
              filePath,
            }),
            filePath: path.relative(root, filePath),
            rendered: { html, metadata: { imagePaths } },
            assetImports: imagePaths,
          })
        }
      }

      await sync()
      watcher?.on('all', (_event, changed) => {
        if (changed.startsWith(dir) && changed.endsWith('.org')) {
          sync().catch((error) => logger.error(String(error)))
        }
      })
    },
  }
}

function initFrontmatter() {
  return transformer

  function transformer(_tree: unknown, file: VFile) {
    if (!file.data.astro) {
      file.data.astro = { frontmatter: {} }
    }
  }
}

function keywordsToFrontmatter() {
  return transformer

  function transformer(_tree: unknown, file: any) {
    file.data.astro.frontmatter = {
      ...file.data.astro.frontmatter,
      ...file.data.keywords,
    }
  }
}

function saveIds() {
  return transformer

  function transformer(tree: OrgData, file: any) {
    const astro = file.data.astro
    const ids = astro.ids || (astro.ids = {})

    visitIds(tree, (id, node) => {
      if (node.type === 'org-data') {
        ids['id:' + id] = ''
      } else if (node.type === 'section') {
        const headline = node.children[0] as any
        const data: any = (headline.data = headline.data || {})
        if (!data?.hProperties?.id) {
          // NOTE: The headline doesn't have an html id assigned.
          //
          // Assign an html id property based on org id property, so the links
          // are not broken.
          data.hProperties = data.hProperties || {}
          data.hProperties.id = id
        }

        ids['id:' + id] = '#' + data?.hProperties?.id
      }
    })
  }
}

// Org has no alt text unless `#+attr_html: :alt` is set, headings skip levels
// when the outline does, and a list takes the type of its first item, so flag
// all three while writing.
function lintAccessibility() {
  return function (tree: AstRoot, file: VFile) {
    let level = 0
    visit(tree, 'element', (node) => {
      if (node.tagName === 'img' && node.properties.alt === undefined) {
        file.message(`image "${node.properties.src}" has no alt text`)
      }
      const descriptive = node.tagName === 'dl'
      if (
        ['dl', 'ul', 'ol'].includes(node.tagName) &&
        node.children.some(
          (c) => c.type === 'element' && descriptive === (c.tagName === 'li')
        )
      ) {
        file.message(`list mixes "term ::" items with plain items`)
      }
      const heading = /^h([1-6])$/.exec(node.tagName)?.[1]
      if (!heading) return
      if (Number(heading) > level + 1) {
        file.message(`heading skips from h${level} to h${heading}`)
      }
      level = Number(heading)
    })
  }
}

function isLocalImage(src: string): boolean {
  try {
    new URL(src)
    return false
  } catch {
    return !src.startsWith('/')
  }
}

function collectLocalImagePaths(tree: AstRoot): string[] {
  const paths: string[] = []

  visit(tree, 'element', (node) => {
    if (
      node.tagName === 'img' &&
      typeof node.properties?.src === 'string' &&
      isLocalImage(node.properties.src)
    ) {
      paths.push(decodeURI(node.properties.src))
    }
  })

  return paths
}

// Replaces <img src="./foo.png" alt="bar"> with
// <img __ASTRO_IMAGE_='{"src":"./foo.png","alt":"bar","index":0}'>
// so Astro's content layer image pipeline picks them up.
function markImagesForOptimization(tree: AstRoot) {
  const occurrenceMap = new Map<string, number>()
  let first = true

  visit(tree, 'element', (node) => {
    if (
      node.tagName === 'img' &&
      typeof node.properties?.src === 'string' &&
      isLocalImage(node.properties.src)
    ) {
      const src = decodeURI(node.properties.src)
      const index = occurrenceMap.get(src) || 0
      occurrenceMap.set(src, index + 1)

      // The prose column is 704px wide (max-w-3xl minus px-8), so ship
      // widths for it instead of the source size. SVGs scale on their own.
      const responsive = src.endsWith('.svg')
        ? {}
        : {
            widths: [480, 704, 1056, 1408],
            sizes: '(min-width: 768px) 704px, calc(100vw - 4rem)',
          }
      // The first image is often in the initial viewport and the LCP, so
      // don't make the browser wait for layout to discover it.
      const loading = first ? { loading: 'eager' } : {}
      first = false
      const imageProps = {
        ...node.properties,
        ...responsive,
        ...loading,
        src,
        index,
      }
      node.properties = {
        __ASTRO_IMAGE_: JSON.stringify(imageProps),
      }
    }
  })
}
