// Assigned directly, not with vi.stubGlobal: each test's vi.unstubAllGlobals() then restores this
// blocker instead of the real fetch, so a forgotten stub fails instead of reaching the internet (K2a).
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input);
  throw new Error(`Unexpected network call in a test: ${url}`);
};
