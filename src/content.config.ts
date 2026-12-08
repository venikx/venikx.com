import { defineCollection, reference, type SchemaContext } from 'astro:content'
import { glob } from 'astro/loaders'
import { z } from 'astro/zod'

import { orgLoader } from './lib/astro-org'
import { braindumpLoader } from './lib/braindump'
import { orgOptions } from './lib/org-options'
import { replaceOrgLinks } from './lib/plugins'

const post = ({ image }: SchemaContext) =>
  z.object({
    title: z.string(),
    description: z.string(),
    cover: z.optional(image()),
    filetags: z.string().transform((f) => f.split(':').filter((f) => !!f)),
  })

const orgDateToDate = (d: string): Date =>
  new Date(d.slice(1, -1).split(' ')[0] as string)

const blog = defineCollection({
  loader: orgLoader({
    ...orgOptions,
    uniorgPlugins: [replaceOrgLinks],
    base: './src/content/blog',
  }),
  schema: (ctx) =>
    post(ctx).extend({
      draft: z.optional(
        z
          .enum(['t', 'true', 'nil', 'false'])
          .transform((v) => v === 't' || v === 'true')
      ),
      created: z.string().transform(orgDateToDate),
      modified: z.string().transform(orgDateToDate),
    }),
})

const interactive = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/interactive' }),
  schema: (ctx) =>
    post(ctx).extend({
      draft: z.optional(z.boolean()),
      created: z.coerce.date(),
      modified: z.optional(z.coerce.date()),
    }),
})

const authors = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/authors' }),
  schema: z.object({
    name: z.string(),
    socials: z.object({
      email: z.string(),
      github: z.string(),
      linkedin: z.string(),
    }),
  }),
})

const braindump = defineCollection({
  loader: braindumpLoader(),
  schema: z.object({
    title: z.string(),
    filetags: z.array(z.string()),
    created: z.string().transform(orgDateToDate).optional(),
    modified: z.string().transform(orgDateToDate),
    description: z.string().optional(),
    backlinks: z.array(reference('braindump')),
  }),
})

export const collections = { blog, interactive, authors, braindump }
