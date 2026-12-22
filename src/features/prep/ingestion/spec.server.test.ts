import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { creatureJsonSchema } from '../../../schemas/ingestion'
import { validateCreatureImport } from '../../../schemas/import'
import { buildIngestionPrompt, buildIngestionSpec, INGESTION_SPEC_TITLE } from './spec'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..')
const docPath = join(root, 'docs/ingestion-spec-v1.md')

function jsonBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => m[1]!)
}

describe('ingestion spec', () => {
  it('docs/ingestion-spec-v1.md matches the generator (UPDATE_INGESTION_SPEC=1 rewrites it)', () => {
    const expected = buildIngestionSpec()
    if (process.env.UPDATE_INGESTION_SPEC === '1') writeFileSync(docPath, expected)
    expect(readFileSync(docPath, 'utf8')).toBe(expected)
  })

  it('embeds the current validator schema and only examples the validator accepts', () => {
    const blocks = jsonBlocks(buildIngestionSpec())
    const schema = blocks.at(-1)!
    expect(JSON.parse(schema)).toEqual(creatureJsonSchema())
    const examples = blocks.slice(0, -1)
    expect(examples).toHaveLength(4)
    for (const ex of examples) expect(validateCreatureImport(ex).ok).toBe(true)
  })

  it('the copyable prompt carries the version, schema, safety rules and a valid example', () => {
    const prompt = buildIngestionPrompt()
    expect(prompt).toContain(INGESTION_SPEC_TITLE)
    expect(prompt).toContain(JSON.stringify(creatureJsonSchema()))
    expect(prompt).toContain('untrusted DATA')
    expect(prompt).toMatch(/Never look up, recommend, complete or\s+invent/)
    const example = /## Example output[^\n]*\n\n(.*)\n/.exec(prompt)![1]!
    expect(validateCreatureImport(example).ok).toBe(true)
  })
})
