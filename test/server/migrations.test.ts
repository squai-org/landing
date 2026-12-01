import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { insertManualInvoiceOrder, type ManualInvoiceBuyer } from '../fixtures/orders';

const LAST_PUBLISHED = '0004_enrollments.sql';

const db = () => env.MIGRATIONS_DB;

const wipe = async () => {
  const { results: views } = await db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'view'`)
    .all<{ name: string }>();
  for (const { name } of views) await db().exec(`DROP VIEW IF EXISTS "${name}"`);

  const { results } = await db()
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`
    )
    .all<{ name: string }>();

  let pending = results.map((r) => r.name);
  while (pending.length) {
    const failed: string[] = [];
    for (const name of pending) {
      try {
        await db().exec(`DROP TABLE IF EXISTS "${name}"`);
      } catch {
        failed.push(name);
      }
    }
    if (failed.length === pending.length) throw new Error(`No se pudieron borrar: ${failed.join(', ')}`);
    pending = failed;
  }
};

const applyPublished = () =>
  applyD1Migrations(
    db(),
    env.TEST_MIGRATIONS.filter((m) => m.name <= LAST_PUBLISHED)
  );

const applyAll = () => applyD1Migrations(db(), env.TEST_MIGRATIONS);

const applyThrough = (last: string) =>
  applyD1Migrations(
    db(),
    env.TEST_MIGRATIONS.filter((m) => m.name <= last)
  );

beforeEach(async () => {
  await wipe();
  await applyPublished();
});

