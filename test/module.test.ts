import path from 'node:path';

import { jest } from '@jest/globals';
import { MatterbridgeEndpoint, PlatformConfig, PlatformMatterbridge } from 'matterbridge';
import { AnsiLogger, LogLevel } from 'matterbridge/logger';
import { VendorId } from 'matterbridge/matter';

// ── Mock ecovacs-deebot (must be done BEFORE dynamic import of module under test) ──

// Store all event callbacks for direct invocation in tests
const eventHandlers: Record<string, (...args: unknown[]) => void> = {};

// Handlers registered on the mock MQTT client (vacbot.ecovacs.client)
const mqttClientHandlers: Record<string, (...args: unknown[]) => void> = {};

const mockMqttClient = {
  on: jest.fn((event: string, cb: (...args: unknown[]) => void) => {
    mqttClientHandlers[event] = cb;
  }),
};

const mockVacbot = {
  connect: jest.fn(),
  ecovacs: { client: mockMqttClient },
  on: jest.fn((event: string, cb: (...args: unknown[]) => void) => {
    eventHandlers[event] = cb;
  }),
  once: jest.fn((event: string, cb: (...args: unknown[]) => void) => {
    // Treat once the same as on for test purposes (guard logic inside handlers)
    eventHandlers[event] = cb;
  }),
  off: jest.fn(),
  // Simulates ecovacs API responses synchronously for fetchSpotAreas
  run: jest.fn((command: string, ...args: unknown[]) => {
    if (command === 'GetMaps') {
      eventHandlers['CurrentMapMID']?.('test-map-mid');
    } else if (command === 'GetSpotAreas') {
      eventHandlers['MapSpotAreas']?.({ mapSpotAreas: [{ mapSpotAreaID: '0' }, { mapSpotAreaID: '1' }] });
    } else if (command === 'GetSpotAreaInfo') {
      const areaID = String(args[1]);
      eventHandlers['MapSpotAreaInfo']?.({ mapSpotAreaID: areaID, mapSpotAreaName: `Room ${areaID}` });
    }
  }),
  clean: jest.fn(),
  stop: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  charge: jest.fn(),
  disconnect: jest.fn(),
  disconnectAsync: jest.fn().mockResolvedValue(undefined),
};

// The X2 family canonical device class — matches the e6ofmn registry entry
const mockVacuumRecord = { did: 'test-did', name: 'Deebot X2', class: 'e6ofmn' };

const mockApi = {
  connect: jest.fn().mockResolvedValue(undefined),
  devices: jest.fn().mockResolvedValue([mockVacuumRecord]),
  getVacBot: jest.fn().mockReturnValue(mockVacbot),
  uid: 'test-uid',
  resource: 'test-resource',
  user_access_token: 'test-token',
};

// Build the mock EcoVacsAPI constructor with static methods attached
const MockEcoVacsAPI = Object.assign(
  jest.fn().mockImplementation(() => mockApi),
  {
    getDeviceId: jest.fn().mockReturnValue('device-id'),
    md5: jest.fn().mockImplementation((s: string) => `md5(${s})`),
    REALM: 'ecouser.net',
  },
);

// Use unstable_mockModule so Jest's ESM VM intercepts the import in platform.ts
jest.unstable_mockModule('ecovacs-deebot', () => ({
  EcoVacsAPI: MockEcoVacsAPI,
}));

// Dynamic import AFTER the mock is registered so the module under test sees the mock
const { default: initializePlugin, EcovacsPlatform, VacuumDevice, MODELS, DEFAULT_MODEL, resolveModel } = await import('../src/module.ts');

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockLog = {
  fatal: jest.fn((message: string, ...parameters: any[]) => {}),

  error: jest.fn((message: string, ...parameters: any[]) => {}),

  warn: jest.fn((message: string, ...parameters: any[]) => {}),

  notice: jest.fn((message: string, ...parameters: any[]) => {}),

  info: jest.fn((message: string, ...parameters: any[]) => {}),

  debug: jest.fn((message: string, ...parameters: any[]) => {}),
} as unknown as AnsiLogger;

const mockMatterbridge: PlatformMatterbridge = {
  systemInformation: {
    ipv4Address: '192.168.1.1',
    ipv6Address: 'fd78:cbf8:4939:746:a96:8277:346f:416e',
    osRelease: 'x.y.z',
    nodeVersion: '22.10.0',
  },
  rootDirectory: path.join('jest', 'EcovacsPlugin'),
  homeDirectory: path.join('jest', 'EcovacsPlugin'),
  matterbridgeDirectory: path.join('jest', 'EcovacsPlugin', '.matterbridge'),
  matterbridgePluginDirectory: path.join('jest', 'EcovacsPlugin', 'Matterbridge'),
  matterbridgeCertDirectory: path.join('jest', 'EcovacsPlugin', '.mattercert'),
  globalModulesDirectory: path.join('jest', 'EcovacsPlugin', 'node_modules'),
  matterbridgeVersion: '3.5.0',
  matterbridgeLatestVersion: '3.5.0',
  matterbridgeDevVersion: '3.5.0',
  bridgeMode: 'bridge',
  restartMode: '',
  aggregatorVendorId: VendorId(0xfff1),
  aggregatorVendorName: 'Matterbridge',
  aggregatorProductId: 0x8000,
  aggregatorProductName: 'Matterbridge aggregator',

  registerVirtualDevice: jest.fn(async (name: string, type: 'light' | 'outlet' | 'switch' | 'mounted_switch', callback: () => Promise<void>) => {}),
  addBridgedEndpoint: jest.fn(async (pluginName: string, device: MatterbridgeEndpoint) => {}),
  removeBridgedEndpoint: jest.fn(async (pluginName: string, device: MatterbridgeEndpoint) => {}),
  removeAllBridgedEndpoints: jest.fn(async (pluginName: string) => {}),
} as unknown as PlatformMatterbridge;

const mockConfig: PlatformConfig = {
  name: 'matterbridge-ecovacs-vacuum',
  type: 'DynamicPlatform',
  version: '1.0.0',
  username: 'test@example.com',
  password: 'testpassword',
  country: 'de',
  continent: 'eu',
  debug: false,
  unregisterOnShutdown: false,
};

const loggerLogSpy = jest.spyOn(AnsiLogger.prototype, 'log').mockImplementation((level: string, message: string, ...parameters: any[]) => {});

// Deterministic replacement for the platform's NodeStorage context — the real one
// persists to disk (jest/EcovacsPlugin) and would leak cached sessions across runs.
const mockContext = {
  get: jest.fn<any>().mockResolvedValue(undefined),
  set: jest.fn<any>().mockResolvedValue(undefined),
  remove: jest.fn<any>().mockResolvedValue(undefined),
  close: jest.fn<any>().mockResolvedValue(undefined), // called by the base class during onShutdown
};

// Fingerprint the platform computes for the mock config/device: md5 of username|country|deviceId
const SESSION_FINGERPRINT = 'md5(test@example.com|DE|device-id)';

