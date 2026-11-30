import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDetailServiceKey, validateServiceKeys } from '../src/keyextract.js';

// 가짜 키. 실제 포털 상세 화면은 숨은 칸에 64자 키를 둔다.
const HEX = '0123456789abcdef'.repeat(4);

test('상세 화면의 input#ServiceKey 에서 키를 읽는다', () => {
  const keys = extractDetailServiceKey(`<form id="searchVO"><input type="hidden" id="ServiceKey" value="${HEX}"></form>`);
  assert.deepEqual(keys, { encoding: HEX, decoding: HEX });
  assert.equal(validateServiceKeys(keys).ok, true);
});

test('속성 순서가 달라도 읽고, %인코딩 값은 풀어서 짝을 만든다', () => {
  const decoding = `${'A'.repeat(60)}+/==`;
  const encoding = encodeURIComponent(decoding);
  assert.deepEqual(extractDetailServiceKey(`<input value='${encoding}' type='hidden' id='ServiceKey'/>`), { encoding, decoding });
});

test('칸이 없거나 비어 있으면 null', () => {
  assert.equal(extractDetailServiceKey('<input id="publicDataDetailPk" value="x">'), null);
  assert.equal(extractDetailServiceKey('<input id="ServiceKey" value="">'), null);
  assert.equal(extractDetailServiceKey('<input data-id="ServiceKey" value="x">'), null);
});
