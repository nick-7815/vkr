import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import fs from 'node:fs'
import path from 'node:path'
import Module from 'node:module'
function compile(file, deps = {}) {
 const filename = path.resolve(file)
 const mod = new Module(filename)
 mod.require = name => { if (name in deps) return deps[name]; throw new Error(`Unexpected dependency: ${name}`) }
 mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
 return mod.exports
}
const helpers = compile('lib/local-ai/context.ts')
const input = { teacherId: 't1', cycleId: 'c1', specialty: 'Информатика', profile: '', direction: '' }
const topic = { title: 'Анализ движения игроков', goal: 'Исследовать движение', result: 'Прототип', rationale: 'По профилю' }
function harness(rows, { role = 'supervisor', active = true, visibility = true, settingsError = null, archiveError = null } = {}) {
 const queries = []; const calls = []; const saves = []
 const db = { auth: { getUser: async () => ({ data: { user: { id: 't1' } } }) }, from(table) {
  const filters = []; queries.push({ table, filters })
  const chain = new Proxy({}, { get(_, name) {
   if (name === 'then') return (resolve, reject) => Promise.resolve(rows.shift() ?? { data: null, error: { message: 'missing fixture' } }).then(resolve, reject)
   return (...args) => { filters.push([name, ...args]); return chain }
  } })
  return chain
 } }
 // First profile lookup on each authorize call.
 const original = db.from
 db.from = function(table) {
  if (table === 'ai_teacher_settings') rows.unshift(settingsError ? { data: null, error: settingsError } : { data: { enabled: visibility } })
  if (table === 'ai_topic_history') rows.unshift(archiveError ? { data: null, error: archiveError } : { data: [] })
  if (table === 'profiles' && rows[0] === 'auth') { rows.shift(); rows.unshift({ data: { role, is_active: active } }) }
  return original.call(this, table)
 }
 const actions = compile('app/supervisor/ai-topics/actions.ts', {
  '@/lib/supabase/server': { createClient: async () => db },
  '@/lib/local-ai/context': helpers,
  '@/lib/local-ai/topics': { generateTopics: async (...args) => { calls.push(args); return { topics: [topic, { ...topic, title: 'Другой объект анализа' }, { ...topic, title: 'Программный каталог источников' }], model: 'mock', promptVersion: 'test', latencyMs: 1 } } },
  '@/app/supervisor/topics/actions': { createTopic: async data => { saves.push(data); return { success: true } } },
 })
 return { actions, calls, queries, saves }
}
const row = data => ({ data })
const teacher = row({ id: 't1', full_name: 'Преподаватель' })
const cycle = row({ id: 'c1' })
test('normalization blocks punctuation, spacing, case and ё variants', () => {
 assert.ok(helpers.exactDuplicate('УЧЁТ: студентов!', ['Учет студентов']))
 assert.equal(helpers.exactDuplicate('Новая задача', ['Учет студентов']), undefined)
})
test('history selection ranks relevance and caps to five', () => {
 const history = Array.from({ length: 10 }, (_, i) => ({ id: String(i), title: i === 9 ? 'Анализ баскетбольных матчей' : `Обработка сигналов ${i}`, cycle_id: 'old' }))
 const selected = helpers.selectHistory(history, 'баскетбольных')
 assert.equal(selected.length, 5); assert.equal(selected[0].id, '9')
})
test('no history generates by specialty without fictional teacher interests', async () => {
 const h = harness(['auth', teacher, cycle, row([]), row([])])
 const r = await h.actions.suggestTopics(input)
 assert.equal(r.ok, true); assert.equal(r.mode, 'specialty'); assert.deepEqual(h.calls[0][2].history, [])
 assert.equal(h.calls[0][2].specialty, input.specialty)
})
test('history comes from closed cycles for selected teacher', async () => {
 const h = harness(['auth', teacher, cycle, row([{ id: 'old' }]), row([{ id: 'h1', title: 'Распознавание игроков', cycle_id: 'old' }]), row([])])
 const r = await h.actions.suggestTopics(input)
 assert.equal(r.ok, true); assert.equal(r.mode, 'history'); assert.deepEqual(h.calls[0][2].history, ['Распознавание игроков'])
 assert.ok(h.queries.some(q => q.table === 'cycles' && q.filters.some(f => f[0] === 'eq' && f[1] === 'status' && f[2] === 'closed')))
 assert.ok(h.queries.some(q => q.table === 'topics' && q.filters.some(f => f[0] === 'eq' && f[1] === 'supervisor_id' && f[2] === 't1')))
})
test('database failure is not treated as missing history', async () => {
 const h = harness(['auth', teacher, cycle, { error: { message: 'connection error' } }])
 const r = await h.actions.suggestTopics(input)
 assert.equal(r.ok, false); assert.equal(h.calls.length, 0)
})
test('supervisor cannot generate for another teacher; inactive user denied', async () => {
 const h = harness(['auth']); assert.equal((await h.actions.suggestTopics({ ...input, teacherId: 't2' })).ok, false); assert.equal(h.calls.length, 0)
 const inactive = harness(['auth'], { active: false }); assert.equal((await inactive.actions.suggestTopics(input)).ok, false)
})
test('save rechecks duplicates and never calls existing writer for duplicate', async () => {
 const h = harness(['auth', teacher, cycle, row([]), row([{ title: topic.title.toUpperCase() }])])
 assert.equal((await h.actions.saveSuggestedTopic(input, topic, true)).ok, false); assert.equal(h.saves.length, 0)
})
test('valid own topic saved through existing writer with specialty', async () => {
 const h = harness(['auth', teacher, cycle, row([]), row([])])
 const r = await h.actions.saveSuggestedTopic(input, topic, true)
 assert.equal(r.ok, true); assert.equal(h.saves[0].supervisor_id, 't1'); assert.match(h.saves[0].description, /Информатика/)
})
test('deputy cannot bypass existing save policy', async () => {
 const h = harness(['auth', teacher, cycle, row([]), row([])], { role: 'deputy' })
 assert.equal((await h.actions.saveSuggestedTopic(input, topic, true)).ok, false); assert.equal(h.saves.length, 0)
})

