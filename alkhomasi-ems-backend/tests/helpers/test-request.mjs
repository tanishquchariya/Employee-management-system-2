/**
 * A minimal in-process HTTP client for the verification suites.
 *
 * This replaces supertest. The suites are meant to run immediately after
 * `npm install` with no extra packages — an extra dependency is one more thing
 * that can be missing, and a missing test dependency looks like a broken
 * deliverable. Node 18+ ships fetch, so nothing beyond the standard library is
 * needed.
 *
 * The API mirrors the small slice of supertest the suites use:
 *   await request(app).get('/path')
 *   await request(app).post('/path').set('Authorization', '...').send({ ... })
 * resolving to { status, body, text }.
 */

function method(app, verb) {
  return (path) => {
    const headers = {};
    let payload;
    let sent = false;

    async function execute() {
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
      });

      try {
        const { port } = server.address();
        const init = { method: verb, headers: { Accept: 'application/json', ...headers } };

        if (sent) {
          if (typeof payload === 'string') {
            // Raw string bodies are passed through untouched, so malformed-JSON
            // cases reach the server exactly as written.
            init.body = payload;
            if (!Object.keys(init.headers).some((h) => h.toLowerCase() === 'content-type')) {
              init.headers['Content-Type'] = 'application/json';
            }
          } else if (payload !== undefined) {
            init.body = JSON.stringify(payload);
            init.headers['Content-Type'] = init.headers['Content-Type'] ?? 'application/json';
          }
        }

        const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
        const text = await response.text();

        let body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = text;
        }

        return { status: response.status, body: body ?? {}, text, headers: response.headers };
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }

    const thenable = {
      set(key, value) { headers[key] = value; return thenable; },
      send(value) { payload = value; sent = true; return thenable; },
      then(onFulfilled, onRejected) { return execute().then(onFulfilled, onRejected); },
      catch(onRejected) { return execute().catch(onRejected); },
      finally(onFinally) { return execute().finally(onFinally); },
    };
    return thenable;
  };
}

export default function request(app) {
  return {
    get: method(app, 'GET'),
    post: method(app, 'POST'),
    put: method(app, 'PUT'),
    patch: method(app, 'PATCH'),
    delete: method(app, 'DELETE'),
    head: method(app, 'HEAD'),
  };
}
