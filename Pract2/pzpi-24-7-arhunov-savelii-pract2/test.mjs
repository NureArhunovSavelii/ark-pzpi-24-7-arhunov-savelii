import test from 'node:test';
import assert from 'node:assert/strict';
import * as oldRental from './before/rental.ts';
import * as newRental from './after/rental.ts';
import * as oldHistory from './before/history.ts';
import * as newHistory from './after/history.ts';
import { BikeStation as BeforeStation } from './before/station.ts';
import { BikeStation as AfterStation } from './after/station.ts';

// Each version must satisfy the same independent expectations.
for (const [minutes, hours, fee] of [[0, 0, 0], [1, 1, 40], [59, 1, 40], [60, 1, 40], [61, 2, 80]]) {
  test('rental: ' + minutes + ' min', () => {
    for (const { BikeRental } of [oldRental, newRental]) {
      const rental = new BikeRental(minutes);
      assert.equal(rental.startedHours(), hours);
      assert.equal(rental.fee(), fee);
    }
  });
}

for (const [names, expected] of [
  [[], undefined],
  [['Центр'], 'Центр'],
  [['Парк', 'Центр'], 'Центр'],
  [['Парк', 'Парк'], 'Парк'],
  [['Центр', ''], ''],
]) {
  test('history: ' + JSON.stringify(names), () => {
    for (const { lastStationName } of [oldHistory, newHistory]) {
      assert.equal(lastStationName([...names]), expected);
    }
  });
}

for (const [capacity, occupied, free] of [[0, 0, 0], [1, 0, 1], [8, 8, 0], [8, 7, 1], [12, 4, 8]]) {
  test('station: ' + occupied + ' of ' + capacity, () => {
    const before = new BeforeStation();
    const after = new AfterStation();
    assert.equal(before.calc(capacity, occupied), free);
    assert.equal(after.availableDocks(capacity, occupied), free);
    assert.equal(before.canReturnBike(capacity, occupied), free > 0);
    assert.equal(after.canReturnBike(capacity, occupied), free > 0);
  });
}
