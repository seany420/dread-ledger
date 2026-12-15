// Cross-device sync: reads and writes one JSON file in a private GitHub repo.
// Each push is a commit, so the repo's history doubles as a versioned backup.
window.HL = window.HL || {};

HL.GitHubStore = (function () {
  const API = 'https://api.github.com';
  const PATH = 'ledger.json';

  function headers(token, accept) {
    // Only CORS-safe headers: a custom header can make the browser block the request outright.
    return {
      Authorization: 'Bearer ' + token,
      Accept: accept || 'application/vnd.github+json'
    };
  }

  async function call(url, opts) {
    const r = await fetch(url, Object.assign({ cache: 'no-store' }, opts));
    if (!r.ok) {
      let msg = '';
      try { msg = (await r.json()).message || ''; } catch (e) { /* no body */ }
      const e = new Error(msg || 'HTTP ' + r.status);
      e.status = r.status;
      throw e;
    }
    return r;
  }

  // UTF-8 safe base64 (reviews have curly quotes, accents, emoji).
  function enc(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  function dec(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  async function user(token) {
    return (await call(`${API}/user`, { headers: headers(token) })).json();
  }

  // Repos this token can see (fine-grained tokens only list the ones they were granted).
  async function visibleRepos(token) {
    const r = await call(`${API}/user/repos?per_page=100&sort=updated`, { headers: headers(token) });
    return (await r.json()).map((x) => ({ name: x.full_name, private: x.private, push: !!(x.permissions && x.permissions.push) }));
  }

  async function repoInfo({ repo, token }) {
    return (await call(`${API}/repos/${repo}`, { headers: headers(token) })).json();
  }

  async function read({ repo, token }) {
    const url = `${API}/repos/${repo}/contents/${PATH}`;
    let j;
    try {
      j = await (await call(url, { headers: headers(token) })).json();
    } catch (e) {
      if (e.status !== 404) throw e;
      await repoInfo({ repo, token }); // throws 404 if the repo itself is missing
      return { sha: null, text: null };
    }
    if (j.content && j.encoding === 'base64') return { sha: j.sha, text: dec(j.content) };
    // Files over 1 MB come back without content; fetch them raw.
    const raw = await call(url, { headers: headers(token, 'application/vnd.github.raw+json') });
    return { sha: j.sha, text: await raw.text() };
  }

  async function write({ repo, token, text, sha, message }) {
    const body = { message, content: enc(text) };
    if (sha) body.sha = sha;
    const r = await call(`${API}/repos/${repo}/contents/${PATH}`, {
      method: 'PUT',
      headers: Object.assign(headers(token), { 'Content-Type': 'application/json' }),
      body: JSON.stringify(body)
    });
    return (await r.json()).content.sha;
  }

  function explain(e) {
    if (!e.status) return 'Couldn\'t reach GitHub. Check your connection. If you\'re online, a content blocker or private-relay setting may be blocking api.github.com.';
    if (e.status === 401) return 'GitHub rejected the token. It may be expired or mistyped.';
    if (e.status === 403) return 'The token can\'t write here. It needs "Contents: Read and write" on this repo.';
    if (e.status === 404) return 'Repo not found, or the token doesn\'t have access to it.';
    if (e.status === 409 || e.status === 422) return 'Another device saved at the same moment. Try again.';
    return `GitHub error ${e.status}: ${e.message}`;
  }

  function cleanToken(t) {
    return String(t || '').replace(/^\s*bearer\s+/i, '').replace(/[\s"'`\u200B-\u200D\uFEFF]/g, '');
  }

  return { user, visibleRepos, repoInfo, read, write, explain, cleanToken, PATH };
})();
