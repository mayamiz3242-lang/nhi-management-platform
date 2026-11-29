import { effect, inject, untracked } from '@angular/core';
import { AuthStore } from './auth.store';

/**
 * Calls `reset` whenever the signed-in user changes: sign-out, an ended session (401), or another
 * user signing in on the same tab. No user's data outlives their session (decision T1a). Only the
 * user id is tracked, so a reset that writes the store's own signals can't re-trigger the effect.
 */
export function resetOnUserChange(reset: () => void): void {
  const auth = inject(AuthStore);
  let previous: string | null | undefined;
  effect(() => {
    const userId = auth.user()?.id ?? null;
    untracked(() => {
      if (previous !== undefined && userId !== previous) {
        reset();
      }
      previous = userId;
    });
  });
}
