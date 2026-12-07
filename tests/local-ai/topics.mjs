// Run: node --test tests/local-ai/topics.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
const filename = path.resolve('lib/local-ai/topics.ts')
const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const mod = new Module(filename)
mod._compile(source, filename)
const { validateInput, parseTopics, generateTopics } = mod.exports
const topics = [1, 2, 3].map(i => ({ title: `Тема ${i}`, goal: 'Цель', result: 'Прототип', rationale: 'Соответствует специальности' }))
const success = (content = JSON.stringify({ topics })) => new Response(JSON.stringify({ done: true, done_reason: 'stop', message: { content } }), { status: 200 })
test('reject oversized and non-string inputs; empty and whitespace are allowed', () => {
  for (const value of ['', ' ', 'x'.repeat(601), null, {}]) {
    if (value === '' || value === ' ') assert.equal(validateInput(value), value.trim())
    else assert.throws(() => validateInput(value))
  }
})
test('require exactly three complete distinct topics', () => {
  assert.deepEqual(parseTopics({ topics }), topics)
  for (const value of [null, { topics: topics.slice(1) }, { topics: [topics[0], topics[0], topics[2]] }, { topics: [{ title: 'x' }, ...topics.slice(1)] }]) assert.throws(() => parseTopics(value))
})
test('request uses bounded context, schema and untrusted input as data', async () => {
  const result = await generateTopics('Анализ баскетбольных матчей', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/chat')
    const body = JSON.parse(options.body)
    assert.equal(body.options.num_ctx, 2048)
    assert.equal(body.format.properties.topics.minItems, 3)
    assert.equal(body.stream, false)
    assert.ok(body.messages[0].content.includes('непосредственно решать задачу'))
    assert.equal(JSON.parse(body.messages[1].content).direction, 'Анализ баскетбольных матчей')
    assert.ok(options.signal)
    return success()
  })
  assert.equal(result.topics.length, 3)
  assert.equal(result.promptVersion, 'local-topics-v4')
})
test('provider errors are not returned as successful results', async () => {
  await assert.rejects(generateTopics('Компьютерное зрение', async () => new Response('internal', { status: 500 })))
})
test('invalid JSON is rejected', async () => {
  await assert.rejects(generateTopics('Компьютерное зрение', async () => success('not json')))
})
test('truncated output is rejected', async () => {
  await assert.rejects(generateTopics('Компьютерное зрение', async () => new Response(JSON.stringify({ done: true, done_reason: 'length', message: { content: JSON.stringify({ topics }) } }))))
})
