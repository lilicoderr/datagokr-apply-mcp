// 공공데이터포털 오픈API 상세 페이지(공개, 로그인 불필요) 파서.
//
//   https://www.data.go.kr/data/<id>/openapi.do 는 서버 렌더링 HTML 이라
//   요청주소·요청변수·응답항목·트래픽 같은 "호출에 필요한 명세"를 그대로 읽을 수 있다.
//   → AI 가 call_api 를 부르기 전에 describe_api 로 정확한 URL/필수 파라미터를 알 수 있다.
//
//   포털 HTML 구조에 의존하므로(베스트 에포트) 파싱은 순수 함수로 분리하고 fixture 로 테스트한다.

const BASE = 'https://www.data.go.kr';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function fromCodePoint(n) { try { return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; } catch { return ''; } }

export function cleanText(s) {
  return String(s ?? '')
    .replace(/<\/?(?:em|b|i|u|mark|span|strong|a)\b[^>]*>/gi, '') // 인라인 강조는 단어를 쪼개지 않게 그냥 제거
    .replace(/<[^>]*>/g, ' ')
    // 이름·10진·16진 엔티티를 한 번만 디코딩(&#034; 같은 포털 표기 포함, 이중 디코딩 방지)
    .replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d+)|#x([0-9a-f]+));/gi,
      (m, name, dec, hex) => (name ? ENTITIES[name.toLowerCase()] : fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))))
    .replace(/\s+/g, ' ')
    .trim();
}

// <strong class="key">키</strong><div class="value">값</div> 쌍
function parseInfo(html) {
  const info = {};
  const re = /<strong class="key">([\s\S]*?)<\/strong>\s*<div class="value">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const k = cleanText(m[1]);
    const v = cleanText(m[2]);
    if (k && !(k in info)) info[k] = v; // 같은 키가 또 나오면(예: 트래픽) 첫 값 유지
  }
  return info;
}

function parseOperations(html) {
  const sel = html.match(/<select[^>]*id="open_api_detail_select"[^>]*>([\s\S]*?)<\/select>/);
  if (!sel) return [];
  return [...sel[1].matchAll(/<option value="(\d+)"[^>]*>([\s\S]*?)<\/option>/g)]
    .map((m) => ({ id: m[1], name: cleanText(m[2]) }));
}

// 표 한 개 → 행 배열 [{ko, name, size, required, sample, desc}]
function parseParamTable(tableHtml) {
  const rows = [];
  for (const tr of tableHtml.match(/<tr[\s\S]*?<\/tr>/g) || []) {
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => cleanText(m[1]));
    if (tds.length < 6) continue;
    const [ko, name, size, division, sample, desc] = tds;
    rows.push({ ko, name, size, required: division === '필', sample: sample === '-' ? '' : sample, desc });
  }
  return rows;
}