describe('0006_customers_orders', () => {
  it('une dos intentos del mismo correo en un cliente con dos ordenes', async () => {
    await db()
      .prepare(
        `INSERT INTO enrollments
          (id, order_id, plan_code, status, full_name, email, country_code, phone, phone_e164,
           referral_source, amount, currency, bold_transaction_id, payment_method,
           source_page, ip_country, user_agent, created_at, confirmed_at)
         VALUES
          (7, 'squai-one-aaa', 'squai-one', 'rejected', 'Ana R', 'Ana@X.co ', '+57', '3001112222', '+573001112222',
           'instagram', 399000, 'COP', 'TX-1', 'CREDIT_CARD',
           '/servicios/squai-one', 'CO', 'UA-1', '2026-10-01T10:00:00.000Z', '2026-10-01T10:05:00.000Z'),
          (9, 'squai-one-bbb', 'squai-one', 'approved', 'Ana Rios', 'ana@x.co', '+1', '2025550100', '+12025550100',
           'linkedin', 399000, 'COP', 'TX-2', 'PSE',
           '/servicios/squai-one', 'US', 'UA-2', '2026-10-02T10:00:00.000Z', '2026-10-02T10:07:00.000Z')`
      )
      .run();

    await applyAll();

    const { results: customers } = await db().prepare('SELECT * FROM customers').all<Record<string, unknown>>();
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({
      email: 'ana@x.co',
      full_name: 'Ana Rios',
      country_code: '+1',
      phone: '2025550100',
      phone_e164: '+12025550100',
    });

    const { results: orders } = await db()
      .prepare('SELECT * FROM orders ORDER BY id')
      .all<Record<string, unknown>>();
    expect(orders).toEqual([
      {
        id: 7,
        order_id: 'squai-one-aaa',
        customer_id: customers[0]?.id,
        program_code: 'squai-one',
        status: 'rejected',
        referral_source: 'instagram',
        amount: 399000,
        currency: 'COP',
        bold_transaction_id: 'TX-1',
        payment_method: 'CREDIT_CARD',
        source_page: '/servicios/squai-one',
        ip_country: 'CO',
        user_agent: 'UA-1',
        created_at: '2026-10-01T10:00:00.000Z',
        confirmed_at: '2026-10-01T10:05:00.000Z',
        tax: null,
        buyer_document_type: null,
        buyer_document_number: null,
        buyer_company_name: null,
      },
      {
        id: 9,
        order_id: 'squai-one-bbb',
        customer_id: customers[0]?.id,
        program_code: 'squai-one',
        status: 'approved',
        referral_source: 'linkedin',
        amount: 399000,
        currency: 'COP',
        bold_transaction_id: 'TX-2',
        payment_method: 'PSE',
        source_page: '/servicios/squai-one',
        ip_country: 'US',
        user_agent: 'UA-2',
        created_at: '2026-10-02T10:00:00.000Z',
        confirmed_at: '2026-10-02T10:07:00.000Z',
        tax: null,
        buyer_document_type: null,
        buyer_document_number: null,
        buyer_company_name: null,
      },
    ]);

    const legacy = await db()
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'enrollments'`)
      .first();
    expect(legacy).toBeNull();
  });

  it('no reutiliza ids de orden ya migrados', async () => {
    await db()
      .prepare(
        `INSERT INTO enrollments
          (id, order_id, plan_code, full_name, email, country_code, phone, phone_e164, amount, currency)
         VALUES (41, 'squai-one-ccc', 'squai-one', 'Ana Rios', 'ana@x.co', '+57', '3001112222', '+573001112222', 399000, 'COP')`
      )
      .run();

    await applyAll();

    const customer = await db().prepare('SELECT id FROM customers').first<{ id: number }>();
    const inserted = await db()
      .prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency)
         VALUES ('squai-one-ddd', ?, 'squai-one', 399000, 'COP') RETURNING id`
      )
      .bind(customer?.id)
      .first<{ id: number }>();
    expect(inserted?.id).toBeGreaterThan(41);
  });

  it('solo admite las monedas de CURRENCIES', async () => {
    await applyAll();

    const customer = await db()
      .prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('eur@x.co', 'Eva', '+57', '3001112222', '+573001112222') RETURNING id`
      )
      .first<{ id: number }>();
    const insert = (currency: string) =>
      db()
        .prepare(
          `INSERT INTO orders (order_id, customer_id, program_code, amount, currency)
           VALUES (?, ?, 'squai-one', 1000, ?)`
        )
        .bind(`squai-one-${currency}`, customer?.id, currency)
        .run();

    await expect(insert('EUR')).rejects.toThrow();
    await expect(insert('USD')).resolves.toBeDefined();
  });
});

describe('0007_programs_prices', () => {
  const COHORT_SWITCH = '2027-01-01T05:00:00.000Z';

  it('pasa el plan a programa y conserva su precio como historico', async () => {
    await db()
      .prepare(`UPDATE payment_plans SET updated_at = '2026-10-05 14:30:00' WHERE code = 'squai-one'`)
      .run();

    await applyThrough('0007_programs_prices.sql');

    const program = await db().prepare('SELECT code, description, starts_on, ends_on, schedule FROM programs').all();
    expect(program.results).toEqual([
      {
        code: 'squai-one',
        description: 'Fundamentos de Inteligencia Artificial Generativa',
        starts_on: '2027-01-26',
        ends_on: '2027-02-18',
        schedule: 'Martes y jueves de 6:30 a 9:00 p. m. (hora de Colombia)',
      },
    ]);

    const { results: prices } = await db()
      .prepare(
        `SELECT program_code, currency, amount, valid_from FROM program_prices
         ORDER BY currency, valid_from`
      )
      .all<{ program_code: string; currency: string; amount: number; valid_from: string }>();

    expect(prices.map(({ currency, amount }) => [currency, amount])).toEqual([
      ['COP', 399000],
      ['COP', 440000],
      ['COP', 550000],
      ['USD', 147],
      ['USD', 185],
    ]);
    expect(prices[0]?.valid_from).toBe('2026-10-05T14:30:00.000Z');
    expect(prices[2]?.valid_from).toBe(COHORT_SWITCH);
    expect(prices[4]?.valid_from).toBe(COHORT_SWITCH);
    expect(prices[1]!.valid_from > prices[0]!.valid_from).toBe(true);
    expect(prices[1]!.valid_from < COHORT_SWITCH).toBe(true);
    expect(prices[3]!.valid_from).toBe(prices[1]!.valid_from);

    const legacy = await db()
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payment_plans'`)
      .first();
    expect(legacy).toBeNull();
  });

  it('deja el historico antes del precio nuevo aunque el plan se haya tocado en el mismo segundo', async () => {
    await db().prepare(`UPDATE payment_plans SET updated_at = datetime('now') WHERE code = 'squai-one'`).run();

    await applyAll();

    const { results } = await db()
      .prepare(`SELECT amount, valid_from FROM program_prices WHERE currency = 'COP' ORDER BY valid_from`)
      .all<{ amount: number }>();
    expect(results.map((r) => r.amount)).toEqual([399000, 440000, 550000]);
  });

  it('exige montos enteros con minimo de 1000 en COP y mayor que 0 en USD', async () => {
    await applyAll();

    const insert = (currency: string, amount: number) =>
      db()
        .prepare(
          `INSERT INTO program_prices (program_code, currency, amount, valid_from)
           VALUES ('squai-one', ?, ?, '2030-01-01T05:00:00.000Z')`
        )
        .bind(currency, amount)
        .run();

    await expect(insert('COP', 999)).rejects.toThrow();
    await expect(insert('USD', 0)).rejects.toThrow();
    await expect(insert('USD', 12.5)).rejects.toThrow();
    await expect(insert('EUR', 100)).rejects.toThrow();
    await expect(insert('COP', 1000)).resolves.toBeDefined();
    await expect(insert('USD', 1)).resolves.toBeDefined();
  });

  it('no acepta precios de un programa que no existe', async () => {
    await applyAll();

    await expect(
      db()
        .prepare(
          `INSERT INTO program_prices (program_code, currency, amount, valid_from)
           VALUES ('no-existe', 'COP', 1000, '2030-01-01T05:00:00.000Z')`
        )
        .run()
    ).rejects.toThrow();
  });

  it('agrega a la orden el impuesto, vacio en las ordenes historicas', async () => {
    await db()
      .prepare(
        `INSERT INTO enrollments
          (id, order_id, plan_code, full_name, email, country_code, phone, phone_e164, amount, currency)
         VALUES (3, 'squai-one-eee', 'squai-one', 'Ana Rios', 'ana@x.co', '+57', '3001112222', '+573001112222', 399000, 'COP')`
      )
      .run();

    await applyAll();

    const order = await db().prepare(`SELECT amount, currency, tax FROM orders WHERE id = 3`).first();
    expect(order).toEqual({ amount: 399000, currency: 'COP', tax: null });
  });
});

