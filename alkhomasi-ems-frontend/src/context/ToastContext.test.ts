import { afterEach, describe, expect, it } from 'vitest';
import { sharesMessage, toast, toastManager, type ToastMessage } from './ToastContext';

function capture(fn: () => void): ToastMessage[] {
  const seen: ToastMessage[] = [];
  const off = toastManager.subscribe((e) => { if (e.type === 'ADD') seen.push(e.toast); });
  fn();
  off();
  return seen;
}

describe('toast()', () => {
  afterEach(() => toast.dismiss());

  it('keeps the type and message of an options object', () => {
    // The shape `addToast({ title, message, type })` passes through.
    const [t] = capture(() => toast({ title: 'Decision not recorded', message: 'The server refused it.', type: 'error' }));
    expect(t.type).toBe('error');
    expect(t.title).toBe('Decision not recorded');
    expect(t.description).toBe('The server refused it.');
  });

  it('an explicit type argument still wins, and a bare string is info', () => {
    expect(capture(() => toast({ title: 'x', type: 'error' }, 'success'))[0].type).toBe('success');
    expect(capture(() => toast('Plain'))[0].type).toBe('info');
    expect(capture(() => toast.error('Failed'))[0].type).toBe('error');
  });
});

describe('sharesMessage', () => {
  it('matches the API toast (server message as title) with the screen toast (same message as description)', () => {
    expect(sharesMessage({ title: 'A reason is required.' }, { title: 'Decision not recorded', description: 'A reason is required.' })).toBe(true);
    expect(sharesMessage({ title: 'Saved' }, { title: 'Other', description: 'Different' })).toBe(false);
    expect(sharesMessage({ title: '', description: '' }, { title: '', description: '' })).toBe(false);
  });
});
