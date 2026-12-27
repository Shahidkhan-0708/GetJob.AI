// In-memory fake of the Supabase PostgREST client surface this codebase
// uses: chainable select/insert/update/upsert/delete with eq/neq/in/is/
// lte/gte/ilike/not/or filters, order/limit/range, count-head queries,
// single/maybeSingle, and simple foreign-key joins (jobs(*), contacts(*),
// campaigns(*), jobs(title, company)).
//
// It exists so API tests run in-process against the real Express routes
// and middleware instead of being skipped when no live backend/Supabase
// is available. It is a test double for the database only — routing,
// auth, RBAC, validation, and response shaping under test are the real
// production code paths.
import { randomUUID } from 'node:crypto';

let seq = 0;
function timestamp() {
  seq += 1;
  return new Date(Date.now() + seq).toISOString();
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function createFakeSupabase(seed = {}) {
  const tables = new Map();
  const table = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  for (const [name, rows] of Object.entries(seed)) {
    for (const row of rows) table(name).push({ id: randomUUID(), created_at: timestamp(), ...row });
  }

  function project(row, selectCols) {
    if (!selectCols || selectCols.trim() === '*') return { ...row };
    const out = {};
    for (const token of splitTopLevel(selectCols)) {
      const join = token.match(/^(\w+)\((.*)\)$/);
      if (join) {
        const [, rel, cols] = join;
        const fk = `${rel.replace(/s$/, '')}_id`;
        const target = table(rel).find((r) => r.id === row[fk]) || null;
        out[rel] = target ? project(target, cols) : null;
      } else if (token === '*') {
        Object.assign(out, row);
      } else {
        out[token] = row[token] ?? null;
      }
    }
    return out;
  }

  function matches(row, filters) {
    return filters.every((f) => {
      const value = row[f.col];
      switch (f.op) {
        case 'eq': return value === f.val;
        case 'neq': return value !== f.val;
        case 'in': return f.val.includes(value);
        case 'is': return (value ?? null) === f.val;
        case 'not-is': return (value ?? null) !== f.val;
        case 'lte': return value != null && value <= f.val;
        case 'gte': return value != null && value >= f.val;
        case 'lt': return value != null && value < f.val;
        case 'gt': return value != null && value > f.val;
        case 'ilike': {
          if (typeof value !== 'string') return false;
          const pattern = f.val.replace(/%/g, '.*');
          return new RegExp(`^${pattern}$`, 'i').test(value);
        }
        case 'or': return f.val.some((sub) => matches(row, [sub]));
        default: return true;
      }
    });
  }

  function builder(tableName) {
    const state = {
      op: 'select',
      payload: null,
      filters: [],
      orderBy: null,
      limitN: null,
      rangeBounds: null,
      selectCols: null,
      selectCalled: false,
      countHead: false,
      onConflict: null,
      ignoreDuplicates: false,
    };

    function filtered() {
      return table(tableName).filter((row) => matches(row, state.filters));
    }

    function execute() {
      const rows = table(tableName);
      if (state.op === 'insert' || state.op === 'upsert') {
        const incoming = Array.isArray(state.payload) ? state.payload : [state.payload];
        const saved = [];
        for (const item of incoming) {
          if (state.op === 'upsert' && state.onConflict) {
            const keys = state.onConflict.split(',').map((k) => k.trim());
            const existing = rows.find((r) => keys.every((k) => r[k] === item[k]));
            if (existing) {
              if (state.ignoreDuplicates) continue;
              Object.assign(existing, item, { updated_at: timestamp() });
              saved.push(existing);
              continue;
            }
          }
          const row = {
            id: randomUUID(),
            created_at: timestamp(),
            updated_at: timestamp(),
            ...item,
          };
          rows.push(row);
          saved.push(row);
        }
        return {
          data: state.selectCalled ? saved.map((r) => project(r, state.selectCols)) : null,
          error: null,
        };
      }
      if (state.op === 'update') {
        const targets = filtered();
        for (const row of targets) Object.assign(row, state.payload, { updated_at: timestamp() });
        return {
          data: state.selectCalled ? targets.map((r) => project(r, state.selectCols)) : null,
          error: null,
        };
      }
      if (state.op === 'delete') {
        const targets = new Set(filtered());
        tables.set(tableName, rows.filter((r) => !targets.has(r)));
        return { data: null, error: null };
      }
      // select
      let result = filtered();
      if (state.countHead) return { data: null, count: result.length, error: null };
      if (state.orderBy) {
        const { col, ascending } = state.orderBy;
        result = [...result].sort((a, b) => {
          const av = a[col] ?? '';
          const bv = b[col] ?? '';
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return ascending ? cmp : -cmp;
        });
      }
      if (state.rangeBounds) result = result.slice(state.rangeBounds[0], state.rangeBounds[1] + 1);
      if (state.limitN != null) result = result.slice(0, state.limitN);
      return { data: result.map((r) => project(r, state.selectCols)), error: null };
    }

    const query = {
      select(cols = '*', options = {}) {
        state.selectCols = cols;
        state.selectCalled = true;
        if (options.count === 'exact' && options.head) state.countHead = true;
        return query;
      },
      insert(payload) { state.op = 'insert'; state.payload = payload; return query; },
      upsert(payload, options = {}) {
        state.op = 'upsert';
        state.payload = payload;
        state.onConflict = options.onConflict || null;
        state.ignoreDuplicates = Boolean(options.ignoreDuplicates);
        return query;
      },
      update(payload) { state.op = 'update'; state.payload = payload; return query; },
      delete() { state.op = 'delete'; return query; },
      eq(col, val) { state.filters.push({ col, op: 'eq', val }); return query; },
      neq(col, val) { state.filters.push({ col, op: 'neq', val }); return query; },
      in(col, val) { state.filters.push({ col, op: 'in', val }); return query; },
      is(col, val) { state.filters.push({ col, op: 'is', val }); return query; },
      not(col, op, val) {
        state.filters.push({ col, op: op === 'is' ? 'not-is' : `not-${op}`, val });
        return query;
      },
      lte(col, val) { state.filters.push({ col, op: 'lte', val }); return query; },
      gte(col, val) { state.filters.push({ col, op: 'gte', val }); return query; },
      lt(col, val) { state.filters.push({ col, op: 'lt', val }); return query; },
      gt(col, val) { state.filters.push({ col, op: 'gt', val }); return query; },
      ilike(col, val) { state.filters.push({ col, op: 'ilike', val }); return query; },
      or(expression) {
        const subs = splitTopLevel(expression).map((part) => {
          const [col, op, ...rest] = part.split('.');
          return { col, op, val: rest.join('.') };
        });
        state.filters.push({ col: null, op: 'or', val: subs });
        return query;
      },
      order(col, { ascending = true } = {}) {
        state.orderBy = { col, ascending };
        return query;
      },
      limit(n) { state.limitN = n; return query; },
      range(from, to) { state.rangeBounds = [from, to]; return query; },
      async single() {
        const { data, error } = execute();
        if (error) return { data: null, error };
        if (!data || data.length === 0) {
          return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
        }
        return { data: data[0], error: null };
      },
      async maybeSingle() {
        const { data, error } = execute();
        if (error) return { data: null, error };
        return { data: data && data.length > 0 ? data[0] : null, error: null };
      },
      then(resolve, reject) {
        return Promise.resolve().then(execute).then(resolve, reject);
      },
    };
    return query;
  }

  return {
    from: (name) => builder(name),
    rpc: async () => ({ data: [], error: null }),
    // Test-only introspection.
    _tables: tables,
  };
}

// Fake Supabase Auth: maps bearer tokens to users, mirroring
// auth.getUser(token) -> { data: { user }, error }.
export function createFakeAuth(usersByToken) {
  return {
    auth: {
      async getUser(token) {
        const user = usersByToken[token];
        if (!user) return { data: { user: null }, error: { message: 'invalid token' } };
        return { data: { user }, error: null };
      },
    },
  };
}