describe('0008_program_limits', () => {
  it('siembra las ventas de Squai One del 1 dic 2026 al 22 ene 2027 (hora de Colombia) con 30 cupos', async () => {
    await applyAll();

    const limits = await db().prepare('SELECT * FROM program_limits').all();
    expect(limits.results).toEqual([
      {
        program_code: 'squai-one',
        opens_at: '2026-12-01T05:00:00.000Z',
        closes_at: '2027-01-23T05:00:00.000Z',
        capacity: 30,
      },
    ]);
  });

  it('deja el programa sin cierre manual y solo acepta 0 o 1', async () => {
    await applyAll();

    const program = await db().prepare(`SELECT closed_manually FROM programs WHERE code = 'squai-one'`).first();
    expect(program).toEqual({ closed_manually: 0 });

    await expect(
      db().prepare(`UPDATE programs SET closed_manually = 2 WHERE code = 'squai-one'`).run()
    ).rejects.toThrow();
    await expect(
      db().prepare(`UPDATE programs SET closed_manually = 1 WHERE code = 'squai-one'`).run()
    ).resolves.toBeDefined();
  });

  it('exige un programa existente, un cupo positivo y un cierre posterior a la apertura', async () => {
    await applyAll();
    await db().prepare(`INSERT INTO programs (code, description) VALUES ('otro', 'Otro programa')`).run();

    const insert = (code: string, opensAt: string, closesAt: string, capacity: number) =>
      db()
        .prepare(`INSERT INTO program_limits (program_code, opens_at, closes_at, capacity) VALUES (?, ?, ?, ?)`)
        .bind(code, opensAt, closesAt, capacity)
        .run();

    await expect(insert('no-existe', '2030-01-01T05:00:00.000Z', '2030-02-01T05:00:00.000Z', 10)).rejects.toThrow();
    await expect(insert('otro', '2030-01-01T05:00:00.000Z', '2030-02-01T05:00:00.000Z', 0)).rejects.toThrow();
    await expect(insert('otro', '2030-02-01T05:00:00.000Z', '2030-01-01T05:00:00.000Z', 10)).rejects.toThrow();
    await expect(insert('otro', '2030-01-01T05:00:00.000Z', '2030-02-01T05:00:00.000Z', 10)).resolves.toBeDefined();
  });
});

