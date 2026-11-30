import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenApiPage, fetchApiSpec } from '../src/portal.js';

const param = (name, required) => ({ name, required, description: `${name} 설명` });
const operation = (summary, field) => ({
  parameters: [param('serviceKey', true), param(field, true)],
  get: {
    summary,
    parameters: [param('pageNo', false)],
    responses: { 200: { schema: { type: 'object', properties: {
      body: { type: 'object', properties: { items: { type: 'object', properties: {
        item: { type: 'array', items: { type: 'object', properties: { [field]: { type: 'string', description: '값', properties: {} } } } },
      } } } },
    } } } },
  },
});
const doc = { swagger: '2.0', host: 'apis.data.go.kr/1613000/Sample', basePath: '', paths: { '/GetA': operation('목록 조회', 'citycode'), '/GetB': operation('위치 조회', 'latitude') } };
const html = `<title>샘플 서비스 | 공공데이터포털</title><script>var swaggerJson = \`${JSON.stringify(doc)}\`;</script>`;

test('표가 없으면 swaggerJson 에서 명세를 읽고 serviceKey 는 뺀다', () => {
  const spec = parseOpenApiPage(html);
  assert.equal(spec.found, true);
  assert.equal(spec.endpoint, 'https://apis.data.go.kr/1613000/Sample/GetA');
  assert.deepEqual(spec.operations, [{ id: 'GetA', name: '목록 조회' }, { id: 'GetB', name: '위치 조회' }]);
  assert.deepEqual(spec.request.map((r) => [r.name, r.required]), [['citycode', true], ['pageNo', false]]);
  assert.deepEqual(spec.response, [{ name: 'citycode', ko: '값' }]);
});

test('operation 으로 다른 기능을 고르면 추가 요청 없이 그 명세를 준다', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, status: 200, text: async () => html }; };
  const spec = await fetchApiSpec('15000000', { operation: '위치', fetchImpl });
  assert.equal(spec.endpoint, 'https://apis.data.go.kr/1613000/Sample/GetB');
  assert.deepEqual(spec.response.map((r) => r.name), ['latitude']);
  assert.equal(calls, 1);
});

test('swaggerJson 이 깨져 있으면 명세 없음으로 처리한다', () => {
  const spec = parseOpenApiPage('<title>x</title><script>swaggerJson = `{broken}`</script>');
  assert.equal(spec.found, false);
  assert.equal(spec.reason, 'no_spec');
});
