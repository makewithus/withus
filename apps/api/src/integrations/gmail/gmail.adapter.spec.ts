import { GmailAdapter } from './gmail.adapter';

describe('GmailAdapter OAuth return address (web vs mobile)', () => {
  const makeAdapter = (env: Record<string, string | undefined>) => {
    const config = {
      get: jest.fn((key: string) => env[key]),
      getOrThrow: jest.fn((key: string) => {
        if (env[key] === undefined) throw new Error(`missing ${key}`);
        return env[key];
      }),
    };
    return new GmailAdapter({} as any, {} as any, config as any);
  };
  const baseEnv = {
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'secret',
    GOOGLE_REDIRECT_URI:
      'https://withus.example.com/settings/integrations/oauth/callback',
    APP_URL: 'https://withus.example.com/',
  };
  const redirectOf = (url: string) =>
    new URL(url).searchParams.get('redirect_uri');

  it('web flow keeps GOOGLE_REDIRECT_URI (unchanged behaviour)', () => {
    const adapter = makeAdapter(baseEnv);
    expect(redirectOf(adapter.buildAuthorizationUrl('s'))).toBe(
      baseEnv.GOOGLE_REDIRECT_URI,
    );
    expect(
      redirectOf(adapter.buildAuthorizationUrl('s', { mobile: false })),
    ).toBe(baseEnv.GOOGLE_REDIRECT_URI);
  });

  it('mobile flow uses <APP_URL>/m/oauth-callback.html', () => {
    const adapter = makeAdapter(baseEnv);
    expect(
      redirectOf(adapter.buildAuthorizationUrl('s', { mobile: true })),
    ).toBe('https://withus.example.com/m/oauth-callback.html');
  });

  it('GOOGLE_MOBILE_REDIRECT_URI overrides the default', () => {
    const adapter = makeAdapter({
      ...baseEnv,
      GOOGLE_MOBILE_REDIRECT_URI: 'https://other.example.com/m/cb.html',
    });
    expect(
      redirectOf(adapter.buildAuthorizationUrl('s', { mobile: true })),
    ).toBe('https://other.example.com/m/cb.html');
  });

  it('refuses a mobile flow without an https APP_URL', () => {
    expect(() =>
      makeAdapter({
        ...baseEnv,
        APP_URL: 'http://localhost:3000',
      }).buildAuthorizationUrl('s', {
        mobile: true,
      }),
    ).toThrow('Mobile OAuth return address is not configured');
    expect(() =>
      makeAdapter({ ...baseEnv, APP_URL: undefined }).buildAuthorizationUrl(
        's',
        { mobile: true },
      ),
    ).toThrow();
  });

  it('token exchange sends the same return address that started the flow', async () => {
    const realFetch = global.fetch;
    const bodies: string[] = [];
    global.fetch = jest.fn(async (_url: any, init: any) => {
      bodies.push(String(init?.body ?? ''));
      return { ok: false, status: 400, text: async () => 'stop' } as any;
    }) as any;
    try {
      const adapter = makeAdapter(baseEnv);
      await expect(
        adapter.exchangeCodeAndStore('org', 'user', 'code'),
      ).rejects.toThrow();
      await expect(
        adapter.exchangeCodeAndStore('org', 'user', 'code', { mobile: true }),
      ).rejects.toThrow();
      expect(new URLSearchParams(bodies[0]).get('redirect_uri')).toBe(
        baseEnv.GOOGLE_REDIRECT_URI,
      );
      expect(new URLSearchParams(bodies[1]).get('redirect_uri')).toBe(
        'https://withus.example.com/m/oauth-callback.html',
      );
    } finally {
      global.fetch = realFetch;
    }
  });
});
