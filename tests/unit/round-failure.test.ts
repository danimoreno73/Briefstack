import { describe, expect, it } from 'vitest';
import { formatError } from '../../src/i18n/errors.js';
import { hideSecrets, resultError, roundFailedError, StderrTail, STDERR_KEEP_CHARS, STDERR_LINES, STDERR_MAX_CHARS, stderrLines } from '../../src/tasks/roundFailure.js';

// Built at run time: nothing secret-looking in the repo.
const KEY = ['sk', 'test', 'q'.repeat(30)].join('-');

describe('roundFailure: why a round ended with no result (phase 12, step 42)', () => {
  it('takes the key out wherever it is, and redacts lines that look like a secret', () => {
    expect(hideSecrets(`token=${KEY} and again ${KEY}`, [KEY])).not.toContain(KEY);
    expect(hideSecrets('plain line', [KEY])).toBe('plain line');
  });

  it('keeps the last lines of stderr, at most 20 and 1200 characters, the empty ones left out', () => {
    const many = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n\n');
    const kept = stderrLines(many, []) ?? '';
    expect(kept.split('\n')).toHaveLength(STDERR_LINES);
    expect(kept.split('\n').at(-1)).toBe('line 49');
    const long = Array.from({ length: 10 }, (_, i) => `${i}${'x'.repeat(500)}`).join('\n');
    expect((stderrLines(long, []) ?? '').length).toBeLessThanOrEqual(STDERR_MAX_CHARS);
    expect(stderrLines('\n  \n', [])).toBeUndefined();
  });

  it('a tail that was cut drops its first line, which may hold the end of a secret', () => {
    const tail = new StderrTail();
    // Sized so that the kept end starts 10 characters into the key.
    const after = '\nthe last line\n';
    tail.push(`${'a'.repeat(STDERR_KEEP_CHARS)}${KEY.slice(0, 20)}`);
    tail.push(Buffer.from(`${KEY.slice(20)}${after}${'c'.repeat(STDERR_KEEP_CHARS + 10 - KEY.length - after.length)}`));
    const value = tail.value();
    expect(value).not.toContain(KEY.slice(10));
    expect(value.startsWith('the last line')).toBe(true);
  });

  it('describes a result that is not a success, and none that is', () => {
    expect(resultError({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' }, [])).toBeUndefined();
    expect(resultError({ type: 'result', result: 'Done.' }, [])).toBeUndefined();
    expect(resultError({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['a', 'b'] }, [])).toBe('error_during_execution, is_error true: a | b');
    expect(resultError({ type: 'result', subtype: 'success', is_error: true, api_error_status: 401, result: `bad key ${KEY}` }, [KEY])).toBe('success, is_error true, API status 401: bad key [redacted]');
  });

  it('formats in both languages, with the parts it has', () => {
    const error = roundFailedError({ message: `exited ${KEY}`, exit: { code: null, signal: 'SIGKILL' }, init: false, stderr: 'boom\n', secrets: [KEY] });
    expect(error.params).toEqual({ message: 'exited [redacted]', exitCode: 'SIGKILL', init: false, stderr: 'boom' });
    expect(formatError(error, 'en')).toBe("Claude Code's session failed: exited [redacted]\nExit code: SIGKILL.\nClaude Code never started the session (no init message).\nThe last lines Claude Code wrote to stderr:\nboom");
    expect(formatError(roundFailedError({ init: true, result: 'r', stderr: '', secrets: [] }), 'es')).toBe('La sesión de Claude Code terminó sin ningún turno que saliera bien.\nSu último resultado: r');
  });
});