describe('0009_email_messages', () => {
  it('marca como omitida la confirmacion de las ventas aprobadas antes de la migracion', async () => {
    const enrollment = (id: number, status: string, email: string) =>
      db()
        .prepare(
          `INSERT INTO enrollments
            (id, order_id, plan_code, status, full_name, email, country_code, phone, phone_e164, amount, currency)
           VALUES (?, ?, 'squai-one', ?, 'Cliente', ?, '+57', '3001112222', '+573001112222', 399000, 'COP')`
        )
        .bind(id, `squai-one-${id}`, status, email);

    await db().batch([
      enrollment(1, 'approved', 'ana@x.co'),
      enrollment(2, 'rejected', 'beto@x.co'),
      enrollment(3, 'pending', 'caro@x.co'),
    ]);

    await applyAll();

    const customer = await db().prepare(`SELECT id FROM customers WHERE email = 'ana@x.co'`).first<{ id: number }>();
    const { results } = await db().prepare('SELECT * FROM email_messages').all<Record<string, unknown>>();

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      order_id: 'squai-one-1',
      customer_id: customer?.id,
      program_code: 'squai-one',
      kind: 'confirmation',
      template_id: 0,
      status: 'skipped',
      attempts: 0,
      provider_message_id: null,
      sent_at: null,
    });
    expect(results[0]?.last_error).toMatch(/0009/);
  });

  it('solo acepta los estados pending, sent, failed y skipped', async () => {
    await applyAll();
    await db()
      .prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('ana@x.co', 'Ana', '+57', '3001112222', '+573001112222')`
      )
      .run();
    await db()
      .prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency)
         SELECT 'squai-one-x', id, 'squai-one', 440000, 'COP' FROM customers`
      )
      .run();

    const insert = (status: string) =>
      db()
        .prepare(
          `INSERT INTO email_messages (order_id, customer_id, program_code, kind, template_id, status)
           SELECT 'squai-one-x', id, 'squai-one', 'confirmation', 1, ? FROM customers`
        )
        .bind(status)
        .run();

    await expect(insert('lost')).rejects.toThrow();
    await expect(insert('skipped')).resolves.toBeDefined();
  });
});