test('hidden teacher cannot be selected by direct action call', async () => {
 const h = harness(['auth', teacher], { visibility: false }); const r = await h.actions.suggestTopics(input); assert.equal(r.ok, false); assert.equal(h.calls.length, 0)
})
test('forged history IDs stop generation', async () => {
 const h = harness(['auth', teacher, cycle, row([]), row([])]); const r = await h.actions.suggestTopics({ ...input, historyIds: ['foreign'] }); assert.equal(r.ok, false); assert.equal(h.calls.length, 0)
})

test('absent optional tables still allow specialty generation and saving', async () => {
 const options = { settingsError: { code: 'PGRST205' }, archiveError: { code: '42P01' } }
 const h = harness(['auth', teacher, cycle, row([]), row([])], options)
 const r = await h.actions.suggestTopics(input)
 assert.equal(r.ok, true); assert.equal(r.mode, 'specialty'); assert.ok(r.archiveWarning)
 const save = harness(['auth', teacher, cycle, row([]), row([])], options)
 assert.equal((await save.actions.saveSuggestedTopic(input, topic, true)).ok, true)
})
test('permission errors in optional tables do not silently erase history', async () => {
 const h = harness(['auth', teacher], { settingsError: { code: '42501' } })
 assert.equal((await h.actions.suggestTopics(input)).ok, false); assert.equal(h.calls.length, 0)
 const archive = harness(['auth', teacher, cycle, row([])], { archiveError: { code: '42501' } })
 assert.equal((await archive.actions.suggestTopics(input)).ok, false); assert.equal(archive.calls.length, 0)
})
test('options form is available without settings table', async () => {
 const h = harness(['auth', row([{ id: 't1', full_name: 'Руководитель' }]), row([])], { settingsError: { code: 'PGRST205' } })
 const r = await h.actions.loadAiOptions()
 assert.equal(r.ok, true); assert.equal(r.teachers.length, 1); assert.ok(r.warning)
})
test('default exclusions apply before migration; explicit setting can override', () => {
 assert.equal(helpers.teacherVisible('Леонтьев'), false)
 assert.equal(helpers.teacherVisible('Поляков Игорь Николаевич'), false)
 assert.equal(helpers.teacherVisible('Другой преподаватель'), true)
 assert.equal(helpers.teacherVisible('Леонтьев', true), true)
 assert.equal(helpers.optionalTableMissing({ code: '42501' }), false)
})
