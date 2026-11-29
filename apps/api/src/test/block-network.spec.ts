describe('network blocker (K2a)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('makes an unstubbed fetch fail instead of reaching the network', () => {
    expect(() => fetch('https://acme.atlassian.net/rest/api/3/myself')).toThrow(
      'Unexpected network call in a test: https://acme.atlassian.net/rest/api/3/myself',
    );
  });

  it('lets a test stub fetch, and is back in place after the stub is removed', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}'));
    await expect(fetch('https://acme.atlassian.net')).resolves.toBeInstanceOf(Response);

    vi.unstubAllGlobals();
    expect(() => fetch('https://acme.atlassian.net')).toThrow('Unexpected network call in a test');
  });
});
