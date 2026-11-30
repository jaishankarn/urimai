// Check of the word-timing estimate. The website has no test framework, so this runs on Node alone:
//   node src/speaking.check.mjs
import assert from 'node:assert/strict'
import { fractionOf, weight, wordAt, wordsOf } from './speaking.ts'

const line = 'You may get ₹1,200 a month. Officials decide.'
const words = wordsOf(line)
assert.equal(words.join(' '), line, 'splitting loses nothing')

// The whole clip is covered, in order, and every word gets a turn.
assert.equal(wordAt(words, 0), 0)
assert.equal(wordAt(words, 1), words.length - 1)
const seen = Array.from({ length: 1001 }, (_, i) => wordAt(words, i / 1000))
assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'never steps back')
assert.equal(new Set(seen).size, words.length, 'no word is jumped over')

// An amount is said in many words, and a voice pauses after a sentence: both take longer.
assert.ok(weight('₹1,200') > weight('month'))
assert.ok(weight('month.') > weight('month,') && weight('month,') > weight('month'))
// Tamil is counted in letters as read, not in code points: these are three letters (உ, ரி, மை).
assert.equal(weight('உரிமை'), 3)

// The clip's own length gives the position; quiet at each end is not part of the words.
assert.equal(fractionOf(0, 4), 0)
assert.equal(fractionOf(4, 4), 1)
assert.ok(fractionOf(2, 4) > 0.4 && fractionOf(2, 4) < 0.6)
// With no usable length there is no estimate: only the whole message is then highlighted.
for (const duration of [Number.NaN, Number.POSITIVE_INFINITY, 0, 0.2]) assert.equal(fractionOf(1, duration), null)

console.log('speaking.check: ok')