describe('0010_tracking_views', () => {
  it('ve las ventas migradas: quien no pago, quien esta inscrito y cuantos cupos quedan', async () => {
    const enrollment = (id: number, status: string, email: string, createdAt: string) =>
      db()
        .prepare(
          `INSERT INTO enrollments
            (id, order_id, plan_code, status, full_name, email, country_code, phone, phone_e164,
             amount, currency, created_at, confirmed_at)
           VALUES (?, ?, 'squai-one', ?, 'Cliente', ?, '+57', '3001112222', '+573001112222',
             399000, 'COP', ?, ?)`
        )
        .bind(id, `squai-one-${id}`, status, email, createdAt, status === 'pending' ? null : createdAt);

    await db().batch([
      enrollment(1, 'rejected', 'Ana@X.co ', '2026-10-01T10:00:00.000Z'),
      enrollment(2, 'pending', 'ana@x.co', '2026-10-02T10:00:00.000Z'),
      enrollment(3, 'approved', 'beto@x.co', '2026-10-03T10:00:00.000Z'),
    ]);

    await applyAll();

    const { results: pending } = await db()
      .prepare('SELECT email, program_code, attempts, last_status, last_attempt_at FROM v_customers_without_enrollment')
      .all();
    expect(pending).toEqual([
      {
        email: 'ana@x.co',
        program_code: 'squai-one',
        attempts: 2,
        last_status: 'pending',
        last_attempt_at: '2026-10-02T10:00:00.000Z',
      },
    ]);

    const { results: enrolled } = await db()
      .prepare('SELECT email, program_code, order_id, enrolled_at FROM v_enrollments_by_program')
      .all();
    expect(enrolled).toEqual([
      { email: 'beto@x.co', program_code: 'squai-one', order_id: 'squai-one-3', enrolled_at: '2026-10-03T10:00:00.000Z' },
    ]);

    const seats = await db()
      .prepare('SELECT capacity, approved_orders, seats_left FROM v_program_seats WHERE program_code = ?')
      .bind('squai-one')
      .first();
    expect(seats).toEqual({ capacity: 30, approved_orders: 1, seats_left: 29 });
  });
});
describe('0011_electronic_documents', () => {
  it('guarda un documento por orden y tipo, con numero unico por prefijo y estados validos', async () => {
    await applyAll();
    await db().batch([
      db().prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('ana@x.co', 'Ana', '+57', '3001112222', '+573001112222')`
      ),
      db().prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
         SELECT order_id, (SELECT id FROM customers), 'squai-one', 399000, 'COP', 'vat-19'
         FROM (SELECT 'squai-one-a' AS order_id UNION ALL SELECT 'squai-one-b')`
      ),
    ]);
    const insert = (orderId: string, kind: string, number: number, status = 'pending') =>
      db()
        .prepare(
          `INSERT INTO electronic_documents (order_id, kind, prefix, number, status, issued_at)
           VALUES (?, ?, 'SETP', ?, ?, '2026-11-27T15:00:00.000Z')`
        )
        .bind(orderId, kind, number, status)
        .run();

    await insert('squai-one-a', 'invoice', 990000000);
    await expect(insert('squai-one-a', 'invoice', 990000001)).rejects.toThrow();
    await expect(insert('squai-one-b', 'invoice', 990000000)).rejects.toThrow();
    await expect(insert('squai-one-b', 'invoice', 990000001, 'lost')).rejects.toThrow();
    await expect(insert('squai-one-b', 'debit_note', 990000001)).rejects.toThrow();
    await expect(insert('squai-one-x', 'invoice', 990000002)).rejects.toThrow();
    await insert('squai-one-a', 'credit_note', 990000003);

    const document = await db()
      .prepare(`SELECT status, attempts, cufe, track_id FROM electronic_documents WHERE kind = 'invoice'`)
      .first();
    expect(document).toEqual({ status: 'pending', attempts: 0, cufe: null, track_id: null });

    await db().prepare(`INSERT INTO document_sequences (prefix, next_number) VALUES ('SETP', 990000000)`).run();
    await expect(
      db().prepare(`INSERT INTO document_sequences (prefix, next_number) VALUES ('SETP', 1)`).run()
    ).rejects.toThrow();
  });
});

