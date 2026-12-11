import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHaServiceCall,
  classifyDomain,
  computeRoomEnvironments,
  formatBinarySensorState,
  formatEntityReading,
  isStateStale,
  isSupportedHaEntity,
  parseEntityCapabilities,
  resolveSafetyLevel,
  type HomeEntityView,
} from '../../shared/home.js';

test('M0 supported entity filtering excludes camera and system domains while covering smart home domains', () => {
  assert.equal(isSupportedHaEntity('light.living'), true);
  assert.equal(isSupportedHaEntity('switch.nas_plug'), true);
  assert.equal(isSupportedHaEntity('fan.purifier'), true);
  assert.equal(isSupportedHaEntity('vacuum.roborock'), true);
  assert.equal(isSupportedHaEntity('lock.front_door'), true);
  assert.equal(isSupportedHaEntity('sensor.living_temp'), true);
  assert.equal(isSupportedHaEntity('binary_sensor.kitchen_leak'), true);
  assert.equal(isSupportedHaEntity('automation.night_lights'), true);
  assert.equal(isSupportedHaEntity('script.good_night'), true);
  assert.equal(isSupportedHaEntity('camera.living_cam'), false);
  assert.equal(isSupportedHaEntity('homeassistant.core'), false);
  assert.equal(isSupportedHaEntity('shell_command.reboot'), false);
});

test('M0 capability parsing and semantic formatting handle all core domains without fabricating unknown values', () => {
  const lightCaps = parseEntityCapabilities('light', {
    supported_color_modes: ['color_temp', 'rgb'],
    min_color_temp_kelvin: 2700,
    max_color_temp_kelvin: 6500,
  });
  assert.equal(lightCaps.brightness, true);
  assert.equal(lightCaps.colorTemp, true);
  assert.equal(lightCaps.rgb, true);
  assert.equal(lightCaps.minColorTempKelvin, 2700);

  const climateCaps = parseEntityCapabilities('climate', {
    hvac_modes: ['off', 'cool', 'heat', 'auto'],
    min_temp: 16,
    max_temp: 30,
    fan_modes: ['auto', 'low', 'high'],
  });
  assert.deepEqual(climateCaps.hvacModes, ['off', 'cool', 'heat', 'auto']);
  assert.deepEqual(climateCaps.fanModes, ['auto', 'low', 'high']);

  const unknownReading = formatEntityReading('sensor', 'unknown', { device_class: 'temperature', unit_of_measurement: '°C' });
  assert.equal(unknownReading.displayState, '未知');
  assert.equal(unknownReading.paramValue, null);

  assert.equal(formatBinarySensorState('occupancy', 'on'), '有人');
  assert.equal(formatBinarySensorState('occupancy', 'off'), '无人');
  assert.equal(formatBinarySensorState('moisture', 'on'), '漏水告警');
  assert.equal(formatBinarySensorState('door', 'unknown'), '未知');

  assert.deepEqual(classifyDomain('binary_sensor', 'moisture'), { kind: '安防', category: '门锁安防' });
  assert.deepEqual(classifyDomain('fan'), { kind: '空气风扇', category: '空气清洁' });
});

test('M0 safety level resolution enforces L1/L2/L3 policy strictly', () => {
  assert.equal(resolveSafetyLevel({ domain: 'light', action: 'turn_on' }).level, 'L1');
  assert.equal(resolveSafetyLevel({ domain: 'lock', action: 'lock' }).level, 'L1');
  assert.equal(resolveSafetyLevel({ domain: 'lock', action: 'unlock' }).level, 'L3');
  assert.equal(resolveSafetyLevel({ domain: 'valve', action: 'close_valve' }).level, 'L3');
  assert.equal(resolveSafetyLevel({ domain: 'switch', action: 'turn_off', prefSafety: 'protected' }).level, 'L3');
  assert.equal(resolveSafetyLevel({ domain: 'switch', action: 'turn_off', prefSafety: 'confirm' }).level, 'L2');
  assert.equal(resolveSafetyLevel({ domain: 'light', action: 'turn_off', isBatch: true }).level, 'L2');
  assert.equal(resolveSafetyLevel({ domain: 'scene', action: 'turn_on' }).level, 'L2');
  assert.equal(resolveSafetyLevel({ domain: 'scene', action: 'turn_on', prefSafety: 'instant', source: 'web' }).level, 'L1');
  assert.equal(resolveSafetyLevel({ domain: 'light', action: 'turn_on', source: 'agent' }).level, 'L2');
});

