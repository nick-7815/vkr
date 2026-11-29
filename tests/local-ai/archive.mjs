import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
function compile(file, deps = {}) {
 const filename = path.resolve(file), mod = new Module(filename)
 mod.require = name => { if (name in deps) return deps[name]; throw new Error(`Unexpected dependency: ${name}`) }
 mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
 return mod.exports
}
const context = compile('lib/local-ai/context.ts')
const archive = compile('lib/local-ai/archive.ts', { './context': context })
test('archive validates status, year, title and description lengths', () => {
 const r = archive.validateArchiveRow({ title: 'Анализ движения игроков' })
 assert.equal(r.status, 'proposed'); assert.equal(r.year, null)
 for (const v of [{ title: 'X' }, { title: 'Название темы', year: 'abc' }, { title: 'Название темы', year: 2200 }, { title: 'Название темы', status: 'invented' }, { title: 'Название темы', description: 'x'.repeat(1001) }]) assert.throws(() => archive.validateArchiveRow(v))
})
test('archive deduplicates CSV and existing titles after normalization', () => {
 const rows = ['Учёт студентов', 'Учет: студентов!', 'Анализ матчей'].map(title => archive.validateArchiveRow({ title }))
 const result = archive.deduplicateArchive(rows, ['УЧЕТ СТУДЕНТОВ'])
 assert.equal(result.accepted.length, 1); assert.equal(result.skipped, 2)
})
test('explicit empty history selection is retained and too many IDs rejected', () => {
 const r = { teacherId: 't', cycleId: '', specialty: 'Информатика', profile: '', direction: '', historyIds: [] }
 assert.deepEqual(context.validateRequest(r).historyIds, [])
 assert.throws(() => context.validateRequest({ ...r, historyIds: Array(6).fill('a') }))
})
