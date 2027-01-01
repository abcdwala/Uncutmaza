import { errorResponse } from './utils.js';

export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const parts = pattern.replace(/^\/+|\/+$/g, '').split('/');
    this.routes.push({ method: method.toUpperCase(), parts, handler, pattern });
  }

  get(pattern, handler) { this.add('GET', pattern, handler); }
  post(pattern, handler) { this.add('POST', pattern, handler); }
  put(pattern, handler) { this.add('PUT', pattern, handler); }
  patch(pattern, handler) { this.add('PATCH', pattern, handler); }
  delete(pattern, handler) { this.add('DELETE', pattern, handler); }

  async handle(request, ctx) {
    const url = new URL(request.url);
    const reqMethod = request.method.toUpperCase();
    const pathParts = url.pathname.replace(/^\/+|\/+$/g, '').split('/');

    for (const route of this.routes) {
      if (route.method !== reqMethod) continue;
      if (route.parts.length !== pathParts.length) continue;

      const params = {};
      let matched = true;
      for (let i = 0; i < route.parts.length; i += 1) {
        const rp = route.parts[i];
        const pp = pathParts[i];
        if (rp.startsWith(':')) {
          params[rp.slice(1)] = decodeURIComponent(pp);
        } else if (rp !== pp) {
          matched = false;
          break;
        }
      }

      if (matched) {
        return route.handler(request, { ...ctx, params });
      }
    }

    return errorResponse('API endpoint not found.', 404, 'NOT_FOUND');
  }
}