test('M0 service whitelist blocks dangerous domains and validates parameter ranges', () => {
  const blocked = buildHaServiceCall('homeassistant', 'restart');
  assert.equal(blocked.ok, false);
  const blockedShell = buildHaServiceCall('shell_command', 'run');
  assert.equal(blockedShell.ok, false);
  const badTemp = buildHaServiceCall('climate', 'set_temperature', { temperature: 99 });
  assert.equal(badTemp.ok, false);
  const okTemp = buildHaServiceCall('climate', 'set_temperature', { temperature: 25.5 });
  assert.equal(okTemp.ok, true);
  if (okTemp.ok) {
    assert.equal(okTemp.call.service, 'set_temperature');
    assert.deepEqual(okTemp.call.data, { temperature: 25.5 });
  }
  const okLight = buildHaServiceCall('light', 'set_brightness', { brightness_pct: 65, color_temp_kelvin: 4000 });
  assert.equal(okLight.ok, true);
  if (okLight.ok) {
    assert.equal(okLight.call.service, 'turn_on');
    assert.deepEqual(okLight.call.data, { brightness_pct: 65, color_temp_kelvin: 4000 });
  }
});

test('M0 room environment aggregation and freshness helper work accurately', () => {
  const base: Omit<HomeEntityView, 'id' | 'name' | 'originalName' | 'domain' | 'state' | 'deviceClass' | 'on'> = {
    room: '客厅',
    areaId: 'living',
    floorName: '一楼',
    kind: '传感器',
    category: '传感器',
    displayState: '',
    unknown: false,
    offline: false,
    haDeviceId: '',
    haDeviceName: '',
    manufacturer: '',
    model: '',
    unit: '',
    entityCategory: '',
    haDisabled: false,
    haHidden: false,
    isPrimary: true,
    pinned: false,
    visibility: 'auto',
    safetyLevel: 'auto',
    effectiveSafety: 'L1',
    voiceAliases: [],
    attributes: {},
    capabilities: {},
    lastChanged: '',
    lastConfirmedAt: new Date().toISOString(),
    source: 'ha',
  };
  const rooms = computeRoomEnvironments(
    [
      { ...base, id: 'sensor.t', name: '温度', originalName: '温度', domain: 'sensor', state: '24.5', deviceClass: 'temperature', on: false },
      { ...base, id: 'sensor.h', name: '湿度', originalName: '湿度', domain: 'sensor', state: '52', deviceClass: 'humidity', on: false },
      { ...base, id: 'binary_sensor.occ', name: '人体', originalName: '人体', domain: 'binary_sensor', state: 'on', deviceClass: 'occupancy', on: true },
      { ...base, id: 'light.main', name: '主灯', originalName: '主灯', domain: 'light', state: 'on', deviceClass: '', on: true },
    ],
    [{ id: 'living', name: '客厅', floorId: 'f1', floorName: '一楼', sortOrder: 0 }],
  );
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].temperature, 24.5);
  assert.equal(rooms[0].humidity, 52);
  assert.equal(rooms[0].occupied, true);
  assert.equal(rooms[0].activeDevices, 1);
  assert.equal(isStateStale('', 10_000), true);
  assert.equal(isStateStale(new Date(9_000).toISOString(), 10_000, 5_000), false);
  assert.equal(isStateStale(new Date(1_000).toISOString(), 10_000, 5_000), true);
});
