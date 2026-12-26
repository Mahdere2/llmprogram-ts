import { createApp, parsePort } from '../src/web';

describe('Web Module', () => {
  it('should create an express app', () => {
    const app = createApp();
    expect(app).toBeDefined();
    expect(typeof app).toBe('function'); // Express app is a function
  });
});

describe('parsePort', () => {
  it.each([1, 8080, 65535])('accepts port %i', (port) => {
    expect(parsePort(String(port))).toBe(port);
  });

  it.each(['abc', '0', '70000', '65536', '-1', '12.5', '80abc', '1e3', ''])(
    'rejects %j instead of starting the server',
    (value) => {
      expect(() => parsePort(value)).toThrow(`invalid port: ${value}`);
    }
  );
});
