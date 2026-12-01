// Shared text format for an email containing the user's existing matches.
export function recommendationEmail(results, { message = '', scoreNote = '' } = {}) {
  if (!Array.isArray(results) || !results.length) throw new Error('No recommendations to email.');
  const lines = ['Your Club Sorting Hat recommendations', '', message, scoreNote, ''];
  for (const [index, result] of results.entries()) {
    const club = result.club;
    const url = new URL(club.officialUrl);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid club link.');
    lines.push(`${index + 1}. ${club.name}`, `${result.score}% estimated ${result.assessment ? 'AI' : 'non-AI'} compatibility`,
      result.explanation || '', ...((result.warnings || []).map(warning => `Note: ${warning}`)), url.href, '');
  }
  lines.push('These are saved recommendations from your quiz. Club details may change; check official pages before joining.',
    'Compatibility scores are estimates, not guarantees.', '',
    'Club Sorting Hat is an independent student project, not an official Penn State site.');
  return { subject: 'Your Club Sorting Hat recommendations', text: lines.filter(line => line !== undefined).join('\n') };
}
