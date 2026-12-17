/* Shared Events API client. Configure BB_API_BASE for file:// / desktop builds; leave blank on Worker-hosted pages. */
(function (w) {
  'use strict';
  const ADMIN_KEY = 'bb_admin_token', CUSTOMER_KEY = 'bb_customer_token';
  const base = () => {
    try { let s = localStorage.getItem('bb_api_base') || w.BB_API_BASE || 'https://events-by-buddies-and-bites.travellingworldinstyle.workers.dev'; while (s.endsWith('/')) s = s.slice(0, -1); return s; }
    catch (_) { let s = w.BB_API_BASE || ''; while (s.endsWith('/')) s = s.slice(0, -1); return s; }
  };
  async function request(path, options) {
    const o = options || {}, headers = new Headers(o.headers || {});
    headers.set('Accept', 'application/json');
    if (o.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const token = o.token || '';
    if (token) headers.set('Authorization', 'Bearer ' + token);
    const response = await fetch(base() + path, { ...o, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || ('Request failed (' + response.status + ')'));
    return data;
  }
  const json = (method, body, token) => ({ method, body: JSON.stringify(body || {}), token });
  const api = {
    setBase(url) { try { let s = String(url || ''); while (s.endsWith('/')) s = s.slice(0, -1); localStorage.setItem('bb_api_base', s); } catch (_) {} },
    getBase: base,
    request,
    store: () => request('/api/store'),
    signup: async body => { const r = await request('/api/signup', json('POST', body)); try { if (r.token) localStorage.setItem(CUSTOMER_KEY, r.token); } catch (_) {} return r; },
    login: async body => { const r = await request('/api/login', json('POST', body)); try { localStorage.setItem(CUSTOMER_KEY, r.token); } catch (_) {} return r; },
    customer: (path, options) => request(path, { ...(options || {}), token: (options && options.token) || (function(){try{return localStorage.getItem(CUSTOMER_KEY)||''}catch(_){return ''}})() }),
    logoutCustomer() { try { localStorage.removeItem(CUSTOMER_KEY); } catch (_) {} },
    adminLogin: async password => { const r = await request('/api/admin/login', json('POST', { password })); try { sessionStorage.setItem(ADMIN_KEY, r.token); } catch (_) {} return r; },
    admin: (path, body, method) => { let t=''; try { t=sessionStorage.getItem(ADMIN_KEY)||''; } catch (_) {} return request(path, body === undefined ? { method: method || 'GET', token:t } : json(method || 'POST', body, t)); },
    adminLogout: async () => { try { await api.admin('/api/admin/logout', {}); } finally { try { sessionStorage.removeItem(ADMIN_KEY); } catch (_) {} } }
  };
  w.BBApi = api;
})(window);
