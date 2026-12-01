import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendationEmail } from '../lib/recommendation-email.js';

test('email preserves the existing ranking, explanations, links and fallback label', () => {
  const results = ['First Club', 'Second Club'].map((name, i) => ({
    club: { name, officialUrl: `https://example.org/club-${i}` }, score: 70 - i,
    explanation: 'Matches your interest in service.', warnings: ['Check membership costs.'],
  }));
  const email = recommendationEmail(results, { message: 'Non-AI matching', scoreNote: 'Estimates only.' });
  assert.ok(email.text.indexOf('First Club') < email.text.indexOf('Second Club'));
  assert.match(email.text, /70% estimated non-AI compatibility/);
  assert.match(email.text, /Matches your interest in service/);
  assert.match(email.text, /https:\/\/example.org\/club-1/);
  assert.match(email.text, /Check membership costs/);
  assert.match(email.text, /Non-AI matching/);
  assert.match(email.text, /Estimates only/);
  assert.throws(() => recommendationEmail([]));
  assert.throws(() => recommendationEmail([{ ...results[0], club: { name: 'Bad', officialUrl: 'javascript:alert(1)' } }]));
});
