import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCodeIndex, readCargo } from '../src/code.js';
import { compile } from '../src/compile.js';
import { callersOf } from '../src/context.js';

const FILES: Record<string, string> = {
  'armature/system.yaml': 'name: Shop\nheadline: Sells things.\n',
  'armature/nodes/api.yaml': 'kind: service\nrole: order API\ncode: [crates/api/**]\n',
  'armature/nodes/shared.yaml': 'kind: library\nrole: shared types\ncode: [crates/shared/**]\n',
  'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n',
  'crates/api/Cargo.toml': '[package]\nname = "shop-api"\npublish = false\n\n[dependencies]\nshop-shared = { path = "../shared" }\n',
  'crates/shared/Cargo.toml': '[package]\nname = "shop-shared" # the shared crate\npublish = false\n',
  'crates/shared/src/lib.rs': '//! Shared types.\npub mod models;\npub use models::Order;\n',
  'crates/shared/src/dead.rs': 'pub fn nobody() {}\n',
  'crates/shared/src/models.rs': [
    'use serde::{Deserialize, Serialize};',
    'use uuid::Uuid;',
    '',
    '/// One customer order.',
    '/// Kept until it ships.',
    '#[derive(Debug, Serialize, Deserialize)]',
    '#[serde(rename_all = "camelCase")]',
    'pub struct Order {',
    '    pub id: Uuid,',
    '    pub customer_name: String,',
    '    pub items: Vec<Item>,',
    '    #[serde(default)]',
    '    pub note: Option<String>,',
    '    #[serde(skip)]',
    '    cache: u8,',
    '    #[serde(rename = "total")]',
    '    pub total_cents: i64,',
    '    pub status: Status,',
    '}',
    '',
    'pub struct Item { pub sku: String }',
    '',
    '#[derive(Serialize)]',
    '#[serde(rename_all = "snake_case")]',
    'pub enum Status { Open, PaidInFull }',
    '',
    'pub trait Priced { fn price(&self) -> i64; }',
    'pub type Id = Uuid;',
    'const LIMIT: usize = 10;',
    '',
    'impl Order {',
    '    /// Builds an empty order.',
    '    pub fn new(name: &str) -> Self { todo!() }',
    '    fn secret(&self) {}',
    '}',
    '',
  ].join('\n'),
  'crates/api/src/main.rs': [
    'mod db;',
    'mod routes;',
    'use shop_shared::Order;',
    'use std::env;',
    '',
    '#[tokio::main]',
    'async fn main() {',
    '    let url = env::var("DATABASE_URL").unwrap();',
    '    let pool = db::connect(&url).await;',
    '    let app = axum::Router::new()',
    '        .route("/orders", get(routes::orders::list).post(routes::orders::create))',
    '        .route("/orders/{id}", get(routes::orders::one));',
    '    let o = Order::new("x");',
    '}',
    '',
  ].join('\n'),
  'crates/api/src/db.rs': [
    'use sqlx::PgPool;',
    '/* a block /* nested */ comment: .route("/nope", get(x)) */',
    '// .route("/also-nope", get(x))',
    'pub async fn connect(url: &str) -> PgPool { todo!() }',
    "pub fn ping() -> &'static str { \"pong\" }",
    "pub async fn load<'a>(pool: &'a PgPool) {",
    '    sqlx::query!("select id from orders where id = $1", 1).fetch_one(pool).await;',
    '    sqlx::query("insert into audit_log (x) values (1)").execute(pool).await;',
    '}',
    '',
  ].join('\n'),
  'crates/api/src/routes/mod.rs': 'pub mod orders;\n',
  'crates/api/src/routes/orders.rs': [
    'use crate::db::{self, load as load_orders};',
    'use super::super::db::ping;',
    'use shop_shared::models::{Order, Status};',
    '',
    'pub async fn list() -> Vec<Order> { load_orders(todo!()).await; db::ping(); vec![] }',
    'pub async fn create() { let c = reqwest::get("http://billing/api/charges/{}").await; }',
    'pub async fn one() -> Status { ping(); Status::Open }',
    '',
    '#[cfg(test)]',
    'mod tests {',
    '    use super::*;',
    '    #[test]',
    '    fn works() { list(); }',
    '}',
    '',
  ].join('\n'),
  'crates/api/tests/smoke.rs': '#[test]\nfn ok() {}\n',
};

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-rust-'));
  for (const [rel, body] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

describe('Rust in the code index', () => {
  it('extracts items with their visibility, signature and doc comment', async () => {
    const { index } = await buildCodeIndex(repo());
    const models = index.files['crates/shared/src/models.rs'];
    expect(models.lang).toBe('rust');
    expect(models.symbols.map((s) => `${s.name}:${s.kind}:${s.exported}`)).toEqual([
      'Order:class:true', 'Item:class:true', 'Status:enum:true', 'Priced:interface:true', 'Id:type:true', 'LIMIT:const:false', 'Order::new:function:true', 'Order::secret:function:false',
    ]);
    expect(models.symbols[0]).toMatchObject({ sig: 'pub struct Order', doc: 'One customer order. Kept until it ships.', line: 8 });
    expect(models.symbols.find((s) => s.name === 'Order::new')).toMatchObject({ sig: 'pub fn new(name: &str) -> Self', doc: 'Builds an empty order.' });
    // Items of a #[cfg(test)] module are not symbols of the file.
    expect(index.files['crates/api/src/routes/orders.rs'].symbols.map((s) => s.name)).toEqual(['list', 'create', 'one']);
    expect(index.files['crates/shared/src/lib.rs'].symbols).toMatchObject([{ name: 'Order', kind: 'reexport', exported: true }]);
    expect(index.files['crates/api/tests/smoke.rs'].test).toBe(true);
  });

  it('resolves mod, crate, super, workspace crates and outside packages', async () => {
    const { index } = await buildCodeIndex(repo());
    const of = (file: string): Record<string, string> => Object.fromEntries(index.files[file].imports.map((i) => [i.spec, `${i.file ?? `pkg:${i.pkg}`} ${i.names.join(',')}`]));
    expect(of('crates/api/src/main.rs')).toEqual({
      'mod::db': 'crates/api/src/db.rs *',
      'mod::routes': 'crates/api/src/routes/mod.rs *',
      'shop_shared::Order': 'crates/shared/src/lib.rs Order',
      'std::env': 'pkg:undefined env',
      'tokio::main': 'pkg:tokio main',
      'self::db::connect': 'crates/api/src/db.rs connect',
      'axum::Router::new': 'pkg:axum Router',
      'self::routes::orders::list': 'crates/api/src/routes/orders.rs list',
      'self::routes::orders::create': 'crates/api/src/routes/orders.rs create',
      'self::routes::orders::one': 'crates/api/src/routes/orders.rs one',
    });
    expect(of('crates/api/src/routes/orders.rs')).toEqual({
      'crate::db': 'crates/api/src/db.rs *',
      'crate::db::load': 'crates/api/src/db.rs load',
      'super::super::db::ping': 'crates/api/src/db.rs ping',
      'shop_shared::models::Order': 'crates/shared/src/models.rs Order',
      'shop_shared::models::Status': 'crates/shared/src/models.rs Status',
      'reqwest::get': 'pkg:reqwest get',
    });
    expect(of('crates/api/src/routes/mod.rs')).toEqual({ 'mod::orders': 'crates/api/src/routes/orders.rs *' });
  });

  it('finds the callers of a function through a module, an alias and a full path', async () => {
    const { index } = await buildCodeIndex(repo());
    const sites = (file: string, name: string): string[] => callersOf(index, file, name).filter((c) => c.count > 0).map((c) => `${c.file}:${c.in}:${c.called}`).sort();
    expect(sites('crates/api/src/db.rs', 'ping')).toEqual(['crates/api/src/routes/orders.rs:list:true', 'crates/api/src/routes/orders.rs:one:true']);
    expect(sites('crates/api/src/db.rs', 'load')).toEqual(['crates/api/src/routes/orders.rs:list:true']);
    expect(sites('crates/api/src/db.rs', 'connect')).toEqual(['crates/api/src/main.rs:main:true']);
    // Through the re-export in lib.rs as well as straight from models.rs.
    expect(sites('crates/shared/src/models.rs', 'Order')).toEqual(['crates/api/src/main.rs:main:true', 'crates/api/src/routes/orders.rs:list:false']);
  });

  it('reads serde structs as schemas and unit enums as enums', async () => {
    const { index } = await buildCodeIndex(repo());
    const models = index.files['crates/shared/src/models.rs'];
    expect(models.schemas).toEqual({
      Order: {
        kind: 'rust',
        fields: [
          { name: 'id', type: 'uuid' }, { name: 'customerName', type: 'string' }, { name: 'items', type: 'Item[]' },
          { name: 'note', type: 'string?' }, { name: 'total', type: 'int' }, { name: 'status', type: 'Status' },
        ],
      },
    });
    expect(models.enums).toEqual({ Status: 'enum(open|paid_in_full)' });
  });

  it('records routes, tables, HTTP calls, environment reads and fn main, and nothing from comments', async () => {
    const { index } = await buildCodeIndex(repo());
    const hints = (file: string): string[] => index.files[file].hints.map((h) => `${h.k} ${h.op ?? ''} ${h.v}`.replace(/\s+/g, ' '));
    expect(hints('crates/api/src/main.rs')).toEqual(['main main', 'route GET /orders', 'route POST /orders', 'route GET /orders/{id}', 'env DATABASE_URL']);
    expect(hints('crates/api/src/db.rs')).toEqual(['table read orders', 'table write audit_log']);
    expect(hints('crates/api/src/routes/orders.rs')).toEqual(['http /api/charges/{}']);
  });

  it('links crates to nodes, and calls a module file nothing declares dead', async () => {
    const root = repo();
    await buildCodeIndex(root);
    const g = compile(root);
    expect(g.codeDeps.map((d) => `${d.from}>${d.to}:${d.kind}`)).toEqual(['api>shared:library']);
    const map = g.nodes.find((n) => n.id === 'api')!.codeMap!;
    expect(map.files).toBe(5);
    expect([...map.packages].sort()).toEqual(['axum', 'reqwest', 'sqlx', 'tokio']);
    const warnings = g.problems.map((p) => p.code);
    expect(warnings).not.toContain('unread-node');
    // main.rs is alive through fn main, the rest through mod and use; lib.rs of a private crate through its user.
    expect(g.problems.filter((p) => p.code === 'dead-code').map((p) => p.message.match(/reaches: (\S+\.rs)\./)?.[1])).toEqual(['crates/shared/src/dead.rs']);
  });
});

describe('Cargo.toml', () => {
  it('reads the package, the library and the named targets', () => {
    const info = readCargo('[package]\nname = "my-tool"\nbuild = "gen.rs"\npublish = false\n\n[lib]\nname = "tool_core"\npath = "core/lib.rs"\ncrate-type = ["cdylib"]\n\n[[bin]]\nname = "cli"\npath = "cli/main.rs"\n\n[dependencies]\nname = "x"\n');
    expect(info).toEqual({ name: 'my-tool', crate: 'tool_core', libPath: 'core/lib.rs', publish: false, external: true, paths: ['gen.rs', 'cli/main.rs'] });
    expect(readCargo('[package]\nname = "a-b"\n').crate).toBe('a_b');
    expect(readCargo('[workspace]\nmembers = []\n').name).toBeUndefined();
  });
});
