import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSuccessCode, describeResultCode } from '../src/datago.js';
import { extractItems } from '../src/items.js';

// 전국 공영자전거 API 의 실제 응답 모양(값은 줄임): response 감싸개 없이 body.item, 정상 코드는 K0
const body = { header: { resultCode: 'K0', resultMsg: 'NORMAL_SERVICE' }, body: { totalCount: 2, pageNo: 1, numOfRows: 2, item: [{ rntstnId: 'ST-1' }, { rntstnId: 'ST-2' }] } };

test('K0 는 정상 코드다', () => {
  assert.equal(isSuccessCode('K0'), true);
  assert.equal(describeResultCode('K0'), '정상');
  assert.equal(isSuccessCode('K1'), false);
});

test('response 없이 body.item 에 담긴 항목도 꺼낸다', () => {
  const r = extractItems(body);
  assert.deepEqual(r.items.map((i) => i.rntstnId), ['ST-1', 'ST-2']);
  assert.equal(r.totalCount, 2);
});