// Point the storage mock at per-key values. The platform reads several keys
// (device ID, cached session), so a blanket mockResolvedValue would serve the
// same object for all of them.
const stubStorage = (values: Record<string, unknown>) => {
  mockContext.get.mockImplementation(async (key: string, defaultValue?: unknown) => (key in values ? values[key] : defaultValue));
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Matterbridge Ecovacs Plugin', () => {
  let instance: InstanceType<typeof EcovacsPlatform>;

  // The bridged X2 device created by the platform during onStart (typed loosely for private-field access).
  const device = (): any => (instance as any)?.vacuums?.get('test-did');

  // Attribute writes are queued one at a time rather than all fired at once, so
  // a single microtask no longer covers them — wait for the queue itself.
  const settle = async (): Promise<void> => {
    await Promise.resolve();
    await device()?.whenWritesSettled();
  };

  beforeAll(() => {
    // Use fake timers so setInterval/setTimeout don't leak; setImmediate stays real
    // so `await new Promise((r) => setImmediate(r))` still works in tests.
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  });

  afterAll(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.clearAllTimers();
    // Re-initialize mock implementations after clearAllMocks
    MockEcoVacsAPI.mockImplementation(() => mockApi);
    MockEcoVacsAPI.getDeviceId.mockReturnValue('device-id');
    MockEcoVacsAPI.md5.mockImplementation((s: string) => `md5(${s})`);
    // Like the real library, a successful connect() populates the session fields
    // (the cached-session path may have overwritten them with cached values first)
    mockApi.connect.mockImplementation(async () => {
      mockApi.uid = 'test-uid';
      mockApi.user_access_token = 'test-token';
    });
    mockApi.devices.mockResolvedValue([mockVacuumRecord]);
    mockApi.getVacBot.mockReturnValue(mockVacbot);
    mockMqttClient.on.mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
      mqttClientHandlers[event] = cb;
    });
    mockVacbot.on.mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
      eventHandlers[event] = cb;
    });
    mockVacbot.once.mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
      eventHandlers[event] = cb;
    });
    mockVacbot.off.mockImplementation(() => {});
    mockVacbot.run.mockImplementation((command: string, ...args: unknown[]) => {
      if (command === 'GetMaps') {
        eventHandlers['CurrentMapMID']?.('test-map-mid');
      } else if (command === 'GetSpotAreas') {
        eventHandlers['MapSpotAreas']?.({ mapSpotAreas: [{ mapSpotAreaID: '0' }, { mapSpotAreaID: '1' }] });
      } else if (command === 'GetSpotAreaInfo') {
        const areaID = String(args[1]);
        eventHandlers['MapSpotAreaInfo']?.({ mapSpotAreaID: areaID, mapSpotAreaName: `Room ${areaID}` });
      }
    });
    mockVacbot.disconnectAsync.mockResolvedValue(undefined);
    mockContext.get.mockResolvedValue(undefined);
    mockContext.set.mockResolvedValue(undefined);
    // Restore shared mock API session fields (mutated by the cached-session path)
    mockApi.uid = 'test-uid';
    mockApi.user_access_token = 'test-token';
    // Replace the platform's real on-disk storage context with the deterministic mock
    if (instance) (instance as any).context = mockContext;
    const d = device();
    if (d) {
      // Command settle delays are real timers; tests drive commands back-to-back
      d.commandSettleMs = 0;
      // These tests build endpoints without a server node, so they never reach
      // the 'active' lifecycle state the plugin requires before writing (which
      // is what stops it writing to endpoints Matterbridge has torn down).
      if (d.rvc) Object.defineProperty(d.rvc, 'construction', { value: { status: 'active' }, configurable: true });
    }
  });

  afterEach(() => {
    const d = device();
    if (d) {
      // Clear the keepalive interval so Jest can exit cleanly
      if (d.pollTimer) {
        clearInterval(d.pollTimer);
        d.pollTimer = null;
      }
      // Reset selected areas and clean mode between tests
      d.selectedAreaIds = [];
      d.currentCleanMode = 1; // vacuum
      d.currentSpeedMode = null;
      // Reset state inputs (cleanState 0 = Stopped) and pause flags
      d.cleanState = 0;
      d.lastChargeStatus = 'idle';
      d.resumePending = false;
      // Reset deduplication state so each test starts fresh
      d.lastRunMode = -1;
      d.lastOpState = -1;
      d.lastErrorId = -1;
      d.lastBatChargeState = -1;
      d.lastBatteryPct = 0;
    }
    if (instance) {
      // Reset reconnect/shutdown state so guards don't bleed across tests
      (instance as any).isReconnecting = false;
      (instance as any).reconnectTimer = null;
      (instance as any).isShuttingDown = false;
      (instance as any).reconnectAttempt = 0;
    }
  });

  // ── Constructor & version check ───────────────────────────────────────────

  it('should throw an error if matterbridge is not the required version', async () => {
    // @ts-expect-error Ignore readonly for testing purposes
    mockMatterbridge.matterbridgeVersion = '2.0.0';
    expect(() => new EcovacsPlatform(mockMatterbridge, mockLog, mockConfig)).toThrow(
      'This plugin requires Matterbridge version >= "3.4.0". Please update Matterbridge from 2.0.0 to the latest version in the frontend.',
    );
    // @ts-expect-error Ignore readonly for testing purposes
    mockMatterbridge.matterbridgeVersion = '3.4.0';
  });

  it('should create an instance of the platform', async () => {
    instance = initializePlugin(mockMatterbridge, mockLog, mockConfig);
    (instance as any).setMatterNode(
      (mockMatterbridge as any).addBridgedEndpoint,
      (mockMatterbridge as any).removeBridgedEndpoint,
      (mockMatterbridge as any).removeAllBridgedEndpoints,
      (mockMatterbridge as any).registerVirtualDevice,
    );
    expect(instance).toBeInstanceOf(EcovacsPlatform);
    expect(instance.matterbridge).toBe(mockMatterbridge);
    expect(instance.log).toBe(mockLog);
    expect(instance.config).toBe(mockConfig);
    expect(instance.matterbridge.matterbridgeVersion).toBe('3.4.0');
    expect(mockLog.info).toHaveBeenCalledWith('Initializing Ecovacs Platform...');
  });

  // ── onStart branches ──────────────────────────────────────────────────────

  it('should log an error if credentials are missing', async () => {
    const saved = mockConfig.username;
    (mockConfig as Record<string, unknown>).username = '';
    await instance.onStart('no-creds');
    (mockConfig as Record<string, unknown>).username = saved;
    expect(mockLog.error).toHaveBeenCalledWith('Ecovacs credentials are not configured. Please set username and password in the plugin config.');
  });

  it('should log an error if the Ecovacs connection fails', async () => {
    mockApi.connect.mockRejectedValueOnce(new Error('Network error'));
    await instance.onStart('fail-test');
    expect(mockLog.error).toHaveBeenCalledWith('Failed to connect to Ecovacs cloud: Network error');
  });

  it('should time out and log an error if the Ecovacs cloud call takes too long', async () => {
    // Make api.connect hang forever — never resolves
    mockApi.connect.mockImplementationOnce(() => new Promise((_resolve) => {}));
    const startPromise = instance.onStart('timeout-test');
    // Let the async chain run until connectEcovacs suspends at api.connect (creates the 15s timer)
    await new Promise((resolve) => setImmediate(resolve));
    // Now advance past CLOUD_TIMEOUT_MS (15 s) to fire the rejection timeout callback
    jest.advanceTimersByTime(15_001);
    await new Promise((resolve) => setImmediate(resolve));
    await startPromise;
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('Ecovacs auth timed out after 15s'));
  });

  it('should log an error if no devices are returned', async () => {
    mockApi.devices.mockResolvedValueOnce([]);
    await instance.onStart('no-devices-test');
    expect(mockLog.error).toHaveBeenCalledWith('No Ecovacs devices found on this account.');
  });

  it('should map GB country code to UK when connecting', async () => {
    await (instance as any).connectEcovacs({ ...mockConfig, country: 'gb', continent: 'eu' });
    expect(MockEcoVacsAPI).toHaveBeenCalledWith('device-id', 'UK', 'eu');
    // Drop the device created by this direct connect so the next test observes a fresh discovery
    (instance as any).vacuums.clear();
  });

  it('should start, discover the X2 and create its VacuumDevice with the matched profile', async () => {
    await instance.onStart('Jest');
    expect(mockLog.info).toHaveBeenCalledWith('onStart called with reason: Jest');
    expect(mockLog.info).toHaveBeenCalledWith('Found device: Deebot X2 (class: e6ofmn)');
    expect(mockLog.info).toHaveBeenCalledWith('Using model profile: Deebot X2');
    expect(device()).toBeInstanceOf(VacuumDevice);
    expect(device().definition).toBe(MODELS['e6ofmn']);
    expect(mockVacbot.connect).toHaveBeenCalled();
    await instance.onStart();
    expect(mockLog.info).toHaveBeenCalledWith('onStart called with reason: none');
  });

  // ── Device ID resolution ──────────────────────────────────────────────────

  it('should generate and persist a device ID derived from the hostname on first start', async () => {
    await instance.onStart('device-id-generate-test');
    expect(mockContext.set).toHaveBeenCalledWith('ecovacsDeviceId', 'device-id');
    expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining('Generated Ecovacs device ID: device-id'));
    expect(MockEcoVacsAPI).toHaveBeenCalledWith('device-id', 'DE', 'eu');
  });

  it('should reuse a persisted device ID instead of re-deriving it', async () => {
    // A stored ID must win over the hostname so a renamed host does not invalidate
    // the Ecovacs device verification tied to that ID.
    stubStorage({ ecovacsDeviceId: 'stored-device-id' });
    await instance.onStart('device-id-stored-test');
    expect(mockLog.info).toHaveBeenCalledWith('Using stored Ecovacs device ID: stored-device-id');
    expect(MockEcoVacsAPI).toHaveBeenCalledWith('stored-device-id', 'DE', 'eu');
    expect(mockContext.set).not.toHaveBeenCalledWith('ecovacsDeviceId', expect.anything());
  });

  it('should prefer an explicitly configured device ID', async () => {
    stubStorage({ ecovacsDeviceId: 'stored-device-id' });
    (mockConfig as Record<string, unknown>).deviceId = '  configured-device-id  ';
    await instance.onStart('device-id-config-test');
    delete (mockConfig as Record<string, unknown>).deviceId;
    expect(mockLog.info).toHaveBeenCalledWith('Using Ecovacs device ID from config: configured-device-id');
    expect(MockEcoVacsAPI).toHaveBeenCalledWith('configured-device-id', 'DE', 'eu');
  });

  it('should log actionable verification instructions on error 1013', async () => {
    mockApi.connect.mockRejectedValueOnce(new Error('Failure code 1013: Please update to the latest version to continue.'));
    await instance.onStart('device-verification-test');
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('Failure code 1013'));
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('matterbridge-ecovacs-vacuum-verify'));
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('--device-id device-id'));
  });

  // ── Session caching ───────────────────────────────────────────────────────

  it('should save the session to storage after a fresh login', async () => {
    await instance.onStart('cache-save-test');
    expect(mockApi.connect).toHaveBeenCalled();
    expect(mockContext.set).toHaveBeenCalledWith(
      'ecovacsSession',
      expect.objectContaining({
        uid: 'test-uid',
        token: 'test-token',
        fingerprint: SESSION_FINGERPRINT,
        expiresAt: expect.any(Number),
      }),
    );
  });

  it('should reuse a valid cached session without logging in', async () => {
    stubStorage({
      ecovacsSession: { uid: 'cached-uid', token: 'cached-token', expiresAt: Date.now() + 60_000, fingerprint: SESSION_FINGERPRINT },
    });
    await instance.onStart('cache-hit-test');
    expect(mockApi.connect).not.toHaveBeenCalled();
    expect(mockApi.uid).toBe('cached-uid');
    expect(mockApi.user_access_token).toBe('cached-token');
    expect(mockLog.info).toHaveBeenCalledWith('Reusing cached Ecovacs session (no fresh login needed)');
    // No fresh login → the stored session must not be overwritten
    expect(mockContext.set).not.toHaveBeenCalledWith('ecovacsSession', expect.anything());
  });

  it('should fall back to a full login when the cached session is rejected', async () => {
    stubStorage({
      ecovacsSession: { uid: 'cached-uid', token: 'revoked-token', expiresAt: Date.now() + 60_000, fingerprint: SESSION_FINGERPRINT },
    });
    mockApi.devices.mockRejectedValueOnce(new Error('auth error 3'));
    await instance.onStart('cache-rejected-test');
    expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining('Cached Ecovacs session rejected'));
    expect(mockApi.connect).toHaveBeenCalled();
    expect(mockContext.set).toHaveBeenCalledWith('ecovacsSession', expect.objectContaining({ uid: 'test-uid' }));
  });

  it('should ignore expired or mismatched cached sessions', async () => {
    // Expired
    stubStorage({
      ecovacsSession: { uid: 'cached-uid', token: 'cached-token', expiresAt: Date.now() - 1, fingerprint: SESSION_FINGERPRINT },
    });
    await instance.onStart('cache-expired-test');
    expect(mockApi.connect).toHaveBeenCalledTimes(1);

    // Fingerprint mismatch (different account/country/device)
    jest.clearAllMocks();
    mockApi.devices.mockResolvedValue([mockVacuumRecord]);
    stubStorage({
      ecovacsSession: { uid: 'cached-uid', token: 'cached-token', expiresAt: Date.now() + 60_000, fingerprint: 'md5(someone-else@example.com|DE|device-id)' },
    });
    await instance.onStart('cache-mismatch-test');
    expect(mockApi.connect).toHaveBeenCalledTimes(1);
  });

  it('should warn and fall back to the default profile for an unknown device class', async () => {
    mockApi.devices.mockResolvedValueOnce([{ did: 'unknown-did', name: 'Mystery Bot', class: 'zzzzzz' }]);
    await instance.onStart('unknown-class-test');
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining("Unknown Ecovacs device class 'zzzzzz'"));
    const unknown = (instance as any).vacuums.get('unknown-did');
    expect(unknown.definition).toBe(DEFAULT_MODEL);
    // The mock's eventHandlers registry is shared, so the unknown device's attach
    // overwrote the X2 handlers. Drop it and re-attach the X2 so subsequent tests
    // drive the X2 device again.
    (instance as any).vacuums.delete('unknown-did');
    await instance.onStart('restore-x2-handlers');
  });

  // ── fetchSpotAreas branches ───────────────────────────────────────────────

  it('should resolve immediately when spot areas list is empty', async () => {
    device().vacbot = mockVacbot;
    // GetMaps → CurrentMapMID → GetSpotAreas → MapSpotAreas with empty list → finish()
    mockVacbot.run.mockImplementation((command: string) => {
      if (command === 'GetMaps') eventHandlers['CurrentMapMID']?.('test-map-mid');
      else if (command === 'GetSpotAreas') eventHandlers['MapSpotAreas']?.({ mapSpotAreas: [] });
    });
    const rooms = await device().fetchSpotAreas();
    expect(rooms).toEqual([]);
  });

  it('should handle fetchSpotAreas timeout gracefully', async () => {
    device().vacbot = mockVacbot;
    // Make GetMaps a no-op — no events fire, so the 10 s timeout triggers
    mockVacbot.run.mockImplementationOnce(() => {});
    const roomsPromise = device().fetchSpotAreas();
    jest.advanceTimersByTime(10_001);
    const rooms = await roomsPromise;
    expect(rooms).toEqual([]);
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('fetchSpotAreas timed out'));
  });

  it('should catch and log errors thrown inside the ready callback', async () => {
    device().vacbot = mockVacbot;
    // Throwing inside the Promise executor of fetchSpotAreas() rejects the promise,
    // which is awaited in the ready callback's try-block → caught and logged.
    mockVacbot.run.mockImplementationOnce(() => {
      throw new Error('GetMaps failed');
    });
    await (eventHandlers['ready'] as () => Promise<void>)();
    expect(mockLog.error).toHaveBeenCalledWith('Failed to set up Matter device: GetMaps failed');
  });

  // ── Ready callback: device setup ──────────────────────────────────────────

  it('should fire the ready callback and create the RVC device', async () => {
    device().vacbot = mockVacbot;
    await (eventHandlers['ready'] as () => Promise<void>)();

    expect(mockVacbot.run).toHaveBeenCalledWith('GetBatteryState');
    expect(mockVacbot.run).toHaveBeenCalledWith('GetChargeState');
    // GetCleanState (getCleanInfo) is not called — X2 rejects it with body.code=20003;
    // CleanReport events are pushed by the robot automatically (cleanStateIsPushOnly).
    expect(mockVacbot.run).not.toHaveBeenCalledWith('GetCleanState');
    expect(mockLog.info).toHaveBeenCalledWith('Deebot X2 registered as Matter RVC device with 2 room(s)');

    // Cover keepalive poll callback (fire the setInterval)
    jest.advanceTimersByTime(90_001);
    expect(mockVacbot.run).toHaveBeenCalledWith('GetBatteryState');

    // Cover vacbot Error event handler body
    eventHandlers['Error']?.('MQTT disconnected');
    expect(mockLog.error).toHaveBeenCalledWith('Vacbot error: MQTT disconnected');

    // Cover early-return branch in onCurrentMapMID (mapMID already set)
    eventHandlers['CurrentMapMID']?.('duplicate-mid');
    // Cover empty-areas branch in onMapSpotAreas (finished=true, finish() is a no-op)
    eventHandlers['MapSpotAreas']?.({ mapSpotAreas: [] });
  });

  it('should not recreate the RVC endpoint when ready fires again after a reconnect', async () => {
    device().vacbot = mockVacbot;
    const rvcBefore = device().rvc;
    expect(rvcBefore).not.toBeNull();
    await (eventHandlers['ready'] as () => Promise<void>)();
    expect(device().rvc).toBe(rvcBefore);
  });

  // ── Event handlers (Ecovacs → Matter) ─────────────────────────────────────

  it('should handle BatteryInfo events at all charge levels', async () => {
    eventHandlers['BatteryInfo']?.(75); // > 20 → Ok (0)
    eventHandlers['BatteryInfo']?.(15); // > 5, ≤ 20 → Warning (1)
    eventHandlers['BatteryInfo']?.(3); //  ≤ 5 → Critical (2)
    await settle();
    expect(mockLog.debug).toHaveBeenCalledWith('Battery: 75% (level=0)');
    expect(mockLog.debug).toHaveBeenCalledWith('Battery: 15% (level=1)');
    expect(mockLog.debug).toHaveBeenCalledWith('Battery: 3% (level=2)');
  });

  it('should skip BatteryInfo when rvc is not yet set', async () => {
    const savedRvc = device().rvc;
    device().rvc = null;
    eventHandlers['BatteryInfo']?.(50);
    device().rvc = savedRvc;
    expect(mockLog.debug).not.toHaveBeenCalled();
  });

  it('should handle CleanReport events for all status values', async () => {
    eventHandlers['CleanReport']?.('auto');
    eventHandlers['CleanReport']?.('spot');
    eventHandlers['CleanReport']?.('spot_area');
    eventHandlers['CleanReport']?.('custom_area');
    eventHandlers['CleanReport']?.('pause');
    eventHandlers['CleanReport']?.('returning');
    eventHandlers['CleanReport']?.('stop');
    eventHandlers['CleanReport']?.('idle');
    await settle();
    expect(mockLog.info).toHaveBeenCalledWith('CleanReport: auto');
    expect(mockLog.info).toHaveBeenCalledWith('CleanReport: pause');
    expect(mockLog.info).toHaveBeenCalledWith('CleanReport: returning');
    expect(mockLog.info).toHaveBeenCalledWith('CleanReport: stop');
  });

  it('should treat CleanReport(undefined) as spot_area Running (freeClean X2 firmware)', async () => {
    // ecovacs-deebot emits CleanReport(undefined) when the robot reports type='freeClean'
    // because 'freeClean' is not in CLEAN_MODE_FROM_ECOVACS. We normalise it to 'spot_area'.
    eventHandlers['CleanReport']?.(undefined as any);
    await settle();
    expect(mockLog.info).toHaveBeenCalledWith('CleanReport: spot_area');
  });

  it('should ignore CleanReport: pause when robot is already charging (stale post-goHome event)', async () => {
    // X2 firmware sends a late CleanReport: pause after goHome completes, marking the
    // interrupted freeClean task as "paused". If lastChargeStatus === 'charging' the robot
    // is already docked — the Paused state must not flash through to HomeKit.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    device().lastChargeStatus = 'charging';
    device().lastBatteryPct = 80; // charging below full → resolved state is Charging
    eventHandlers['CleanReport']?.('pause');
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x02, expect.anything());
    // Not treated as a resumable mid-floor pause
    expect(device().isRobotPaused).toBe(false);

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should leave the state untouched while the station washes, dries or air-dries', async () => {
    // A mop-pad wash runs both before a job starts and after one ends, and the
    // station reports it ~once/second for minutes. Treating it as a state change
    // makes a freshly started clean flip to Charging for the length of the wash.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    eventHandlers['CleanReport']?.('auto'); // robot is cleaning
    await settle();
    spy.mockClear();

    for (const activity of ['washing', 'drying', 'airdrying']) {
      eventHandlers['CleanReport']?.(activity);
      await settle();
    }
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', expect.anything(), expect.anything());
    expect(device().cleanState).toBe(0x01); // still Running

    spy.mockRestore();
  });

  it('should ignore stale CleanReport: pause arriving after resume() was sent', async () => {
    // X2 firmware pushes CleanReport: pause with a delay after the pause command.
    // If the user resumes before this push arrives, the event is stale and must be discarded.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Set resumePending = true to simulate having just sent resume
    device().resumePending = true;
    eventHandlers['CleanReport']?.('pause');
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x02, expect.anything());
    expect(device().resumePending).toBe(false); // flag cleared after discard
    expect(device().isRobotPaused).toBe(false);

    spy.mockRestore();
  });

  it('should not let ChargeState: idle override Paused state when robot is paused on floor', async () => {
    // When the robot is paused mid-clean, ChargeState: idle fires (robot is on the floor).
    // This must NOT override the Paused operationalState with Docked.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Robot paused mid-floor: cleanState=Paused (0x02) with the dock reporting idle
    device().cleanState = 0x02;
    device().lastRunMode = 1;

    eventHandlers['ChargeState']?.('idle');
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x42, expect.anything());

    spy.mockRestore();
  });

  it('should not let ChargeState override CleanReport while robot is actively cleaning', async () => {
    // Reproduces the real-world bug: dock fires ChargeState('charging') the moment
    // the robot unplugs. With battery=100%, updateChargeState() would set Docked,
    // overriding the CleanReport('auto') state and hiding the clean from HomeKit.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Robot starts cleaning → lastRunMode = Cleaning
    eventHandlers['CleanReport']?.('auto');
    await settle();
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x01, expect.anything()); // Running

    // Dock fires ChargeState: charging → must be ignored (robot is cleaning)
    spy.mockClear();
    device().lastBatteryPct = 100; // would trigger IsAtFullCharge + Docked if not guarded
    eventHandlers['ChargeState']?.('charging');
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', expect.anything(), expect.anything());
    // The raw dock status is still recorded — it decides the state once cleaning ends
    expect(device().lastChargeStatus).toBe('charging');

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should not call updateChargeState from BatteryInfo while robot is cleaning', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Robot cleaning → lastRunMode = Cleaning, lastChargeStatus = 'charging'
    eventHandlers['CleanReport']?.('auto');
    await settle();
    device().lastChargeStatus = 'charging';
    spy.mockClear();

    // BatteryInfo at 100% must not knock the robot out of Running
    eventHandlers['BatteryInfo']?.(100);
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', expect.anything(), expect.anything());

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should handle ChargeState events for all status values', async () => {
    eventHandlers['ChargeState']?.('returning');
    eventHandlers['ChargeState']?.('charging');
    eventHandlers['ChargeState']?.('idle');
    await settle();
    expect(mockLog.info).toHaveBeenCalledWith('ChargeState: returning');
    expect(mockLog.info).toHaveBeenCalledWith('ChargeState: charging');
    expect(mockLog.info).toHaveBeenCalledWith('ChargeState: idle');
  });

  it('should set batChargeState=IsCharging(1) when charging below 100%, IsNotCharging(3) otherwise', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // charging at 80% → OP_STATE.Charging + IsCharging (1)
    device().lastBatteryPct = 80;
    eventHandlers['ChargeState']?.('charging');
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 1, expect.anything());
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x41, expect.anything()); // Charging

    // idle → IsNotCharging (3) — different from previous (1) so attribute fires
    spy.mockClear();
    eventHandlers['ChargeState']?.('idle');
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 3, expect.anything());

    // returning → IsNotCharging (3) — reset dedup counter first so the call fires
    device().lastBatChargeState = -1;
    spy.mockClear();
    eventHandlers['ChargeState']?.('returning');
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 3, expect.anything());

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should set batChargeState=IsAtFullCharge(2) and OP_STATE.Docked when charging at 100%', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // charging at 100% → OP_STATE.Docked + IsAtFullCharge (2)
    device().lastBatteryPct = 100;
    eventHandlers['ChargeState']?.('charging');
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 2, expect.anything()); // IsAtFullCharge
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x42, expect.anything()); // Docked

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should upgrade to IsAtFullCharge when BatteryInfo reaches 100% while charging', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Robot starts charging at 80%
    device().lastBatteryPct = 80;
    device().lastChargeStatus = 'charging';

    // BatteryInfo fires at 100% → updateChargeState() upgrades to IsAtFullCharge + Docked
    eventHandlers['BatteryInfo']?.(100);
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 2, expect.anything()); // IsAtFullCharge
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x42, expect.anything()); // Docked

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should report IsNotCharging when the dock is idle', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    device().lastChargeStatus = 'idle';
    eventHandlers['BatteryInfo']?.(50);
    await settle();
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 3, expect.anything()); // IsNotCharging
    expect(spy).not.toHaveBeenCalledWith('powerSource', 'batChargeState', 1, expect.anything());
    expect(spy).not.toHaveBeenCalledWith('powerSource', 'batChargeState', 2, expect.anything());

    spy.mockRestore();
  });

  it('should log setAttribute errors in setBatChargeState', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockRejectedValue(new Error('set failed'));
    device().lastBatteryPct = 80; // below 100 so it takes the IsCharging path
    eventHandlers['ChargeState']?.('charging');
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute powerSource.batChargeState error:'));
    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should handle ErrorCode events — map to RVC error and log warnings', async () => {
    // Known error: 322 → WaterTankEmpty (0x44), logs a warning with description
    eventHandlers['ErrorCode']?.('322');
    await settle();
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('322'));
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('Clean water tank empty'));

    jest.clearAllMocks();

    // Unknown error code → UnableToCompleteOperation (0x02), still logs a warning
    eventHandlers['ErrorCode']?.('999');
    await settle();
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('999'));

    jest.clearAllMocks();

    // NoError (code 0) → no warning, debug only
    eventHandlers['ErrorCode']?.('0');
    await settle();
    expect(mockLog.warn).not.toHaveBeenCalled();
    expect(mockLog.debug).toHaveBeenCalledWith('ErrorCode: 0 (no error / transient)');

    jest.clearAllMocks();

    // Code 323 → DustBinFull (dirty water tank full), logs a warning with description
    eventHandlers['ErrorCode']?.('323');
    await settle();
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('323'));
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('Dirty water tank full'));
  });

  it('should not override Charging with Docked when CleanReport idle fires after ChargeState charging', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // Simulate poll sequence: ChargeState('charging') → then CleanReport('idle')
    eventHandlers['ChargeState']?.('charging');
    eventHandlers['CleanReport']?.('idle');
    await settle();

    // Every operationalState setAttribute call should be 0x41 (Charging), never 0x42 (Docked)
    const opStateCalls = spy.mock.calls.filter((c) => c[1] === 'operationalState');
    for (const call of opStateCalls) {
      expect(call[2]).toBe(0x41); // Charging, not Docked (0x42)
    }

    // Same for lastChargeStatus === 'returning'
    spy.mockClear();
    eventHandlers['ChargeState']?.('returning');
    eventHandlers['CleanReport']?.('stop');
    await settle();
    const opStateCalls2 = spy.mock.calls.filter((c) => c[1] === 'operationalState');
    for (const call of opStateCalls2) {
      expect(call[2]).toBe(0x40); // SeekingCharger, not Docked (0x42)
    }

    // With lastChargeStatus === 'idle', CleanReport idle → Docked
    spy.mockClear();
    eventHandlers['ChargeState']?.('idle');
    eventHandlers['CleanReport']?.('stop');
    await settle();
    const opStateCalls3 = spy.mock.calls.filter((c) => c[1] === 'operationalState');
    const lastDockedCall = opStateCalls3[opStateCalls3.length - 1];
    expect(lastDockedCall?.[2]).toBe(0x42); // Docked

    spy.mockRestore();
  });

  it('should deduplicate setAttribute calls when state values are unchanged', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    // First CleanReport: new values → both setAttribute calls fire
    eventHandlers['CleanReport']?.('auto'); // Running(1), Cleaning(2)
    await settle();
    const firstCallCount = spy.mock.calls.length;
    expect(firstCallCount).toBeGreaterThan(0);

    // Second identical CleanReport: same values → no setAttribute calls
    spy.mockClear();
    eventHandlers['CleanReport']?.('auto');
    await settle();
    expect(spy).not.toHaveBeenCalledWith('rvcRunMode', 'currentMode', expect.anything(), expect.anything());
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalState', expect.anything(), expect.anything());

    // State change: different values → setAttribute fires again
    spy.mockClear();
    eventHandlers['CleanReport']?.('stop'); // Idle(1), Docked(0x42)
    await settle();
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x42, expect.anything());

    spy.mockRestore();
  });

  it('should write attributes one at a time rather than all at once', async () => {
    // Each write holds a lock on its cluster for as long as its transaction is
    // open. Matterbridge's pause/resume/goHome set RvcRunMode synchronously
    // inside the command, and a synchronous lock request throws rather than
    // waiting — so overlapping writes fail the controller's command outright
    // ("could not complete"). One state change used to open up to six at once.
    let inFlight = 0;
    let maxInFlight = 0;
    const release: (() => void)[] = [];
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockImplementation(() => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<void>((resolve) => {
        release.push(() => {
          inFlight -= 1;
          resolve();
        });
      });
    });

    // A charging robot at a new battery level writes battery percentage, charge
    // level, charge state and the resolved run/operational state together.
    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    device().lastChargeStatus = 'charging';
    eventHandlers['BatteryInfo']?.(55);

    // Drain by hand — settle() would hang, since nothing completes until released.
    // Every queued write must be let go, or the queue stays blocked for the rest
    // of the suite.
    await tick();
    for (let i = 0; i < 20 && (inFlight > 0 || release.length > 0); i++) {
      release.shift()?.();
      await tick();
    }

    expect(spy.mock.calls.length).toBeGreaterThan(1); // several writes really were made
    expect(maxInFlight).toBe(1);
    expect(inFlight).toBe(0); // queue left drained for the next test

    spy.mockRestore();
    device().lastChargeStatus = 'idle';
  });

  it('should log setAttribute errors in BatteryInfo handler', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockRejectedValue(new Error('set failed'));
    eventHandlers['BatteryInfo']?.(75);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute powerSource.batPercentRemaining error:'));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute powerSource.batChargeLevel error:'));
    spy.mockRestore();
  });

  it('should log setAttribute errors in setRvcState', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockRejectedValue(new Error('set failed'));
    eventHandlers['CleanReport']?.('auto');
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute rvcRunMode.currentMode error:'));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute rvcOperationalState.operationalState error:'));
    spy.mockRestore();
  });

  it('should log setAttribute errors in setRvcError', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockRejectedValue(new Error('set failed'));
    eventHandlers['ErrorCode']?.('322');
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('setAttribute rvcOperationalState.operationalError error:'));
    spy.mockRestore();
  });

  // ── State resolution (CleanReport + ChargeState → one Matter state) ───────

  it('should report app-initiated cleans (entrust, qcClean, singlePoint, move) as Running', async () => {
    // Runs started from the Ecovacs app report modes the plugin never sends itself.
    // Unmapped values fall through to "not cleaning", which would show the robot as
    // Docked in the controller while it is actually out cleaning.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);
    for (const mode of ['entrust', 'qcClean', 'singlePoint', 'move', 'comeClean', 'area']) {
      device().cleanState = 0; // Stopped
      device().lastOpState = -1;
      device().lastRunMode = -1;
      spy.mockClear();
      eventHandlers['CleanReport']?.(mode);
      await settle();
      expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x01, expect.anything());
      expect(spy).toHaveBeenCalledWith('rvcRunMode', 'currentMode', 2, expect.anything());
    }
    spy.mockRestore();
  });

  it('should treat goCharging and slot_charging like their documented equivalents', async () => {
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);

    eventHandlers['CleanReport']?.('goCharging');
    await settle();
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x40, expect.anything()); // SeekingCharger

    // slot_charging is the dock's own wording for charging
    device().cleanState = 0;
    device().lastBatteryPct = 50;
    spy.mockClear();
    eventHandlers['ChargeState']?.('slot_charging');
    await settle();
    expect(spy).toHaveBeenCalledWith('rvcOperationalState', 'operationalState', 0x41, expect.anything()); // Charging
    expect(spy).toHaveBeenCalledWith('powerSource', 'batChargeState', 1, expect.anything()); // IsCharging

    spy.mockRestore();
  });

  // ── Command handlers (Matter → Ecovacs) ───────────────────────────────────

  it('should forward pause/resume/goHome commands to vacbot', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('pause', undefined, 'rvcOperationalState');
    expect(device().isRobotPaused).toBe(true); // pause sets the flag
    await rvc.executeCommandHandler('resume', undefined, 'rvcOperationalState');
    expect(device().isRobotPaused).toBe(false); // resume clears the flag
    await rvc.executeCommandHandler('goHome', undefined, 'rvcOperationalState');
    // V2 firmware ignores the library's non-V2 clean act=pause/resume
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'pause', content: { type: '' } });
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'resume', content: { type: '' } });
    expect(mockVacbot.pause).not.toHaveBeenCalled();
    expect(mockVacbot.resume).not.toHaveBeenCalled();
    // goHome ends the job with the V2 stop before docking — charge() alone only
    // pauses an active V2 job, leaving it "paused" in the Ecovacs app forever.
    // The library's non-V2 stop() is never used on V2 firmware (it is ignored).
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'stop', content: { type: '' } });
    expect(mockVacbot.stop).not.toHaveBeenCalled();
    expect(mockVacbot.charge).toHaveBeenCalled();
  });

  it('should call resume() when changeToMode(non-Idle) arrives while paused', async () => {
    // HomeKit sends SpotCleaning(4) as "resume" after a spot area clean was paused.
    // Our code must call vacbot.resume() rather than startClean().
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    device().cleanState = 0x02; // Paused, dock idle → a genuine mid-floor pause
    await rvc.executeCommandHandler('changeToMode', { newMode: 4 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'resume', content: { type: '' } });
    expect(mockVacbot.run).not.toHaveBeenCalledWith('Clean_V2');
    expect(device().isRobotPaused).toBe(false); // cleared after resume
    expect(device().resumePending).toBe(true); // set so stale CleanReport: pause is discarded
  });

  it('should call startClean() when changeToMode(4) arrives while not paused', async () => {
    // Mode 4 (SpotCleaning) when not paused means start a new spot clean.
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    // isRobotPaused is false (afterEach reset)
    await rvc.executeCommandHandler('changeToMode', { newMode: 4 }, 'rvcRunMode');
    expect(mockVacbot.run).not.toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'resume', content: { type: '' } });
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
  });

  it('should not write Matter attributes synchronously from a command handler', async () => {
    // Command handlers run inside a Matter transaction that Matterbridge's own
    // cluster servers write to. Writing attributes from the handler deadlocks
    // against those writes ([synchronous-transaction-conflict]) and the
    // controller reports "could not complete". The write must be deferred.
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    const spy = jest.spyOn(rvc, 'setAttribute').mockResolvedValue(undefined);

    for (const [command, request, cluster] of [
      ['pause', undefined, 'rvcOperationalState'],
      ['resume', undefined, 'rvcOperationalState'],
      ['goHome', undefined, 'rvcOperationalState'],
      ['changeToMode', { newMode: 2 }, 'rvcRunMode'],
    ] as [string, unknown, string][]) {
      spy.mockClear();
      await rvc.executeCommandHandler(command, request, cluster);
      expect(spy).not.toHaveBeenCalled();

      // …but the state does land once the transaction has completed
      await new Promise((resolve) => setImmediate(resolve));
      expect(spy).toHaveBeenCalled();
    }

    spy.mockRestore();
  });

  it('should let a command settle before sending one that depends on it', async () => {
    // The Ecovacs commands are fire-and-forget and applied asynchronously.
    // Verified live: setWorkMode immediately followed by a clean starts the job
    // under the previous work mode (a vacuum-only clean then washed the mop
    // pad), and charge immediately after a stop is dropped, so the robot stops
    // mid-floor instead of docking.
    const d = device();
    d.vacbot = mockVacbot;
    d.commandSettleMs = 5_000;

    // Clean: work mode is sent, the clean command is not — until the delay elapses
    jest.clearAllMocks();
    const cleanStarted = d.startClean();
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 1 });
    expect(mockVacbot.run).not.toHaveBeenCalledWith('Clean_V2');
    jest.advanceTimersByTime(5_000);
    await cleanStarted;
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');

    // goHome: stop is sent, charge is held back
    jest.clearAllMocks();
    const goingHome = device().rvc.executeCommandHandler('goHome', undefined, 'rvcOperationalState');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'stop', content: { type: '' } });
    expect(mockVacbot.charge).not.toHaveBeenCalled();
    await goingHome;
    jest.advanceTimersByTime(5_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockVacbot.charge).toHaveBeenCalled();

    d.commandSettleMs = 0;
  });

  it('should report the run mode the controller asked for while cleaning', async () => {
    // Apple Home asks for SpotCleaning (4) when rooms are selected. Reporting
    // Cleaning (2) back makes the controller believe its request did not take,
    // so the vacuum does not show as cleaning even though it is.
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    const spy = jest.spyOn(rvc, 'setAttribute').mockResolvedValue(undefined);

    await rvc.executeCommandHandler('changeToMode', { newMode: 4 }, 'rvcRunMode');
    await new Promise((resolve) => setImmediate(resolve));
    expect(spy).toHaveBeenCalledWith('rvcRunMode', 'currentMode', 4, expect.anything());
    expect(spy).not.toHaveBeenCalledWith('rvcRunMode', 'currentMode', 2, expect.anything());

    // …and the robot's own report keeps that mode rather than reverting to Cleaning
    spy.mockClear();
    device().lastRunMode = -1;
    eventHandlers['CleanReport']?.('spot_area');
    await settle();
    expect(spy).toHaveBeenCalledWith('rvcRunMode', 'currentMode', 4, expect.anything());

    spy.mockRestore();
  });

  it('should log the identify command', async () => {
    const rvc = device().rvc;
    await rvc.executeCommandHandler('identify', { identifyTime: 5 }, 'identify');
    expect(mockLog.info).toHaveBeenCalledWith('Matter command: identify (5s)');
  });

  it('should handle selectAreas command and store selected area IDs', async () => {
    const rvc = device().rvc;
    await rvc.executeCommandHandler('selectAreas', { newAreas: [1, 2] }, 'serviceArea');
    expect(device().selectedAreaIds).toEqual([1, 2]);
    expect(mockLog.info).toHaveBeenCalledWith('Matter command: selectAreas → [1, 2]');
  });

  it('should stop the job with the V2 stop when RunMode is set to Idle', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 1 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', { act: 'stop', content: { type: '' } });
    expect(mockVacbot.stop).not.toHaveBeenCalled();
  });

  it('should start a Vacuum clean (setWorkMode 1, never setSweepMode)', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 1 }, 'rvcCleanMode');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    // Work mode is pinned before every clean so state left by the Ecovacs app
    // (e.g. mopping enabled) can never leak into a HomeKit-initiated run.
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 1 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
    // setSweepMode is a scrubbing toggle whose mere invocation triggers a mop-pad
    // wash at the Omni station — the plugin must never send it.
    expect(mockVacbot.run).not.toHaveBeenCalledWith('DisableSweepMode');
    expect(mockVacbot.run).not.toHaveBeenCalledWith('EnableSweepMode');
  });

  it('should start a Mop clean (setWorkMode 2 + Clean_V2)', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcCleanMode');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 2 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
  });

  it('should start a Vacuum & Mop simultaneous clean (setWorkMode 0)', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 3 }, 'rvcCleanMode');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 0 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
  });

  it('should start a Mop after Vacuum (sequential) clean (setWorkMode 3)', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 4 }, 'rvcCleanMode');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 3 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
  });

  it('should clean selected spot areas when areas are selected (freeClean)', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    // Select areas 1 and 2 (mapped to Ecovacs IDs '0' and '1')
    await rvc.executeCommandHandler('selectAreas', { newAreas: [1, 2] }, 'serviceArea');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    // Vacuum-only: work mode pinned to 1, and setSweepMode never sent (pad-wash trigger).
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 1 });
    expect(mockVacbot.run).not.toHaveBeenCalledWith('DisableSweepMode');
    // Areas 1,2 (Matter IDs) map to Ecovacs IDs '0','1'; freeClean value = "1,0;1,1",
    // matching the shape the Ecovacs app sends for a two-room clean. The leading
    // 1 is the pass count and is always 1: per-room passes live in the map's
    // `cleanset`, and raising it here makes the robot fail to find the room.
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', {
      act: 'start',
      content: { count: 1, donotClean: '', type: 'freeClean', value: '1,0;1,1' },
      mode: '',
      router: 'plan',
    });
  });

  it('should announce the room immediately on firmware that never reports a position', async () => {
    // Observed live on the X2: the clean was confirmed 1.5s in, but the serviced
    // area stayed unset until the 90s fallback fired, so Apple Home showed
    // "travelling to room" for a minute and a half. That profile announces up front.
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    expect(device().definition.areaReporting).toBe('immediate');
    const spy = jest.spyOn(rvc, 'setAttribute').mockResolvedValue(undefined);

    await rvc.executeCommandHandler('selectAreas', { newAreas: [2] }, 'serviceArea');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    await settle();

    expect(spy).toHaveBeenCalledWith('serviceArea', 'currentArea', 2, expect.anything());
    expect(spy).not.toHaveBeenCalledWith('serviceArea', 'currentArea', null, expect.anything());

    spy.mockRestore();
    device().selectedAreaIds = [];
  });

  it('should wait for a position report, then fall back, when the model reports one', async () => {
    // The other branch: hold the area unset so a controller can distinguish
    // travelling from cleaning, and assume arrival only if nothing ever arrives.
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    const original = device().definition;
    device().definition = { ...original, areaReporting: 'position' };
    const spy = jest.spyOn(rvc, 'setAttribute').mockResolvedValue(undefined);

    await rvc.executeCommandHandler('selectAreas', { newAreas: [2] }, 'serviceArea');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    await settle();

    // Still on its way: unset, and definitely not claiming the room yet.
    expect(spy).toHaveBeenCalledWith('serviceArea', 'currentArea', null, expect.anything());
    expect(spy).not.toHaveBeenCalledWith('serviceArea', 'currentArea', 2, expect.anything());

    // Nothing reported for 90s — assume it arrived rather than claim travelling forever.
    jest.advanceTimersByTime(90_001);
    await settle();
    expect(spy).toHaveBeenCalledWith('serviceArea', 'currentArea', 2, expect.anything());

    spy.mockRestore();
    device().definition = original;
    device().selectedAreaIds = [];
    device().clearAreaFallback();
  });

  it('should set mop work mode for Mop spot area clean', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcCleanMode'); // Mop
    await rvc.executeCommandHandler('selectAreas', { newAreas: [1] }, 'serviceArea');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 2 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', expect.objectContaining({ act: 'start' }));
  });

  it('should set combined work mode for VacuumAndMop spot area clean', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    await rvc.executeCommandHandler('changeToMode', { newMode: 3 }, 'rvcCleanMode'); // VacuumAndMop
    await rvc.executeCommandHandler('selectAreas', { newAreas: [1] }, 'serviceArea');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 0 });
    expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'clean_V2', expect.objectContaining({ act: 'start' }));
  });

  it('should store speed mode without affecting clean type mode', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    // Set Mop as type mode first
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcCleanMode');
    expect(device().currentCleanMode).toBe(2); // Mop

    // Now select Quiet speed mode (10) — must NOT overwrite currentCleanMode
    await rvc.executeCommandHandler('changeToMode', { newMode: 10 }, 'rvcCleanMode');
    expect(device().currentSpeedMode).toBe(10); // Quiet
    expect(device().currentCleanMode).toBe(2); // still Mop
  });

  it('should call SetCleanSpeed before cleaning when a speed mode is set', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;

    // Quiet (10) → level 1 (silent)
    await rvc.executeCommandHandler('changeToMode', { newMode: 10 }, 'rvcCleanMode');
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).toHaveBeenCalledWith('SetCleanSpeed', 1);
    expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
  });

  it('should send correct SetCleanSpeed level for each speed mode', async () => {
    device().vacbot = mockVacbot;

    const cases: [number, number][] = [
      [10, 1], // Quiet → silent
      [11, 2], // Automatic → normal
      [12, 3], // Quick → high
      [13, 4], // Deep Clean → very high
    ];
    for (const [speedMode, expectedLevel] of cases) {
      jest.clearAllMocks();
      device().currentSpeedMode = speedMode;
      await device().startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('SetCleanSpeed', expectedLevel);
    }
  });

  it('should not call SetCleanSpeed when no speed mode is set', async () => {
    const rvc = device().rvc;
    device().vacbot = mockVacbot;
    // currentSpeedMode is null (reset by afterEach)
    await rvc.executeCommandHandler('changeToMode', { newMode: 2 }, 'rvcRunMode');
    expect(mockVacbot.run).not.toHaveBeenCalledWith('SetCleanSpeed', expect.anything());
  });

  it('should be a no-op in startClean when vacbot is null', async () => {
    device().vacbot = null;
    expect(() => device().startClean()).not.toThrow();
    device().vacbot = mockVacbot;
  });

  // ── Reconnection & keepalive robustness ──────────────────────────────────

  it('should clear reconnectTimer on shutdown', async () => {
    (instance as any).reconnectTimer = setTimeout(() => {}, 1_000_000);
    await instance.onShutdown('timer-clear-test');
    expect((instance as any).reconnectTimer).toBeNull();
  });

  it('should register MQTT close handler and schedule reconnect on close', async () => {
    await instance.onStart('mqtt-close-test');
    // The close handler should have been registered on the mock MQTT client
    expect(mqttClientHandlers['close']).toBeDefined();
    // Fire the close event — should log a warning and set isReconnecting
    mqttClientHandlers['close']?.();
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('MQTT connection closed'));
    expect((instance as any).isReconnecting).toBe(true);
  });

  it('should log keepalive poll errors without crashing', async () => {
    device().vacbot = mockVacbot;
    await (eventHandlers['ready'] as () => Promise<void>)();
    mockVacbot.run.mockImplementationOnce(() => {
      throw new Error('mqtt send error');
    });
    jest.advanceTimersByTime(90_001);
    expect(mockLog.debug).toHaveBeenCalledWith(expect.stringContaining('Keepalive poll error'));
  });

  it('should recover from an expired cloud session instead of faulting the vacuum', async () => {
    // Observed live: the access token lapsed, every command came back as error 3,
    // and because the MQTT socket stayed open nothing ever closed — so the plugin
    // polled a dead session for ~13 days, three errors every 90s, never
    // reconnecting. Error 3 must drive the reconnect, not a device fault.
    const spy = jest.spyOn(device().rvc, 'setAttribute').mockResolvedValue(undefined);
    mockContext.remove.mockClear();

    eventHandlers['ErrorCode']?.('3');
    await settle();

    // A dead cloud session is not a robot fault: controllers must not be told one.
    expect(spy).not.toHaveBeenCalledWith('rvcOperationalState', 'operationalError', expect.anything(), expect.anything());
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('Ecovacs session is no longer valid'));
    // The dead token is dropped so the reconnect logs in afresh rather than
    // replaying a token we already know is refused.
    expect(mockContext.remove).toHaveBeenCalledWith('ecovacsSession');
    expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining('Scheduling Ecovacs reconnect'));

    spy.mockRestore();
    (instance as any).isReconnecting = false;
    if ((instance as any).reconnectTimer) {
      clearTimeout((instance as any).reconnectTimer);
      (instance as any).reconnectTimer = null;
    }
    (instance as any).reconnectAttempt = 0;
  });

  it('should schedule only one reconnect for a burst of session errors', async () => {
    // One keepalive poll sends three commands, so a lapsed token raises three
    // error 3s within milliseconds. That must not mean three reconnects.
    mockContext.remove.mockClear();
    const infoCalls = () => mockLog.info.mock.calls.filter((c: any[]) => String(c[0]).includes('Scheduling Ecovacs reconnect')).length;
    const before = infoCalls();

    eventHandlers['ErrorCode']?.('3');
    eventHandlers['ErrorCode']?.('3');
    eventHandlers['ErrorCode']?.('3');
    await settle();

    expect(infoCalls() - before).toBe(1);
    expect(mockContext.remove).toHaveBeenCalledTimes(1);

    (instance as any).isReconnecting = false;
    if ((instance as any).reconnectTimer) {
      clearTimeout((instance as any).reconnectTimer);
      (instance as any).reconnectTimer = null;
    }
    (instance as any).reconnectAttempt = 0;
  });

  it('should no-op in scheduleReconnect when shutdown raced the timer', async () => {
    const cfg = { ...mockConfig } as any;
    instance.scheduleReconnect(cfg);
    expect((instance as any).isReconnecting).toBe(true);
    // Second call is a no-op while first is pending
    instance.scheduleReconnect(cfg);
    // Simulate shutdown winning the race
    (instance as any).isShuttingDown = true;
    jest.advanceTimersByTime(30_001);
    await new Promise((resolve) => setImmediate(resolve));
    // No reconnect should have been attempted
    expect(mockApi.connect).not.toHaveBeenCalled();
  });

  it('should reconnect after MQTT close delay, detach vacbots and clear pollTimer', async () => {
    device().vacbot = mockVacbot;
    // Ensure a pollTimer is set so the detach clear branch is exercised
    device().pollTimer = setInterval(() => {}, 1_000_000);
    const cfg = { ...mockConfig } as any;
    instance.scheduleReconnect(cfg);
    jest.advanceTimersByTime(30_001);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.info).toHaveBeenCalledWith('Attempting Ecovacs reconnect...');
    expect(mockVacbot.disconnectAsync).toHaveBeenCalled();
    expect(device().pollTimer).toBeNull();
    expect(mockApi.connect).toHaveBeenCalled();
  });

  it('should poll clean state with the V2 command on the X2 profile', async () => {
    device().vacbot = mockVacbot;
    jest.clearAllMocks();
    device().pollState();
    expect(mockVacbot.run).toHaveBeenCalledWith('GetCleanState_V2');
    expect(mockVacbot.run).not.toHaveBeenCalledWith('GetCleanState');
  });

  it('should back off on repeated reconnect failures', async () => {
    const cfg = { ...mockConfig } as any;
    // First attempt uses the shortest delay
    instance.scheduleReconnect(cfg);
    expect(mockLog.info).toHaveBeenCalledWith('Scheduling Ecovacs reconnect in 5s (attempt 1)');

    // Each failure escalates: 5s -> 15s -> 30s
    for (const [attempt, seconds] of [
      [2, 15],
      [3, 30],
    ] as [number, number][]) {
      mockApi.connect.mockRejectedValueOnce(new Error('cloud down'));
      jest.advanceTimersByTime(600_000);
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockLog.info).toHaveBeenCalledWith(`Scheduling Ecovacs reconnect in ${seconds}s (attempt ${attempt})`);
    }

    // A successful reconnect resets the schedule
    jest.advanceTimersByTime(600_000);
    await new Promise((resolve) => setImmediate(resolve));
    expect((instance as any).reconnectAttempt).toBe(0);
  });

  it('should retry scheduleReconnect when reconnect attempt fails', async () => {
    device().vacbot = mockVacbot;
    mockApi.connect.mockRejectedValueOnce(new Error('cloud down'));
    const cfg = { ...mockConfig } as any;
    instance.scheduleReconnect(cfg);
    jest.advanceTimersByTime(30_001);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('Reconnect failed'));
    // A new reconnect should be scheduled
    expect((instance as any).isReconnecting).toBe(true);
  });

  // ── Lifecycle methods ─────────────────────────────────────────────────────

  it('should configure', async () => {
    await instance.onConfigure();
    expect(mockLog.info).toHaveBeenCalledWith('onConfigure called');
  });

  it('should change logger level', async () => {
    await instance.onChangeLoggerLevel(LogLevel.DEBUG);
    expect(mockLog.info).toHaveBeenCalledWith('onChangeLoggerLevel called with: debug');
  });

  it('should shutdown and disconnect vacbot', async () => {
    device().vacbot = mockVacbot;
    // Set a timer so detach exercises the clearInterval branch
    device().pollTimer = setInterval(() => {}, 1_000_000);
    await instance.onShutdown('Jest');
    expect(mockLog.info).toHaveBeenCalledWith('onShutdown called with reason: Jest');
    expect(mockVacbot.disconnectAsync).toHaveBeenCalled();
  });

  it('should fall back to disconnect() when disconnectAsync fails', async () => {
    device().vacbot = mockVacbot;
    mockVacbot.disconnectAsync.mockRejectedValueOnce(new Error('disconnect failed'));
    await instance.onShutdown('fallback-test');
    expect(mockVacbot.disconnect).toHaveBeenCalled();
  });

  it('should unregister devices on shutdown when configured', async () => {
    mockConfig.unregisterOnShutdown = true;
    await instance.onShutdown();
    expect(mockLog.info).toHaveBeenCalledWith('onShutdown called with reason: none');
    expect((mockMatterbridge as any).removeAllBridgedEndpoints).toHaveBeenCalled();
    mockConfig.unregisterOnShutdown = false;
  });

  // ── Model registry ─────────────────────────────────────────────────────────

  describe('model registry', () => {
    it('resolves the X2 family by canonical device class', () => {
      const { definition, matched } = resolveModel('e6ofmn');
      expect(matched).toBe(true);
      expect(definition.name).toBe('Deebot X2');
      expect(definition.spotAreaStrategy).toBe('freeClean');
      expect(definition.cleanStatePoll).toBe('GetCleanState_V2');
    });

    it('resolves X2 alias device classes to the same definition', () => {
      for (const alias of ['lf3bn4', 'e6rcnf', 'ip3mmy', 'p7l7iu']) {
        const { definition, matched } = resolveModel(alias);
        expect(matched).toBe(true);
        expect(definition).toBe(MODELS['e6ofmn']);
      }
    });

    it('falls back to the default profile for unknown or missing device classes', () => {
      expect(resolveModel('does-not-exist')).toEqual({ definition: DEFAULT_MODEL, matched: false });
      expect(resolveModel(undefined)).toEqual({ definition: DEFAULT_MODEL, matched: false });
    });
  });

  // ── VacuumDevice with non-X2 profiles ──────────────────────────────────────

  describe('VacuumDevice with other model profiles', () => {
    // Create a standalone device with a mock vacbot and two mapped rooms.
    const makeDevice = (definition: any): any => {
      const d: any = new VacuumDevice(instance, mockLog, { did: 'other-did', name: 'Generic Bot' }, definition);
      d.vacbot = mockVacbot;
      d.commandSettleMs = 0;
      d.spotAreaMap = new Map([
        [1, '0'],
        [2, '1'],
      ]);
      return d;
    };

    it('uses SpotArea_V2 for room cleans on the default profile (no work-mode command sent)', async () => {
      const d = makeDevice(DEFAULT_MODEL);
      d.selectedAreaIds = [1, 2];
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('SpotArea_V2', '0,1', 1);
      expect(mockVacbot.run).not.toHaveBeenCalledWith('Generic', 'setWorkMode', expect.anything());
    });

    it('polls GetCleanState on models where clean state is not push-only', () => {
      const d = makeDevice(DEFAULT_MODEL);
      d.pollState();
      expect(mockVacbot.run).toHaveBeenCalledWith('GetCleanState');
    });

    it('uses the legacy SpotArea command and pins the work mode when the model declares workMode', async () => {
      const d = makeDevice({
        ...DEFAULT_MODEL,
        cleanCommand: 'Clean',
        spotAreaStrategy: 'SpotArea',
        cleanTypeStrategy: 'workMode',
        cleanModes: ['vacuum', 'mop'],
      });
      d.selectedAreaIds = [1, 2];
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 1 });
      expect(mockVacbot.run).toHaveBeenCalledWith('SpotArea', 'start', '0,1');

      // Full clean uses the legacy Clean command
      jest.clearAllMocks();
      d.selectedAreaIds = [];
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('Clean');

      // Mop mode pins work mode 2
      jest.clearAllMocks();
      d.currentCleanMode = 2; // mop
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('Generic', 'setWorkMode', { mode: 2 });

      // Legacy (non-V2) robots stop with the library's stop()
      jest.clearAllMocks();
      d.stopClean();
      expect(mockVacbot.stop).toHaveBeenCalled();
      expect(mockVacbot.run).not.toHaveBeenCalledWith('Generic', 'clean_V2', expect.anything());
    });

    it('ignores selected areas and starts a full clean when spotAreaStrategy is none', async () => {
      const d = makeDevice({ ...DEFAULT_MODEL, spotAreaStrategy: 'none' });
      d.selectedAreaIds = [1];
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
      expect(mockVacbot.run).not.toHaveBeenCalledWith('SpotArea_V2', expect.anything(), expect.anything());
    });

    it('skips the room clean and starts a full clean when no selected area maps to an Ecovacs ID', async () => {
      const d = makeDevice(DEFAULT_MODEL);
      d.selectedAreaIds = [99]; // not in spotAreaMap
      await d.startClean();
      expect(mockVacbot.run).toHaveBeenCalledWith('Clean_V2');
      expect(mockVacbot.run).not.toHaveBeenCalledWith('SpotArea_V2', expect.anything(), expect.anything());
    });

    it('gives a room the same Matter area ID whichever order its details arrive in', async () => {
      // Room details arrive as separate pushes, so their order varies between
      // runs. Numbering by that order made one controller area mean two
      // different rooms across restarts, silently re-pointing saved selections.
      const idsFor = async (rooms: { id: string; name: string }[]): Promise<Record<string, number>> => {
        const d = makeDevice(MODELS['e6ofmn']);
        await d.createRvcDevice(rooms);
        return Object.fromEntries([...d.spotAreaMap].map(([matterId, ecovacsId]: [number, string]) => [ecovacsId, matterId]));
      };
      const rooms = [
        { id: '0', name: 'Kitchen' },
        { id: '1', name: 'Hallway' },
      ];
      expect(await idsFor(rooms)).toEqual(await idsFor([...rooms].reverse()));
    });

    it('falls back to the model family name when the account provides no nickname', () => {
      const d = makeDevice(DEFAULT_MODEL);
      expect(d.name).toBe('Generic Bot');
      const unnamed: any = new VacuumDevice(instance, mockLog, { did: 'x' }, DEFAULT_MODEL);
      expect(unnamed.name).toBe('Ecovacs Vacuum');
    });
  });
});
