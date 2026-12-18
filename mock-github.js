// Подделка GitHub Contents API для тестов: хранит файлы в памяти, умеет sha, 404, 409/422.
export function createMockGithub({ token = 'tok', repo = 'me/podhody-data', isPrivate = true, files = {} } = {}) {
  const state = { files, calls: [], failNext: null, down: false, version: 0, isPrivate };
  const sha = () => `sha${++state.version}`;
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method || 'GET';
    state.calls.push(`${method} ${u.pathname}`);
    if (state.down) throw new TypeError('Failed to fetch');
    if (state.failNext) {
      const f = state.failNext;
      state.failNext = null;
      return json(f.status, { message: f.message || 'err' }, f.headers);
    }
    if (init.headers?.Authorization !== `Bearer ${token}`) return json(401, { message: 'Bad credentials' });
    const base = `/repos/${repo}`;
    if (u.pathname === base) return json(200, { full_name: repo, private: state.isPrivate });
    const m = u.pathname.startsWith(`${base}/contents/`) ? u.pathname.slice(base.length + 10) : null;
    if (m == null) return json(404, { message: 'Not Found' });
    if (method === 'GET') {
      const f = state.files[m];
      if (!f) return json(404, { message: 'Not Found' });
      if (init.headers.Accept?.includes('raw')) return new Response(f.text, { status: 200 });
      const content = Buffer.from(f.text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');
      return json(200, { type: 'file', encoding: 'base64', size: f.text.length, content, sha: f.sha });
    }
    if (method === 'PUT') {
      const body = JSON.parse(init.body);
      const f = state.files[m];
      if (f && body.sha !== f.sha) return json(409, { message: `${m} does not match ${f.sha}` });
      if (!f && body.sha) return json(422, { message: 'Invalid request' });
      if (f && !body.sha) return json(422, { message: 'sha wasn\u2019t supplied' });
      state.files[m] = { text: Buffer.from(body.content, 'base64').toString('utf8'), sha: sha() };
      return json(f ? 200 : 201, { content: { sha: state.files[m].sha } });
    }
    return json(405, {});
  }
  return { fetch, state };
}