// GW 방식 API 는 표 대신 페이지 안의 `swaggerJson`(Swagger 2.0)에 명세를 둔다. 기능(path)별 명세 목록으로 바꾼다.
export function parseSwaggerOperations(html) {
  const raw = String(html || '').match(/swaggerJson\s*=\s*`(\{[\s\S]*?\})`/)?.[1];
  let doc;
  try { doc = JSON.parse(raw ?? ''); } catch { return []; }
  const root = `https://${doc.host || ''}${doc.basePath || ''}`.replace(/\/+$/, '');
  if (!doc.host || !doc.paths) return [];
  return Object.entries(doc.paths).flatMap(([route, methods]) => {
    const get = methods?.get;
    if (!get) return []; // call_api 는 GET 만 지원한다
    return [{
      id: route.replace(/^\//, ''),
      name: cleanText(get.summary || get.description || route),
      endpoint: root + route,
      // 실제 포털은 요청 변수를 path 단계에 둔다. get 단계에 있으면 그것도 합친다. $ref 는 이름이 없어 건너뛴다.
      request: [...(methods.parameters || []), ...(get.parameters || [])].filter((p) => p?.name).map((p) => ({
        ko: cleanText(p.description), name: p.name, size: '', required: Boolean(p.required),
        sample: String(p['x-example'] ?? p.example ?? p.default ?? ''), desc: cleanText(p.description),
      })),
      response: swaggerFields(get.responses?.['200']?.schema),
    }];
  });
}

// 응답 스키마에서 값이 들어 있는 칸(하위 속성이 없는 것)만 모은다.
function swaggerFields(schema, out = [], depth = 0) {
  if (depth > 8) return out;
  for (const [name, prop] of Object.entries((schema?.items || schema)?.properties || {})) {
    const inner = (prop.items || prop).properties;
    if (inner && Object.keys(inner).length) swaggerFields(prop, out, depth + 1);
    else if (!out.some((f) => f.name === name)) out.push({ name, ko: cleanText(prop.description) });
  }
  return out;
}

export function parseOpenApiPage(html) {
  const text = String(html || '');
  const title = cleanText((text.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').split('|')[0].trim();
  const info = parseInfo(text);
  const tables = [...text.matchAll(/<table[^>]*class="[^"]*\bdata\b[^"]*"[\s\S]*?<\/table>/g)].map((m) => m[0]);
  const request = tables[0] ? parseParamTable(tables[0]) : [];
  const response = tables[1] ? parseParamTable(tables[1]) : [];

  const endpoint = info['요청주소'] || null;
  const detailPk = (text.match(/id="publicDataDetailPk"[^>]*value="([^"]+)"/) || [])[1] || null;
  const apiType = info['API 유형'] || null;
  // 표에서 못 읽었을 때만 swagger 명세를 쓴다.
  const swagger = endpoint || request.length ? [] : parseSwaggerOperations(text);
  const first = swagger[0];
  const found = Boolean(title && (endpoint || request.length || first));
  // 못 읽은 이유를 구분해 호출부가 정확한 안내를 하게 한다
  const reason = found ? null : (apiType && !/REST/i.test(apiType) ? 'not_rest' : 'no_spec');
  const serviceUrl = info['서비스 URL'] || null;
  return {
    title,
    provider: info['제공기관'] || null,
    description: info['설명'] || null,
    updated: info['수정일'] || info['최종수정일'] || info['최종 수정일'] || null,
    format: info['데이터 포맷'] || null,
    apiType,
    detailPk,
    reviewType: info['심의유형'] || null,
    cost: info['비용부과유무'] || null,
    applications: info['활용신청 수'] || null,
    traffic: info['신청 가능 트래픽'] || null,
    approval: info['활용승인 절차'] || info['심의유형'] || null,
    endpoint: first ? first.endpoint : endpoint,
    serviceUrl: first ? first.endpoint.replace(/\/[^/]*$/, '') : serviceUrl,
    operations: first ? swagger.map(({ id, name }) => ({ id, name })) : parseOperations(text),
    request: (first ? first.request : request).filter((r) => !/^service\s*key$/i.test(r.name)), // 서비스키는 서버가 자동 부착
    response: first ? first.response : response,
    ...(first ? { swagger } : {}),
    found,
    reason,
  };
}

// 필수 파라미터만 골라 call_api 호출 예시(params 객체)를 만든다 (샘플값 사용)
export function buildExampleParams(request = []) {
  const params = {};
  for (const r of request) {
    if (r.required) params[r.name] = r.sample || '';
  }
  return params;
}

// ── 검색 결과 ──
//   https://www.data.go.kr/tcs/dss/selectDataSetList.do?dType=API&keyword=... (공개)
//   결과 카드(.in-result-item): 분류 배지, 형식(XML/JSON), 제목 링크, 요약, 제공기관/수정일/조회수/활용신청/키워드
export function parseSearchResults(html) {
  const text = String(html || '');
  const totalM = text.match(/전체\s*<span>\s*([\d,]+)\s*건/);
  const total = totalM ? Number(totalM[1].replace(/,/g, '')) : null;
  const starts = [...text.matchAll(/<div class="in-result-item">/g)].map((m) => m.index);
  const items = [];
  starts.forEach((s, i) => {
    const block = text.slice(s, starts[i + 1] ?? s + 6000);
    const link = block.match(/<a href="\/data\/(\d+)\/openapi\.do"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) return; // 파일데이터 등 openapi 가 아닌 카드는 제외
    const meta = {};
    for (const m of block.matchAll(/<strong>([\s\S]*?)<\/strong>\s*([\s\S]*?)<\/li>/g)) meta[cleanText(m[1])] = cleanText(m[2]);
    const categories = [...(block.match(/apply-result-category[\s\S]*?<\/div>/)?.[0] || '').matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((m) => cleanText(m[1]));
    items.push({
      id: link[1],
      title: cleanText(link[2]),
      format: (block.match(/data-ext="([^"]+)"/) || [])[1] || null,
      category: categories[0] || null,
      provider: meta['제공기관'] || categories[1] || null,
      summary: cleanText((block.match(/class="apply-result-summary">([\s\S]*?)<\/span>/) || [])[1] || ''),
      applications: meta['활용신청'] || null,
      updated: meta['수정일'] || null,
      link: `${BASE}/data/${link[1]}/openapi.do`,
    });
  });
  return { total, items };
}

/**
 * @param {any} query
 * @param {import('./types.js').Options} [options]
 */
export async function searchDatasets(query, { page = 1, perPage = 10, ...net } = {}) {
  if (!String(query || '').trim()) throw portalError('검색어(query)가 필요합니다.', 'query is required.');
  const url = `${BASE}/tcs/dss/selectDataSetList.do?dType=API&keyword=${encodeURIComponent(query)}&currentPage=${page}&perPage=${perPage}`;
  return { url, ...parseSearchResults(await fetchPage(url, { ...net, what: '검색 페이지' })) };
}

// 개인회원이 개발단계에서 바로(자동승인) 쓸 수 있는 REST API 인가?
export function isAutoApprovable(spec) {
  if (!spec?.found && !spec?.title) return false;
  const rest = !spec.apiType || /REST/i.test(spec.apiType);
  const dev = String(spec.approval || '').match(/개발단계\s*:\s*([^/]+)/)?.[1] ?? String(spec.approval || '');
  return rest && /자동승인/.test(dev);
}

// 동시 실행 수를 제한하는 map
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * 키워드로 "개발단계 자동승인 REST" API 만 골라낸다 — 브라우저/로그인 없이 공개 페이지만 사용.
 * 검색 결과(최대 maxPages 페이지)의 각 상세 페이지를 4개씩 병렬로 읽어 필터링한다.
 */
/**
 * @param {any} keyword
 * @param {import('./types.js').Options} [options]
 */
export async function findApplyTargets(keyword, { limit = 10, maxPages = 3, concurrency = 4, fetchImpl } = {}) {
  const targets = [];
  const seen = new Set();
  let scanned = 0;
  for (let page = 1; page <= maxPages && targets.length < limit; page++) {
    const { items } = await searchDatasets(keyword, { page, fetchImpl });
    if (!items.length) break;
    const fresh = items.filter((it) => !seen.has(it.id));
    fresh.forEach((it) => seen.add(it.id));
    const specs = await mapLimit(fresh, concurrency, (it) => fetchApiSpec(it.id, { fetchImpl }).catch(() => null));
    fresh.forEach((it, i) => {
      scanned++;
      const spec = specs[i];
      if (spec && targets.length < limit && isAutoApprovable(spec)) {
        targets.push({
          id: it.id, name: it.title, provider: it.provider, applications: it.applications,
          traffic: spec.traffic, approval: spec.approval, hasEndpoint: Boolean(spec.endpoint),
        });
      }
    });
  }
  return { keyword, scanned, count: targets.length, targets };
}

// 사람이 읽을 한국어 메시지 + 영어 hint 를 가진 오류
export function portalError(message, hint) {
  return Object.assign(new Error(message), { hint });
}

// 포털 페이지 1건을 가져온다. 네트워크/HTTP 실패를 모두 한국어 message + 영어 hint 로 바꾼다.
async function fetchPage(url, { fetchImpl = (u, init) => globalThis.fetch(u, init), timeoutMs = 15000, init = /** @type {any} */ ({}), what = '페이지' } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      ...init, headers: { 'User-Agent': 'Mozilla/5.0 datagokr-apply-mcp', ...(init.headers || {}) }, signal: ctrl.signal,
    });
  } catch (e) {
    const timeout = e?.name === 'AbortError';
    throw portalError(
      timeout ? `${what} 응답이 ${Math.round(timeoutMs / 1000)}초 안에 오지 않았어요. 잠시 후 다시 시도하세요.`
        : `${what}를 가져오지 못했어요(네트워크 오류: ${e?.message || e}). 인터넷 연결을 확인하세요.`,
      timeout ? 'Portal request timed out; retry later.' : 'Network error reaching data.go.kr; check connectivity.');
  } finally { clearTimeout(timer); }
  if (res.status === 404) {
    throw portalError(`${what}가 없어요(HTTP 404). id 가 맞는지 확인하세요: ${url}`, 'Not found: check the data id (use search_datasets).');
  }
  if (!res.ok) {
    throw portalError(`${what}를 가져오지 못했어요(HTTP ${res.status}). 잠시 후 다시 시도하세요: ${url}`,
      `Portal returned HTTP ${res.status}; retry later or open the URL manually.`);
  }
  return res.text();
}

const pkOf = (id) => String(id || '').match(/\d{5,}/)?.[0];

/**
 * 상세 페이지 명세. operation(오퍼레이션 id 또는 이름 일부)을 주면 포털 페이지가 쓰는 공개 조회 경로
 * (/tcs/dss/selectApiDetailFunction.do)로 그 기능의 요청주소/변수/응답을 가져온다.
 * @param {any} id
 * @param {import('./types.js').Options} [options]
 */
export async function fetchApiSpec(id, { operation, ...net } = {}) {
  const pk = pkOf(id);
  if (!pk) throw portalError('데이터 id(숫자, 예 15012690)를 넣어주세요.', 'Pass a numeric data id such as 15012690.');
  const url = `${BASE}/data/${pk}/openapi.do`;
  /** @type {any} */
  const spec = { id: pk, pageUrl: url, ...parseOpenApiPage(await fetchPage(url, { ...net, what: '상세 페이지' })) };
  if (operation == null || operation === '') return spec;
  const q = String(operation).trim();
  const op = spec.operations.find((o) => o.id === q) || spec.operations.find((o) => o.name.includes(q) || o.id.includes(q));
  if (!op) {
    throw portalError(`상세기능 '${q}' 을(를) 찾지 못했어요. 가능한 기능: ${spec.operations.map((o) => o.name).join(', ') || '(단일 기능)'}`,
      'Unknown operation; pick one of operations[] from describe_api.');
  }
  if (spec.swagger) {
    const picked = spec.swagger.find((o) => o.id === op.id);
    return { ...spec, operation: op, endpoint: picked.endpoint, request: picked.request.filter((r) => !/^service\s*key$/i.test(r.name)), response: picked.response };
  }
  if (!spec.detailPk) {
    throw portalError('기능별 명세 조회에 필요한 값을 페이지에서 찾지 못했어요. 포털 페이지에서 직접 확인하세요: ' + url,
      'Portal layout changed: detail pk missing; open pageUrl manually.');
  }
  const body = new URLSearchParams({ oprtinSeqNo: op.id, publicDataDetailPk: spec.detailPk, publicDataPk: pk }).toString();
  const frag = parseOpenApiPage(await fetchPage(`${BASE}/tcs/dss/selectApiDetailFunction.do`, {
    ...net, what: '기능별 명세',
    init: { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: url } },
  }));
  const merged = { ...spec, operation: op, endpoint: frag.endpoint ?? spec.endpoint, request: frag.request, response: frag.response };
  if (frag.traffic) merged.traffic = frag.traffic;
  merged.found = Boolean(merged.endpoint || merged.request.length);
  return merged;
}