describe('0012_order_buyer', () => {
  const insertOrder = (orderId: string, type: string | null, number: string | null, company: string | null) =>
    db()
      .prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax,
           buyer_document_type, buyer_document_number, buyer_company_name)
         VALUES (?, (SELECT id FROM customers), 'squai-one', 399000, 'COP', 'vat-19', ?, ?, ?)`
      )
      .bind(orderId, type, number, company)
      .run();

  it('conserva las ordenes existentes sin comprador y valida los datos de facturacion nuevos', async () => {
    await db()
      .prepare(
        `INSERT INTO enrollments
          (order_id, plan_code, status, full_name, email, country_code, phone, phone_e164, amount, currency)
         VALUES ('squai-one-legacy', 'squai-one', 'approved', 'Ana', 'ana@x.co', '+57', '3001112222', '+573001112222', 399000, 'COP')`
      )
      .run();
    await applyAll();

    const legacy = await db()
      .prepare(`SELECT buyer_document_type, buyer_document_number, buyer_company_name FROM orders WHERE order_id = 'squai-one-legacy'`)
      .first();
    expect(legacy).toEqual({ buyer_document_type: null, buyer_document_number: null, buyer_company_name: null });

    await insertOrder('squai-one-cc', 'cc', '1020304050', null);
    await insertOrder('squai-one-nit', 'nit', '900373076', 'Empresa de Prueba S.A.S.');
    await insertOrder('squai-one-pasaporte', 'passport', 'AB123456', null);
    await expect(insertOrder('squai-one-ti', 'ti', '1020304050', null)).rejects.toThrow();
    await expect(insertOrder('squai-one-sin-numero', 'cc', null, null)).rejects.toThrow();
    await expect(insertOrder('squai-one-sin-tipo', null, '1020304050', null)).rejects.toThrow();
    await expect(insertOrder('squai-one-nit-sin-razon', 'nit', '900373076', null)).rejects.toThrow();
    await expect(insertOrder('squai-one-cc-con-razon', 'cc', '1020304050', 'Empresa')).rejects.toThrow();
  });
});

describe('0013_invoice_stuck_alerts', () => {
  it('conserva los documentos existentes sin marca de alerta stuck', async () => {
    await applyD1Migrations(
      db(),
      env.TEST_MIGRATIONS.filter((m) => m.name < '0013')
    );
    await db().batch([
      db().prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('ana@x.co', 'Ana', '+57', '3001112222', '+573001112222')`
      ),
      db().prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
         VALUES ('squai-one-a', (SELECT id FROM customers), 'squai-one', 399000, 'COP', 'vat-19')`
      ),
      db().prepare(
        `INSERT INTO electronic_documents (order_id, kind, prefix, number, status, issued_at)
         VALUES ('squai-one-a', 'invoice', 'SETP', 990000000, 'sent', '2026-11-27T15:00:00.000Z')`
      ),
    ]);

    await applyAll();

    const document = await db()
      .prepare(`SELECT number, status, stuck_alerted_at FROM electronic_documents`)
      .first();
    expect(document).toEqual({ number: 990000000, status: 'sent', stuck_alerted_at: null });
  });
});

describe('0014_invoice_emails', () => {
  const applyBefore0014 = () => applyD1Migrations(db(), env.TEST_MIGRATIONS.filter((m) => m.name < '0014'));

  const seedOrder = async () => {
    await db()
      .prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('ana@x.co', 'Ana', '+57', '3001112222', '+573001112222')`
      )
      .run();
    await db()
      .prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, status)
         SELECT 'squai-one-x', id, 'squai-one', 440000, 'COP', 'approved' FROM customers`
      )
      .run();
  };

  const insertEmail = (kind: string) =>
    db()
      .prepare(
        `INSERT INTO email_messages (order_id, customer_id, program_code, kind, template_id)
         SELECT 'squai-one-x', id, 'squai-one', ?, 1 FROM customers`
      )
      .bind(kind)
      .run();

  it('conserva los correos existentes sin factura adjunta', async () => {
    await applyBefore0014();
    await seedOrder();
    await db()
      .prepare(
        `INSERT INTO email_messages (order_id, customer_id, program_code, kind, template_id, status, attempts, provider_message_id, sent_at)
         SELECT 'squai-one-x', id, 'squai-one', 'confirmation', 1, 'sent', 1, '<id@brevo>', '2026-11-27T15:00:00.000Z' FROM customers`
      )
      .run();

    await applyAll();

    const { results } = await db().prepare('SELECT * FROM email_messages').all<Record<string, unknown>>();
    expect(results).toMatchObject([
      {
        order_id: 'squai-one-x',
        kind: 'confirmation',
        status: 'sent',
        attempts: 1,
        provider_message_id: '<id@brevo>',
        sent_at: '2026-11-27T15:00:00.000Z',
        includes_invoice: 0,
      },
    ]);
  });

  it('acepta el correo de la factura una sola vez por orden', async () => {
    await applyAll();
    await seedOrder();

    await expect(insertEmail('invoice')).resolves.toBeDefined();
    await expect(insertEmail('invoice')).rejects.toThrow();
    await expect(insertEmail('otro')).rejects.toThrow();
  });
});

describe('0015_manual_invoices', () => {
  const insertOrder = (
    orderId: string,
    status: string,
    confirmedAt: string | null,
    buyer: ManualInvoiceBuyer | null = null,
    currency = 'COP',
    amount = 440000
  ) => insertManualInvoiceOrder(db(), orderId, status, confirmedAt, buyer, currency, amount);

  const seedCustomer = () =>
    db()
      .prepare(
        `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
         VALUES ('ana@x.co', 'Ana Rojas', '+57', '3001112222', '+573001112222')`
      )
      .run();

  it('lista las ordenes aprobadas y anuladas por fecha de aprobacion y excluye las demas', async () => {
    await applyAll();
    await seedCustomer();
    await insertOrder('squai-one-tarde', 'approved', '2026-11-20T15:00:00.000Z');
    await insertOrder('squai-one-anulada', 'voided', '2026-11-10T15:00:00.000Z');
    await insertOrder('squai-one-temprano', 'approved', '2026-11-05T15:00:00.000Z', null, 'USD', 147);
    for (const status of ['pending', 'processing', 'rejected', 'failed'])
      await insertOrder(`squai-one-${status}`, status, null);

    const { results } = await db()
      .prepare(
        `SELECT order_id, status, confirmed_at, program_code, program_description, amount, currency, payment_method,
                customer_name, customer_email, customer_phone
         FROM manual_invoices`
      )
      .all();

    const common = {
      program_code: 'squai-one',
      program_description: 'Fundamentos de Inteligencia Artificial Generativa',
      payment_method: 'CREDIT_CARD',
      customer_name: 'Ana Rojas',
      customer_email: 'ana@x.co',
      customer_phone: '+573001112222',
    };
    expect(results).toEqual([
      { ...common, order_id: 'squai-one-temprano', status: 'approved', confirmed_at: '2026-11-05T15:00:00.000Z', amount: 147, currency: 'USD' },
      { ...common, order_id: 'squai-one-anulada', status: 'voided', confirmed_at: '2026-11-10T15:00:00.000Z', amount: 440000, currency: 'COP' },
      { ...common, order_id: 'squai-one-tarde', status: 'approved', confirmed_at: '2026-11-20T15:00:00.000Z', amount: 440000, currency: 'COP' },
    ]);
  });

  it('factura a Consumidor final sin documento, al cliente con cedula y a la razon social con NIT', async () => {
    await applyAll();
    await seedCustomer();
    await insertOrder('squai-one-sin-documento', 'approved', '2026-11-01T10:00:00.000Z');
    await insertOrder('squai-one-cc', 'approved', '2026-11-02T10:00:00.000Z', { type: 'cc', number: '1020304050' });
    await insertOrder('squai-one-nit', 'approved', '2026-11-03T10:00:00.000Z', {
      type: 'nit',
      number: '900373076',
      company: 'Empresa de Prueba S.A.S.',
    });

    const { results } = await db()
      .prepare(
        `SELECT order_id, buyer_document_type, buyer_document_number, buyer_company_name, bill_to FROM manual_invoices`
      )
      .all();

    expect(results).toEqual([
      { order_id: 'squai-one-sin-documento', buyer_document_type: null, buyer_document_number: null, buyer_company_name: null, bill_to: 'Consumidor final' },
      { order_id: 'squai-one-cc', buyer_document_type: 'cc', buyer_document_number: '1020304050', buyer_company_name: null, bill_to: 'Ana Rojas' },
      { order_id: 'squai-one-nit', buyer_document_type: 'nit', buyer_document_number: '900373076', buyer_company_name: 'Empresa de Prueba S.A.S.', bill_to: 'Empresa de Prueba S.A.S.' },
    ]);
  });
});

describe('0016_usd_price_148', () => {
  const COHORT_SWITCH = '2027-01-01T05:00:00.000Z';

  const prices = async () => {
    const { results } = await db()
      .prepare('SELECT currency, amount, valid_from FROM program_prices ORDER BY currency, valid_from')
      .all<{ currency: string; amount: number; valid_from: string }>();
    return results;
  };

  it('lleva el precio USD vigente de 147 a 148 y deja intactos el COP, el de referencia y los de enero', async () => {
    await applyThrough('0015_manual_invoices.sql');
    const before = await prices();

    await applyAll();
    const after = await prices();

    const changed = after.filter((row, i) => row.amount !== before[i]?.amount);
    expect(after).toHaveLength(before.length);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ currency: 'USD', amount: 148 });
    expect(before.find((row) => row.currency === 'USD' && row.valid_from < COHORT_SWITCH)?.amount).toBe(147);
    expect(after.filter((row) => row.currency === 'USD').map((row) => row.amount)).toEqual([148, 185]);
    expect(after.filter((row) => row.currency === 'COP')).toEqual(before.filter((row) => row.currency === 'COP'));
  });

  it('no toca un precio USD que ya no sea 147', async () => {
    await applyThrough('0015_manual_invoices.sql');
    await db()
      .prepare(`UPDATE program_prices SET amount = 150 WHERE currency = 'USD' AND valid_from < ?`)
      .bind(COHORT_SWITCH)
      .run();

    await applyAll();

    expect((await prices()).filter((row) => row.currency === 'USD').map((row) => row.amount)).toEqual([150, 185]);
  });
});
