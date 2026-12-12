import { describe, expect, it } from 'vitest';
import { SENSITIVE_KINDS } from '../../src/builds/sensitive.js';
import { startIssueFacts, uiMessages } from '../../src/i18n/ui.js';

// Phase 13, M2 (review, minor): the page's `SensitiveKindUi` copies
// `SENSITIVE_KINDS`; every kind has its text in both languages and reads
// back from a start's problem.

describe('the page\'s names of the sensitive kinds', () => {
  it.each(SENSITIVE_KINDS)('%s is named in English and Spanish', (kind) => {
    expect(uiMessages.en.buildSensitive(kind)).toMatch(/\S/);
    expect(uiMessages.es.buildSensitive(kind)).toMatch(/\S/);
    expect(startIssueFacts({ key: 'workerSensitive', n: 1, sensitive: kind })?.sensitive).toBe(kind);
  });

  it('a kind the page does not know is dropped', () => {
    expect(startIssueFacts({ key: 'workerSensitive', n: 1, sensitive: 'other' })?.sensitive).toBeUndefined();
  });
});
